import { parseYaml } from '../format/yaml';
import { linkName } from '../links/links';
import { detectFileKind } from '../schema/files';
import { createDraftTask, draftUlid } from '../tasks/numbering';
import type { TreeEntry } from '../tree/tree';
import { buildTree, type TreeNode } from '../tree/tree';

/** Подсказка после `[[`: что показать и что вставить. */
export interface LinkOption {
    label: string;
    detail: string;
    /** Цель ссылки: `TASK-0142`, `sbp-spec`, `payouts/sbp-spec` (если короткое имя занято). */
    target: string;
    kind: 'task' | 'doc';
}

/**
 * Документы и задачи для автодополнения ссылок. Цель — короткое имя файла, если оно уникально,
 * иначе путь от `docs/`. Подпись — как в дереве: заголовок документа, «номер · название» задачи.
 */
export function linkOptions(entries: readonly TreeEntry[]): LinkOption[] {
    const names = new Map<string, number>();
    for (const { path } of entries) {
        if (path.endsWith('.md')) names.set(linkName(path), (names.get(linkName(path)) ?? 0) + 1);
    }
    const labels = new Map<string, string>();
    const walk = (nodes: readonly TreeNode[]) => {
        for (const node of nodes) {
            if (node.kind === 'file') labels.set(node.path, node.label);
            walk(node.children);
        }
    };
    walk(buildTree(entries));

    const options: LinkOption[] = [];
    for (const { path } of entries) {
        const kind = detectFileKind(path);
        const label = labels.get(path);
        if (label === undefined) continue;
        if (kind === 'task') {
            options.push({ label, detail: 'задача', target: linkName(path), kind: 'task' });
        } else if (kind === 'task-draft') {
            options.push({
                label,
                detail: 'черновик',
                target: `draft:${draftUlid(path) ?? ''}`,
                kind: 'task',
            });
        } else if (kind === 'doc' && !path.endsWith('/index.md')) {
            const short = linkName(path);
            const target =
                names.get(short) === 1 ? short : path.slice('docs/'.length, -'.md'.length);
            options.push({
                label,
                detail: path.slice('docs/'.length, path.lastIndexOf('/') + 1) || 'docs',
                target,
                kind: 'doc',
            });
        }
    }
    return options;
}

/** Участник для `@`: логин и роль из `access.yml`. */
export interface MemberOption {
    login: string;
    role: string;
}

export function memberOptions(accessYml: string | null): MemberOption[] {
    if (!accessYml) return [];
    const parsed = parseYaml(accessYml);
    const members = parsed.success ? parsed.file.data.members : undefined;
    if (!members || typeof members !== 'object') return [];
    return Object.entries(members as Record<string, { role?: unknown }>).map(([login, value]) => ({
        login,
        role: typeof value?.role === 'string' ? value.role : '',
    }));
}

/** Команда после `/`. `insert` — текст вместо `/команды`; без него команду выполняет приложение. */
export interface SlashCommand {
    id: 'table' | 'checklist' | 'mermaid' | 'artifact' | 'task-from-selection';
    label: string;
    detail: string;
    insert?: string;
}

export const SLASH_COMMANDS: readonly SlashCommand[] = [
    {
        id: 'table',
        label: 'Таблица',
        detail: 'две колонки, две строки',
        insert: '| Колонка | Колонка |\n| --- | --- |\n|  |  |\n|  |  |\n',
    },
    { id: 'checklist', label: 'Чек-лист', detail: 'пункт с галочкой', insert: '- [ ] ' },
    {
        id: 'mermaid',
        label: 'Mermaid',
        detail: 'схема из блока кода',
        insert: '```mermaid\nflowchart LR\n    A --> B\n```\n',
    },
    { id: 'artifact', label: 'Создать артефакт', detail: 'калькулятор, схема, дашборд' },
    {
        id: 'task-from-selection',
        label: 'Создать задачу из выделения',
        detail: 'черновик со ссылкой',
    },
];

/**
 * Задача из выделенного текста: первая строка — название, остальное — описание. Задача — офлайн-черновик
 * (номер выдаст синхронизация), в тексте вместо выделения — ссылка `[[draft:<ulid>]]`.
 */
export function taskFromSelection(
    selection: string,
    createdBy: string,
    now: number = Date.now(),
    random: () => number = Math.random,
): { path: string; text: string; link: string } | null {
    const lines = selection.trim().split(/\r?\n/);
    const title = (lines[0] ?? '')
        .replace(/^[-*]\s+(\[[ x]\]\s+)?/, '')
        .trim()
        .slice(0, 160);
    if (title.length < 3) return null;
    const body = lines.slice(1).join('\n').trim();
    const draft = createDraftTask(
        { title, type: 'feature', status: 'backlog', createdBy, body: body ? `${body}\n` : '' },
        now,
        random,
    );
    return { path: draft.path, text: draft.text, link: `[[draft:${draft.ulid}]]` };
}
