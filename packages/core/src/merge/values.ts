import { deepEqual, isPlainObject } from '../format/equal';

/** Конфликт значения: обе стороны поменяли одно поле по-разному. `path` — `status`, `score.reach`. */
export interface FieldConflict {
    path: string;
    base: unknown;
    ours: unknown;
    theirs: unknown;
}

export type Side = 'ours' | 'theirs';

function isScalarList(value: unknown): value is (string | number | boolean)[] {
    return Array.isArray(value) && value.every((item) => item === null || typeof item !== 'object');
}

/** Слияние списков как множеств: добавленное любой стороной остаётся, удалённое любой — уходит. */
function mergeSets(base: unknown[], ours: unknown[], theirs: unknown[]): unknown[] {
    const removed = new Set(base.filter((item) => !ours.includes(item) || !theirs.includes(item)));
    const result = ours.filter((item) => !removed.has(item));
    for (const item of theirs) {
        if (!removed.has(item) && !result.includes(item)) result.push(item);
    }
    return result;
}

/**
 * Трёхстороннее слияние значений YAML. Объекты — по ключам, списки скаляров — как множества,
 * `updated` верхнего уровня — более позднее. `choices` решают конфликты по пути поля.
 */
export function mergeValues(
    base: unknown,
    ours: unknown,
    theirs: unknown,
    choices: Readonly<Record<string, Side>> = {},
    path = '',
): { value: unknown; conflicts: FieldConflict[] } {
    if (deepEqual(ours, theirs)) return { value: ours, conflicts: [] };
    if (deepEqual(ours, base)) return { value: theirs, conflicts: [] };
    if (deepEqual(theirs, base)) return { value: ours, conflicts: [] };

    if (path === 'updated' && typeof ours === 'string' && typeof theirs === 'string') {
        return { value: ours > theirs ? ours : theirs, conflicts: [] };
    }
    if (
        isPlainObject(ours) &&
        isPlainObject(theirs) &&
        (base === undefined || isPlainObject(base))
    ) {
        const b = base ?? {};
        const value: Record<string, unknown> = {};
        const conflicts: FieldConflict[] = [];
        const keys = [...new Set([...Object.keys(ours), ...Object.keys(theirs)])];
        for (const key of keys) {
            const merged = mergeValues(
                b[key],
                ours[key],
                theirs[key],
                choices,
                path ? `${path}.${key}` : key,
            );
            conflicts.push(...merged.conflicts);
            if (merged.value !== undefined) value[key] = merged.value;
        }
        return { value, conflicts };
    }
    if (isScalarList(ours) && isScalarList(theirs) && (base === undefined || isScalarList(base))) {
        return { value: mergeSets(base ?? [], ours, theirs), conflicts: [] };
    }
    const choice = choices[path];
    if (choice) return { value: choice === 'ours' ? ours : theirs, conflicts: [] };
    return { value: ours, conflicts: [{ path, base, ours, theirs }] };
}
