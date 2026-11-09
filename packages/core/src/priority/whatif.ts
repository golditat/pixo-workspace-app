import { setSprintCapacity } from '../sprints/sprints';
import type { Backlog, Framework } from './backlog';
import { setScoreValue, switchFramework } from './backlog';

/**
 * «Что если» (M6, BL-7): черновик весов (формулы), ёмкости и оценок — только в памяти. Очередь
 * считается по виртуальным текстам; «Применить» превращает черновик в правки файлов одним
 * коммитом, «Сбросить» — просто забыть черновик: на диск ничего не пишется.
 */
export interface Draft {
    /** Путь задачи → критерии (`null` — очистить). */
    values: ReadonlyMap<string, Readonly<Record<string, number | null>>>;
    /** Ёмкость спринта для границы; `null` — как в файлах. */
    capacity: number | null;
    /** Формула; `null` — как в workspace.yml. */
    framework: Exclude<Framework, 'custom'> | null;
}

export const EMPTY_DRAFT: Draft = { values: new Map(), capacity: null, framework: null };

/** Сколько изменений в черновике: задачи, ёмкость, формула. */
export function draftSize(draft: Draft): number {
    return draft.values.size + (draft.capacity !== null ? 1 : 0) + (draft.framework ? 1 : 0);
}

/** Добавить в черновик значение критерия задачи. */
export function draftValue(draft: Draft, path: string, field: string, value: number | null): Draft {
    const values = new Map(draft.values);
    values.set(path, { ...(values.get(path) ?? {}), [field]: value });
    return { ...draft, values };
}

function withValues(
    text: string,
    values: Readonly<Record<string, number | null>>,
    now: number,
): string {
    let next = text;
    for (const [field, value] of Object.entries(values))
        next = setScoreValue(next, field, value, now);
    return next;
}

/** Тексты задач с черновиком — для расчёта очереди. Неизменённые — те же строки. */
export function draftTexts(
    texts: ReadonlyMap<string, string>,
    draft: Draft,
    now: number = Date.now(),
): Map<string, string> {
    const next = new Map(texts);
    for (const [path, values] of draft.values) {
        const text = texts.get(path);
        if (text !== undefined) next.set(path, withValues(text, values, now));
    }
    return next;
}

/** workspace.yml с формулой из черновика. */
export function draftWorkspace(workspaceYml: string | null, draft: Draft): string | null {
    if (!draft.framework || workspaceYml === null) return workspaceYml;
    return switchFramework(workspaceYml, draft.framework) ?? workspaceYml;
}

/**
 * Сдвиг мест: на сколько строка поднялась (+) или опустилась (−) относительно очереди без
 * черновика. Новые в очереди и не сдвинутые — не попадают.
 */
export function positionShifts(base: Backlog, next: Backlog): Map<string, number> {
    const before = new Map(base.rows.map((row, i) => [row.path, i]));
    const shifts = new Map<string, number>();
    next.rows.forEach((row, i) => {
        const was = before.get(row.path);
        if (was !== undefined && was !== i) shifts.set(row.path, was - i);
    });
    return shifts;
}

/**
 * «Применить»: правки файлов из черновика — задачи, workspace.yml (формула), файл спринта
 * (ёмкость). Отдаётся одним набором — один коммит.
 */
export function draftChanges(
    texts: ReadonlyMap<string, string>,
    draft: Draft,
    options: {
        workspaceYml: string | null;
        /** Файл спринта, чья граница считается; для ёмкости. */
        sprintPath: string | null;
        now?: number;
    },
): Map<string, string> {
    const now = options.now ?? Date.now();
    const changes = new Map<string, string>();
    for (const [path, values] of draft.values) {
        const text = texts.get(path);
        if (text === undefined) continue;
        const next = withValues(text, values, now);
        if (next !== text) changes.set(path, next);
    }
    if (draft.framework && options.workspaceYml !== null) {
        const next = switchFramework(options.workspaceYml, draft.framework);
        if (next !== null && next !== options.workspaceYml) changes.set('workspace.yml', next);
    }
    if (draft.capacity !== null && options.sprintPath) {
        const text = texts.get(options.sprintPath);
        if (text !== undefined) {
            const next = setSprintCapacity(text, draft.capacity);
            if (next !== text) changes.set(options.sprintPath, next);
        }
    }
    return changes;
}
