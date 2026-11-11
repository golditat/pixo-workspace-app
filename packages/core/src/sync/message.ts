import { deepEqual } from '../format/equal';
import { parseMarkdown } from '../format/markdown';
import { detectFileKind } from '../schema/files';
import { TASK_FIELD_ORDER } from '../schema/task';

/** Изменение одного файла: содержимое в последнем коммите и сейчас; `null` — файла нет. */
export interface FileChange {
    path: string;
    before: string | null;
    after: string | null;
}

/** Трейлер коммита с версией клиента: `Workspace-Client: desktop/0.1.0`. */
export const CLIENT_TRAILER = 'Workspace-Client';

const MAX_SUMMARY = 100;

function stem(path: string, ext: string): string {
    const name = path.slice(path.lastIndexOf('/') + 1);
    return name.endsWith(ext) ? name.slice(0, -ext.length) : name;
}

function verb(change: FileChange): 'create' | 'delete' | 'edit' {
    if (change.before === null) return 'create';
    if (change.after === null) return 'delete';
    return 'edit';
}

function frontmatter(text: string | null): { data: Record<string, unknown>; body: string } | null {
    if (text === null) return null;
    const parsed = parseMarkdown(text);
    return parsed.success ? { data: parsed.file.data, body: parsed.file.body } : null;
}

function scalar(value: unknown): string | null {
    if (value === undefined || value === null) return '—';
    if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') {
        return String(value);
    }
    return null;
}

/** Что поменялось в задаче: `status todo → in-progress, assignee`. */
function taskFieldChanges(before: string, after: string): string {
    const a = frontmatter(before);
    const b = frontmatter(after);
    if (!a || !b) return 'edit';
    const keys = [...new Set([...Object.keys(a.data), ...Object.keys(b.data)])].filter(
        (key) => key !== 'updated' && !deepEqual(a.data[key], b.data[key]),
    );
    const order = (key: string) => {
        const i = (TASK_FIELD_ORDER as readonly string[]).indexOf(key);
        return i === -1 ? TASK_FIELD_ORDER.length : i;
    };
    keys.sort((x, y) => order(x) - order(y));
    const parts = keys.map((key) => {
        const from = scalar(a.data[key]);
        const to = scalar(b.data[key]);
        return from !== null && to !== null ? `${key} ${from} → ${to}` : key;
    });
    if (a.body !== b.body) parts.push('body');
    if (parts.length === 0) return 'edit';
    const full = parts.join(', ');
    // Длинный список значений — только имена полей.
    return full.length <= MAX_SUMMARY
        ? full
        : [...keys, ...(a.body !== b.body ? ['body'] : [])].join(', ');
}

/**
 * Первая строка сообщения коммита по изменению файла — по правилам M1:
 * `task(TASK-0142): status todo → in-progress`, `docs: edit payouts/sbp-spec`, `comment(TASK-0142)`.
 */
export function describeChange(change: FileChange): string {
    const { path } = change;
    const action = verb(change);
    switch (detectFileKind(path)) {
        case 'task': {
            const id = stem(path, '.md');
            if (action !== 'edit') return `task(${id}): ${action}`;
            return `task(${id}): ${taskFieldChanges(change.before ?? '', change.after ?? '')}`;
        }
        case 'task-draft':
            return action === 'edit'
                ? `task(draft): ${taskFieldChanges(change.before ?? '', change.after ?? '')}`
                : `task(draft): ${action}`;
        case 'comment': {
            const target = path.slice('comments/'.length, path.lastIndexOf('/'));
            return action === 'create' ? `comment(${target})` : `comment(${target}): ${action}`;
        }
        case 'sprint':
            return `sprint(${stem(path, '.md')}): ${action}`;
        case 'doc':
            return `docs: ${action} ${path.slice('docs/'.length, -'.md'.length)}`;
        case 'artifact':
            return `artifact(${stem(path, '.artifact.html')}): ${action}`;
        case 'workspace':
        case 'access':
        case 'agent':
            return `config: ${action} ${path}`;
        default:
            return `${action} ${path}`;
    }
}

/** Необязательные части сообщения: текст после темы и трейлеры (`Agent: triage`). */
export interface MessageExtra {
    body?: string;
    trailers?: readonly (readonly [string, string])[];
}

/** Полное сообщение коммита: первая строка, текст, трейлеры и трейлер версии клиента. */
export function commitMessage(
    summary: string,
    clientVersion: string,
    extra: MessageExtra = {},
): string {
    const body = extra.body?.trim();
    const trailers = [
        ...(extra.trailers ?? []).map(
            ([key, value]) => `${key}: ${value.replace(/\s+/g, ' ').trim()}`,
        ),
        `${CLIENT_TRAILER}: desktop/${clientVersion}`,
    ];
    return [summary, ...(body ? [body] : []), trailers.join('\n')].join('\n\n');
}

function shortPath(path: string): string {
    return path.replace(/^docs\//, '').replace(/\.md$/, '');
}

/** Первая строка коммита для переименования или переноса: `docs: rename payouts/sbp-spec → payouts/vyplaty`. */
export function describeMove(from: string, to: string): string {
    const scope =
        from.startsWith('docs/') || from === 'docs' ? 'docs' : (from.split('/')[0] ?? 'files');
    const sameDir = from.slice(0, from.lastIndexOf('/')) === to.slice(0, to.lastIndexOf('/'));
    return `${scope}: ${sameDir ? 'rename' : 'move'} ${shortPath(from)} → ${shortPath(to)}`;
}

/** Первая строка коммита для удаления файла или папки целиком. */
export function describeRemove(path: string): string {
    const scope = path.startsWith('docs/') ? 'docs' : (path.split('/')[0] ?? 'files');
    return `${scope}: delete ${shortPath(path)}`;
}

/** Первая строка коммита для «Вернуть эту версию»: `docs: revert payouts/sbp-spec to 1a2b3c4`. */
export function describeRevert(path: string, commit: string): string {
    const scope = path.startsWith('docs/') ? 'docs' : (path.split('/')[0] ?? 'files');
    return `${scope}: revert ${shortPath(path)} to ${commit.slice(0, 7)}`;
}
