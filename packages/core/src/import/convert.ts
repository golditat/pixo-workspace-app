import { createComment } from '../comments/comments';
import { createMarkdown, serializeMarkdown } from '../format/markdown';
import { createTaskSchema, TASK_FIELD_ORDER } from '../schema/task';
import type { Workspace } from '../schema/workspace';
import { formatTaskId } from '../tasks/numbering';
import { cells, type CsvTable } from './csv';
import { parseJiraDate, parseJiraDay, wikiToMarkdown } from './jira';
import type { ImportField, ImportMapping } from './mapping';

export interface ImportIssue {
    /** Ключ задачи в выгрузке или номер строки. */
    key: string;
    message: string;
}

export interface ImportedTask {
    key: string;
    id: string;
    path: string;
    text: string;
    title: string;
    status: string;
    type: string;
    assignee: string | null;
}

export interface ImportPlan {
    tasks: ImportedTask[];
    comments: { path: string; text: string }[];
    /** Взято не всё, но задача создана (связь вне выгрузки, спринт без пары…). */
    warnings: ImportIssue[];
    /** Задача не создаётся: не прошла схему. */
    errors: ImportIssue[];
}

export interface ImportContext {
    /** workspace.yml — для схемы задачи (типы, статусы, префикс). */
    workspace: Workspace | null;
    prefix: string;
    /** Первый свободный номер: `nextTaskNumber` по задачам пространства. */
    firstNumber: number;
    /** Кто импортирует: автор по умолчанию. */
    importer: string;
    /** external_id → путь задачи, уже перенесённой раньше: повторно не создаём. */
    existing?: ReadonlyMap<string, string>;
    now?: number;
}

const TITLE_MIN = 3;
const TITLE_MAX = 160;
const ESTIMATE = { min: 0.5, max: 40 };

/** Тег по правилам формата: нижний регистр, буквы, цифры, дефис. */
export function normalizeTag(label: string): string {
    return label
        .toLowerCase()
        .replace(/[^a-zа-яё0-9]+/g, '-')
        .replace(/^-+|-+$/g, '');
}

function keyNumber(key: string): number {
    return Number(/(\d+)$/.exec(key)?.[1] ?? Number.MAX_SAFE_INTEGER);
}

/**
 * План импорта (M8): задачи с новыми номерами по порядку ключей, ключ — в `external_id`, связи
 * (эпик, родитель, блокеры, связанные) — на новые номера, комментарии — отдельными файлами.
 * Каждая задача проверяется схемой пространства.
 */
