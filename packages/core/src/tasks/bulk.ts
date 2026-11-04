import { parseMarkdown, serializeMarkdown } from '../format/markdown';
import { TASK_FIELD_ORDER } from '../schema/task';
import { allowedStatuses } from './card';
import { taskLabel } from './numbering';
import type { StatusInfo } from './status';

/** Массовое действие над выбранными задачами (M3). */
export type BulkAction =
    | {
          kind: 'set';
          field: 'status' | 'assignee' | 'sprint' | 'type' | 'epic';
          value: string | null;
      }
    | { kind: 'add-tag'; tag: string }
    | { kind: 'remove-tag'; tag: string };

function iso(now: number): string {
    return new Date(now).toISOString().replace(/\.\d{3}Z$/, 'Z');
}

/**
 * Поля задачи: `undefined` — убрать поле; `updated` ставится всегда. Тот же текст — если ничего
 * не поменялось.
 */
export function setTaskFields(
    text: string,
    patch: Record<string, unknown>,
    now: number = Date.now(),
): string {
    const parsed = parseMarkdown(text);
    if (!parsed.success) return text;
    const data: Record<string, unknown> = { ...parsed.file.data };
    let changed = false;
    for (const [key, value] of Object.entries(patch)) {
        const before = JSON.stringify(data[key]);
        if (value === undefined) delete data[key];
        else data[key] = value;
        if (JSON.stringify(data[key]) !== before) changed = true;
    }
    if (!changed) return text;
    data.updated = iso(now);
    return serializeMarkdown({ ...parsed.file, data }, TASK_FIELD_ORDER);
}

export interface BulkPlan {
    /** Новые тексты изменённых файлов. */
    texts: Map<string, string>;
    /** Задачи, которые не изменились, и почему. */
    skipped: { path: string; label: string; reason: string }[];
}

/**
 * План массового изменения: какие файлы и как поменять. Статус проверяется по `transitions` —
 * запрещённый переход пропускает задачу с причиной. Всё изменённое уйдёт одним коммитом.
 */
export function planBulk(
    texts: ReadonlyMap<string, string>,
    paths: readonly string[],
    action: BulkAction,
    options: {
        statuses: readonly StatusInfo[];
        transitions?: Record<string, string[]>;
        now?: number;
    },
): BulkPlan {
    const now = options.now ?? Date.now();
    const plan: BulkPlan = { texts: new Map(), skipped: [] };
    for (const path of paths) {
        const text = texts.get(path);
        const parsed = text === undefined ? null : parseMarkdown(text);
        if (text === undefined || !parsed?.success) {
            plan.skipped.push({ path, label: path, reason: 'файл не читается' });
            continue;
        }
        const data = parsed.file.data;
        const label = taskLabel(data.id);
        let patch: Record<string, unknown>;
        if (action.kind === 'set') {
            if (action.field === 'status' && action.value !== null) {
                const from = typeof data.status === 'string' ? data.status : 'backlog';
                if (
                    from !== action.value &&
                    !allowedStatuses(from, options.statuses, options.transitions).has(action.value)
                ) {
                    plan.skipped.push({ path, label, reason: 'переход запрещён правилами' });
                    continue;
                }
            }
            patch = { [action.field]: action.value ?? undefined };
        } else {
            const tags = Array.isArray(data.tags) ? data.tags.map(String) : [];
            const next =
                action.kind === 'add-tag'
                    ? tags.includes(action.tag)
                        ? tags
                        : [...tags, action.tag]
                    : tags.filter((t) => t !== action.tag);
            patch = { tags: next.length > 0 ? next : undefined };
        }
        const updated = setTaskFields(text, patch, now);
        if (updated !== text) plan.texts.set(path, updated);
    }
    return plan;
}

/** Первая строка коммита массового изменения: `tasks: set status in-review (5)`. */
export function describeBulk(action: BulkAction, count: number): string {
    if (action.kind === 'set')
        return action.value === null
            ? `tasks: unset ${action.field} (${count})`
            : `tasks: set ${action.field} ${action.value} (${count})`;
    return `tasks: ${action.kind === 'add-tag' ? 'tag' : 'untag'} ${action.tag} (${count})`;
}
