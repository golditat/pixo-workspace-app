import {
    createMarkdown,
    type MarkdownFile,
    parseMarkdown,
    serializeMarkdown,
} from '../format/markdown';
import { parseYaml } from '../format/yaml';
import { DEFAULT_TASK_PREFIX, DRAFT_REF_PATTERN } from '../schema/primitives';
import { TASK_FIELD_ORDER } from '../schema/task';
import { ulid, ULID_PATTERN } from './ulid';

export const DRAFTS_DIR = 'tasks/_drafts';

/** Номер задачи из пути `tasks/TASK-0142.md`; `null` — не задача с этим префиксом. */
export function taskNumber(path: string, prefix: string = DEFAULT_TASK_PREFIX): number | null {
    const match = new RegExp(`^tasks/${prefix}-(\\d{4,})\\.md$`).exec(path);
    return match ? Number(match[1]) : null;
}

/** Номер в формате `TASK-0142`: минимум четыре цифры. */
export function formatTaskId(n: number, prefix: string = DEFAULT_TASK_PREFIX): string {
    return `${prefix}-${String(n).padStart(4, '0')}`;
}

/** Следующий свободный номер после максимального среди путей. */
export function nextTaskNumber(
    paths: Iterable<string>,
    prefix: string = DEFAULT_TASK_PREFIX,
): number {
    let max = 0;
    for (const path of paths) max = Math.max(max, taskNumber(path, prefix) ?? 0);
    return max + 1;
}

/** ULID черновика из пути `tasks/_drafts/<ulid>.md`; `null` — не черновик. */
export function draftUlid(path: string): string | null {
    if (!path.startsWith(`${DRAFTS_DIR}/`) || !path.endsWith('.md')) return null;
    const name = path.slice(DRAFTS_DIR.length + 1, -3);
    return ULID_PATTERN.test(name) ? name : null;
}

/** Ключ задачи в очереди по ссылке: черновик — по пути (`draft:<ulid>` → путь), номер — как есть. */
export function queueKey(ref: string): string {
    return DRAFT_REF_PATTERN.test(ref) ? `${DRAFTS_DIR}/${ref.slice('draft:'.length)}.md` : ref;
}

/** Подпись задачи в интерфейсе: номер или «Новая» для черновика. */
export function taskLabel(id: unknown): string {
    return typeof id === 'string' && id !== '' ? id : 'Новая';
}

export interface DraftInput {
    title: string;
    type: string;
    status: string;
    createdBy: string;
    body?: string;
    /** Остальные поля задачи (assignee, tags, …). */
    fields?: Record<string, unknown>;
}

/** Новая задача без номера: `tasks/_drafts/<ulid>.md` с `id: null` (офлайн или до отправки). */
export function createDraftTask(
    input: DraftInput,
    now: number = Date.now(),
    random: () => number = Math.random,
): { path: string; ulid: string; text: string } {
    const id = ulid(now, random);
    const stamp = new Date(now).toISOString().replace(/\.\d{3}Z$/, 'Z');
    const data: Record<string, unknown> = {
        id: null,
        title: input.title,
        type: input.type,
        status: input.status,
        ...input.fields,
        created: stamp,
        updated: stamp,
        created_by: input.createdBy,
    };
    const text = serializeMarkdown(createMarkdown(data, input.body ?? ''), TASK_FIELD_ORDER);
    return { path: `${DRAFTS_DIR}/${id}.md`, ulid: id, text };
}

/** Префикс номеров из `workspace.yml`; без файла или поля — `TASK`. */
export function taskPrefixOf(workspaceYml: string | null): string {
    if (workspaceYml === null) return DEFAULT_TASK_PREFIX;
    const parsed = parseYaml(workspaceYml);
    const prefix = parsed.success ? parsed.file.data.task_prefix : undefined;
    return typeof prefix === 'string' && /^[A-Z][A-Z0-9]*$/.test(prefix)
        ? prefix
        : DEFAULT_TASK_PREFIX;
}

/** Что получилось из черновика: новый путь, текст задачи и правки ссылок в других файлах. */
export interface DraftNumbering {
    draft: string;
    id: string;
    path: string;
    text: string;
    /** Файлы со ссылками `[[draft:<ulid>]]`, переписанными на `[[ID]]`. */
    rewrites: Record<string, string>;
}

/** Поля задачи, где может стоять ссылка `draft:<ulid>` (только в черновиках). */
const REF_FIELDS = ['parent', 'blocked_by', 'related', 'duplicate_of'] as const;

/** Ссылки `draft:<ulid>` в полях — на номера из `ids`; неизвестные черновики не трогаются. */
function renumberRefs(
    data: Record<string, unknown>,
    ids: ReadonlyMap<string, string>,
): Record<string, unknown> {
    const swap = (value: unknown) =>
        typeof value === 'string' && value.startsWith('draft:')
            ? (ids.get(value.slice('draft:'.length)) ?? value)
            : value;
    const next = { ...data };
    for (const key of REF_FIELDS) {
        const value = next[key];
        if (Array.isArray(value)) next[key] = value.map(swap);
        else if (value !== undefined) next[key] = swap(value);
    }
    return next;
}

/**
 * План нумерации черновиков: по порядку создания (ULID), начиная со следующего свободного номера.
 * `files` — все файлы рабочей копии: путь → текст (тексты нужны для задач-черновиков и Markdown).
 * Ссылки на черновики — `[[draft:<ulid>]]` в тексте и `draft:<ulid>` в полях других черновиков
 * (декомпозиция, P-34) — переписываются на номера.
 */
export function planDraftNumbering(
    files: ReadonlyMap<string, string>,
    prefix: string = DEFAULT_TASK_PREFIX,
): DraftNumbering[] {
    const drafts = [...files.keys()].filter((path) => draftUlid(path) !== null).sort();
    let next = nextTaskNumber(files.keys(), prefix);
    // Сначала номера всем: черновик может ссылаться и на тот, что нумеруется после него.
    const ids = new Map<string, string>();
    const parsedDrafts = new Map<string, MarkdownFile>();
    for (const draft of drafts) {
        // Битый черновик номер не получает и не занимает — его покажет проверка схемы.
        const parsed = parseMarkdown(files.get(draft) ?? '');
        if (!parsed.success) continue;
        parsedDrafts.set(draft, parsed.file);
        ids.set(draftUlid(draft) ?? '', formatTaskId(next, prefix));
        next += 1;
    }
    const texts = new Map(files);
    const plan: DraftNumbering[] = [];
    for (const [draft, file] of parsedDrafts) {
        const id = ids.get(draftUlid(draft) ?? '') ?? '';
        let body = file.body;
        for (const [ulidOf, other] of ids)
            body = body.split(`[[draft:${ulidOf}`).join(`[[${other}`);
        const text = serializeMarkdown(
            { ...file, data: { ...renumberRefs(file.data, ids), id }, body },
            TASK_FIELD_ORDER,
        );
        const link = `[[draft:${draftUlid(draft) ?? ''}`;
        const rewrites: Record<string, string> = {};
        for (const [path, content] of texts) {
            // Нумеруемые черновики переписаны целиком выше.
            if (parsedDrafts.has(path) || !path.endsWith('.md') || !content.includes(link))
                continue;
            const updated = content.split(link).join(`[[${id}`);
            rewrites[path] = updated;
            texts.set(path, updated);
        }
        plan.push({ draft, id, path: `tasks/${id}.md`, text, rewrites });
    }
    return plan;
}