export function planImport(
    table: CsvTable,
    mapping: ImportMapping,
    ctx: ImportContext,
): ImportPlan {
    const plan: ImportPlan = { tasks: [], comments: [], warnings: [], errors: [] };
    const col = (row: readonly string[], field: ImportField) =>
        (mapping.columns[field] ?? []).flatMap((header) => cells(table, row, header));
    const one = (row: readonly string[], field: ImportField) => col(row, field)[0] ?? '';
    const now = ctx.now ?? Date.now();
    const stamp = new Date(now).toISOString().replace(/\.\d{3}Z$/, 'Z');

    // Ключи → новые номера: сначала все строки, чтобы связи вперёд тоже переписались.
    const rows = table.rows
        .map((row, index) => ({ row, key: one(row, 'key') || `строка ${index + 2}` }))
        .filter(({ key }) => {
            const done = ctx.existing?.get(key);
            if (done) plan.warnings.push({ key, message: `уже перенесена: ${done}` });
            return !done;
        })
        .sort((a, b) => keyNumber(a.key) - keyNumber(b.key) || a.key.localeCompare(b.key));
    const ids = new Map<string, string>();
    const byIssueId = new Map<string, string>();
    rows.forEach(({ row, key }, i) => {
        const id = formatTaskId(ctx.firstNumber + i, ctx.prefix);
        ids.set(key, id);
        const internal = one(row, 'issueId');
        if (internal) byIssueId.set(internal, key);
    });
    // Ссылка на задачу выгрузки — по ключу или по внутреннему id (так Jira пишет Parent).
    const ref = (value: string): string | null =>
        ids.get(value) ?? ids.get(byIssueId.get(value) ?? '') ?? null;

    const blockedBy = new Map<string, Set<string>>();
    const addBlock = (task: string, blocker: string) => {
        const set = blockedBy.get(task) ?? new Set<string>();
        set.add(blocker);
        blockedBy.set(task, set);
    };
    for (const { row, key } of rows) {
        const id = ids.get(key) ?? '';
        for (const value of col(row, 'blockedBy')) {
            const blocker = ref(value);
            if (blocker) addBlock(id, blocker);
            else
                plan.warnings.push({
                    key,
                    message: `блокер ${value} не в выгрузке — связь не перенесена`,
                });
        }
        for (const value of col(row, 'blocks')) {
            const target = ref(value);
            if (target) addBlock(target, id);
        }
    }

    const schema = ctx.workspace ? createTaskSchema(ctx.workspace) : null;
    for (const { row, key } of rows) {
        const id = ids.get(key) ?? '';
        const warn = (message: string) => plan.warnings.push({ key, message });
        const user = (name: string): string | null => (name ? (mapping.users[name] ?? null) : null);

        let title = one(row, 'title').replace(/\s+/g, ' ').trim();
        let body = wikiToMarkdown(one(row, 'description'));
        if (title.length > TITLE_MAX) {
            body = `**${title}**\n\n${body}`.trim();
            title = `${title.slice(0, TITLE_MAX - 1).trimEnd()}…`;
            warn('название длиннее 160 символов — сокращено, полное — в описании');
        }
        if (title.length < TITLE_MIN) title = `${title || 'Без названия'} (${key})`;

        const typeValue = one(row, 'type');
        const statusValue = one(row, 'status');
        const data: Record<string, unknown> = {
            id,
            title,
            type: mapping.types[typeValue] ?? Object.values(mapping.types)[0] ?? 'feature',
            status:
                mapping.statuses[statusValue] ?? Object.values(mapping.statuses)[0] ?? 'backlog',
        };
        const assigneeName = one(row, 'assignee');
        const assignee = user(assigneeName);
        if (assignee) data.assignee = assignee;
        else if (assigneeName)
            warn(`исполнитель «${assigneeName}» без логина — задача без исполнителя`);

        const epic = one(row, 'epic');
        if (epic) {
            const target = ref(epic);
            if (target && target !== id) data.epic = target;
            else warn(`эпик ${epic} не в выгрузке — не перенесён`);
        }
        const parent = one(row, 'parent');
        if (parent) {
            const target = ref(parent);
            if (target && target !== id) data.parent = target;
            else warn(`родитель ${parent} не в выгрузке — не перенесён`);
        }
        const sprints = col(row, 'sprint');
        const sprintValue = sprints.at(-1);
        if (sprintValue) {
            const sprint = mapping.sprints[sprintValue] ?? null;
            if (sprint) data.sprint = sprint;
            else warn(`спринт «${sprintValue}» без пары — задача без спринта`);
        }
        const estimateText = one(row, 'estimate');
        if (estimateText) {
            const estimate = Number(estimateText.replace(',', '.'));
            if (Number.isFinite(estimate) && estimate >= ESTIMATE.min && estimate <= ESTIMATE.max)
                data.estimate = estimate;
            else warn(`оценка ${estimateText} вне 0,5…40 — не перенесена`);
        }
        const dueText = one(row, 'due');
        if (dueText) {
            const due = parseJiraDay(dueText);
            if (due) data.due = due;
            else warn(`срок «${dueText}» не похож на дату`);
        }
        const blockers = [...(blockedBy.get(id) ?? [])].filter((b) => b !== id).sort();
        if (blockers.length > 0) data.blocked_by = blockers;
        const related = [
            ...new Set(
                col(row, 'related')
                    .map(ref)
                    .filter((r): r is string => r !== null && r !== id),
            ),
        ].sort();
        if (related.length > 0) data.related = related;
        const tags = [
            ...new Set(
                col(row, 'tags')
                    .flatMap((t) => t.split(/\s+/))
                    .map(normalizeTag)
                    .filter(Boolean),
            ),
        ];
        if (tags.length > 0) data.tags = tags;
        data.created = parseJiraDate(one(row, 'created'), mapping.offsetMinutes) ?? stamp;
        data.updated =
            parseJiraDate(one(row, 'updated'), mapping.offsetMinutes) ?? (data.created);
        data.created_by = user(one(row, 'reporter')) ?? ctx.importer;
        data.external_id = key;

        const check = schema?.safeParse(data);
        if (check && !check.success) {
            plan.errors.push({
                key,
                message: check.error.issues
                    .map((i) => `${i.path.join('.')}: ${i.message}`)
                    .join('; '),
            });
            continue;
        }
        const text = serializeMarkdown(
            createMarkdown(data, body ? `${body}\n` : ''),
            TASK_FIELD_ORDER,
        );
        plan.tasks.push({
            key,
            id,
            path: `tasks/${id}.md`,
            text,
            title,
            status: data.status as string,
            type: data.type as string,
            assignee,
        });

        // Комментарии: `дата;автор;текст` — отдельные файлы с временем комментария.
        const taken = new Set(plan.comments.map((c) => c.path));
        for (const cell of col(row, 'comments')) {
            const [when = '', who = '', ...rest] = cell.split(';');
            const textPart = rest.join(';').trim();
            if (!textPart) continue;
            const time = parseJiraDate(when, mapping.offsetMinutes);
            const author = user(who.trim());
            const commentBody = wikiToMarkdown(textPart);
            const comment = createComment(
                {
                    target: id,
                    author: author ?? ctx.importer,
                    body: author
                        ? commentBody
                        : `*Автор в Jira: ${who.trim() || 'неизвестен'}*\n\n${commentBody}`,
                },
                time ? Date.parse(time) : now,
                taken,
            );
            taken.add(comment.path);
            plan.comments.push(comment);
        }
    }
    return plan;
}

/** Первая строка коммита импорта и заголовок MR: `tasks: import 12 from jira`. */
export function describeImport(plan: ImportPlan): string {
    return `tasks: import ${plan.tasks.length} from jira`;
}
