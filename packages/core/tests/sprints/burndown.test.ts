import { describe, expect, it } from 'vitest';

import { buildBurndown } from '../../src';

const finals = new Set(['done']);
const dayEnd = (date: string) => Date.parse(`${date}T23:59:59Z`);
const at = (iso: string) => Date.parse(iso);

describe('burndown', () => {
    it('остаток по истории статусов, идеальная линия, будущие дни без факта', () => {
        const burndown = buildBurndown(
            { start: '2026-11-01', end: '2026-11-05' },
            [
                {
                    estimate: 5,
                    current: 'done',
                    history: [
                        { at: at('2026-11-03T12:00:00Z'), status: 'done' },
                        { at: at('2026-10-30T10:00:00Z'), status: 'todo' },
                    ],
                },
                {
                    estimate: 3,
                    current: 'in-progress',
                    history: [{ at: at('2026-10-30T10:00:00Z'), status: 'todo' }],
                },
                // Закрыли и открыли снова — снова в остатке.
                {
                    estimate: 2,
                    current: 'todo',
                    history: [
                        { at: at('2026-10-30T10:00:00Z'), status: 'todo' },
                        { at: at('2026-11-01T10:00:00Z'), status: 'done' },
                        { at: at('2026-11-02T10:00:00Z'), status: 'todo' },
                    ],
                },
                // Без оценки и без истории (новый черновик) — не влияет.
                { estimate: null, current: 'todo', history: [] },
            ],
            { finals, today: '2026-11-04', dayEnd },
        );
        expect(burndown.total).toBe(10);
        expect(burndown.days).toEqual([
            { date: '2026-11-01', ideal: 10, remaining: 8 },
            { date: '2026-11-02', ideal: 7.5, remaining: 10 },
            { date: '2026-11-03', ideal: 5, remaining: 5 },
            { date: '2026-11-04', ideal: 2.5, remaining: 5 },
            { date: '2026-11-05', ideal: 0, remaining: null },
        ]);
    });

    it('до первой версии — её статус; сегодня — по рабочей копии; один день', () => {
        const burndown = buildBurndown(
            { start: '2026-11-01', end: '2026-11-01' },
            [
                {
                    estimate: 4,
                    current: 'done',
                    history: [{ at: at('2026-11-05T10:00:00Z'), status: 'todo' }],
                },
            ],
            { finals, today: '2026-11-01', dayEnd },
        );
        expect(burndown.days).toEqual([{ date: '2026-11-01', ideal: 4, remaining: 0 }]);
        const past = buildBurndown(
            { start: '2026-11-01', end: '2026-11-02' },
            [
                {
                    estimate: 1,
                    current: 'todo',
                    history: [{ at: at('2026-11-05T10:00:00Z'), status: 'done' }],
                },
            ],
            { finals, today: '2026-11-10', dayEnd },
        );
        expect(past.days.map((d) => d.remaining)).toEqual([0, 0]);
    });
});
