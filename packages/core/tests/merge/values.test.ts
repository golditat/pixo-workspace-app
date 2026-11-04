import { describe, expect, it } from 'vitest';

import { mergeValues } from '../../src';

describe('слияние значений frontmatter', () => {
    const base = {
        status: 'todo',
        assignee: 'ivan-petrov',
        tags: ['выплаты'],
        score: { reach: 400, effort: 5 },
    };

    it('разные поля — без конфликта', () => {
        const ours = { ...base, status: 'in-progress' };
        const theirs = { ...base, assignee: 'alexey-k' };
        expect(mergeValues(base, ours, theirs)).toEqual({
            value: { ...base, status: 'in-progress', assignee: 'alexey-k' },
            conflicts: [],
        });
    });

    it('одно поле по-разному — конфликт с тремя версиями, пока ваше', () => {
        const result = mergeValues(
            base,
            { ...base, status: 'done' },
            { ...base, status: 'in-review' },
        );
        expect(result.conflicts).toEqual([
            { path: 'status', base: 'todo', ours: 'done', theirs: 'in-review' },
        ]);
        expect(result.value).toMatchObject({ status: 'done' });
    });

    it('решение человека по пути поля', () => {
        const result = mergeValues(
            base,
            { ...base, status: 'done' },
            { ...base, status: 'in-review' },
            { status: 'theirs' },
        );
        expect(result).toEqual({ value: { ...base, status: 'in-review' }, conflicts: [] });
        const ours = mergeValues(
            base,
            { ...base, status: 'done' },
            { ...base, status: 'in-review' },
            { status: 'ours' },
        );
        expect(ours.value).toMatchObject({ status: 'done' });
    });

    it('вложенные объекты — по ключам, конфликт с полным путём', () => {
        const ours = { ...base, score: { reach: 500, effort: 5 } };
        const theirs = { ...base, score: { reach: 400, effort: 3 } };
        expect(mergeValues(base, ours, theirs).value).toMatchObject({
            score: { reach: 500, effort: 3 },
        });

        const clash = mergeValues(
            base,
            { ...base, score: { reach: 1, effort: 5 } },
            { ...base, score: { reach: 2, effort: 5 } },
        );
        expect(clash.conflicts.map((c) => c.path)).toEqual(['score.reach']);
    });

    it('списки — как множества: добавленное остаётся, удалённое уходит', () => {
        const ours = { ...base, tags: ['выплаты', 'сбп'] };
        const theirs = { ...base, tags: ['чеки'] };
        expect(mergeValues(base, ours, theirs).value).toMatchObject({ tags: ['сбп', 'чеки'] });
    });

    it('добавленные и удалённые поля', () => {
        const ours: Record<string, unknown> = { ...base, epic: 'EPIC-007' };
        const theirs: Record<string, unknown> = { ...base };
        delete theirs.assignee;
        expect(mergeValues(base, ours, theirs).value).toEqual({
            status: 'todo',
            tags: ['выплаты'],
            score: { reach: 400, effort: 5 },
            epic: 'EPIC-007',
        });
    });

    it('updated — более позднее, без конфликта', () => {
        const b = { updated: '2026-11-01T10:00:00Z' };
        const result = mergeValues(
            b,
            { updated: '2026-11-04T08:00:00Z' },
            { updated: '2026-11-03T09:00:00Z' },
        );
        expect(result).toEqual({ value: { updated: '2026-11-04T08:00:00Z' }, conflicts: [] });
        expect(
            mergeValues(b, { updated: '2026-11-02T00:00:00Z' }, { updated: '2026-11-05T00:00:00Z' })
                .value,
        ).toEqual({
            updated: '2026-11-05T00:00:00Z',
        });
    });

    it('объект против скаляра и список объектов — конфликт', () => {
        expect(mergeValues(1, { a: 1 }, 2).conflicts).toHaveLength(1);
        expect(mergeValues([], [{ a: 1 }], [{ a: 2 }]).conflicts).toHaveLength(1);
        expect(mergeValues(undefined, { a: 1 }, { b: 2 }).value).toEqual({ a: 1, b: 2 });
    });
});
