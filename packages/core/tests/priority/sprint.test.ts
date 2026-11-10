import { describe, expect, it } from 'vitest';

import { buildQueue, type SprintCandidate, sprintCapacity, sprintCut } from '../../src';

const c = (id: string, estimate: number | null, blockedBy: string[] = []): SprintCandidate => ({
    id,
    estimate,
    blockedBy,
});

describe('граница спринта', () => {
    it('складывает estimate по очереди, пока влезает', () => {
        const cut = sprintCut([c('A', 8), c('B', 5), c('C', 7), c('D', 3)], 20);
        expect(cut.included).toEqual(['A', 'B', 'C']);
        expect(cut.used).toBe(20);
        expect(cut.boundary).toBe(3);
        expect(cut.items.at(-1)).toEqual({ id: 'D', fit: 'over' });
    });

    it('не влезшая пропускается, следующая берётся, если не зависит от неё', () => {
        const cut = sprintCut(
            [c('A', 13), c('B', 8), c('C', 5), c('D', 3, ['B']), c('E', 2), c('F', 1, ['D'])],
            20,
        );
        expect(cut.items).toEqual([
            { id: 'A', fit: 'in' },
            { id: 'B', fit: 'over' },
            { id: 'C', fit: 'in' },
            { id: 'D', fit: 'blocked', blocker: 'B' },
            { id: 'E', fit: 'in' },
            { id: 'F', fit: 'blocked', blocker: 'D' },
        ]);
        expect(cut.used).toBe(20);
        expect(cut.boundary).toBe(5);
    });

    it('без estimate — не попадает, и зависящие от неё тоже', () => {
        const cut = sprintCut([c('A', null), c('B', 2, ['A']), c('C', 0), c('D', 3)], 20);
        expect(cut.items).toEqual([
            { id: 'A', fit: 'no-estimate' },
            { id: 'B', fit: 'blocked', blocker: 'A' },
            { id: 'C', fit: 'no-estimate' },
            { id: 'D', fit: 'in' },
        ]);
    });

    it('блокер ниже по очереди и вне очереди — не мешает; дробные SP складываются точно', () => {
        const cut = sprintCut([c('A', 0.5, ['B', 'TASK-0404']), c('B', 0.1), c('C', 0.2)], 0.8);
        expect(cut.included).toEqual(['A', 'B', 'C']);
        expect(cut.used).toBeCloseTo(0.8);
    });

    it('ничего не влезло — граница в начале', () => {
        expect(sprintCut([c('A', 40)], 20)).toMatchObject({ included: [], used: 0, boundary: 0 });
        expect(sprintCut([], 20)).toMatchObject({ items: [], boundary: 0 });
    });

    it('работает прямо по записям очереди', () => {
        const queue = buildQueue([
            { id: 'TASK-0001', score: 90, blockedBy: ['TASK-0002'], estimate: 5 },
            { id: 'TASK-0002', score: 1, blockedBy: [], estimate: 13 },
            { id: 'TASK-0003', score: 50, blockedBy: [], estimate: 3 },
        ]);
        const cut = sprintCut(queue.entries, 10);
        expect(cut.items).toEqual([
            { id: 'TASK-0002', fit: 'over' },
            { id: 'TASK-0001', fit: 'blocked', blocker: 'TASK-0002' },
            { id: 'TASK-0003', fit: 'in' },
        ]);
    });

    it('ёмкость: из файла спринта, иначе из workspace.yml', () => {
        expect(sprintCapacity({ capacity_sp: 15 }, 20)).toBe(15);
        expect(sprintCapacity({}, 20)).toBe(20);
        expect(sprintCapacity({ capacity_sp: 0 }, 20)).toBe(20);
        expect(sprintCapacity(null, undefined)).toBeNull();
        expect(sprintCapacity({ capacity_sp: '15' }, -1)).toBeNull();
    });
});
