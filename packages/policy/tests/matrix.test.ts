import { describe, expect, it } from 'vitest';

import { type MatrixCell, roleMatrix } from '../src';

const show = (cell: MatrixCell) => (cell.kind === 'note' ? cell.text : cell.kind);

describe('«Что может каждая роль» (экран 7)', () => {
    it('по умолчанию — как на макете', () => {
        expect(
            roleMatrix(null).map((row) => [
                row.label,
                show(row.cells.admin),
                show(row.cells.lead),
                show(row.cells.developer),
                show(row.cells.observer),
            ]),
        ).toEqual([
            ['Читать и комментировать', 'yes', 'yes', 'yes', 'yes'],
            ['Править документы', 'yes', 'yes', 'кроме ADR', 'no'],
            ['Задачи: статус, описание, оценка', 'yes', 'yes', 'yes', 'no'],
            ['Назначать исполнителя', 'yes', 'yes', 'себя', 'no'],
            ['Приоритет и спринты', 'yes', 'yes', 'через PR', 'no'],
            ['Принимать предложения агентов', 'yes', 'yes', 'свои', 'no'],
            ['Роли и агенты', 'утверждает', 'предлагает', 'no', 'no'],
        ]);
    });

    it('донастройка ролей в access.yml видна сразу', () => {
        const matrix = roleMatrix({
            members: {},
            roles: {
                developer: {
                    tasks: { fields: ['title'], assignee: 'any' },
                    paths: { write: ['tasks/**', 'sprints/**'], deny: [] },
                },
                lead: {
                    tasks: {
                        fields: ['title', 'body', 'status', 'estimate', 'score', 'pin', 'sprint'],
                        assignee: 'none',
                    },
                },
            },
        });
        const row = (label: string) => matrix.find((r) => r.label === label);
        expect(show(row('Править документы')?.cells.developer ?? { kind: 'no' })).toBe('через PR');
        expect(
            show(row('Задачи: статус, описание, оценка')?.cells.developer ?? { kind: 'no' }),
        ).toBe('частично');
        expect(show(row('Назначать исполнителя')?.cells.developer ?? { kind: 'no' })).toBe('yes');
        expect(show(row('Назначать исполнителя')?.cells.lead ?? { kind: 'no' })).toBe('через PR');
        expect(show(row('Приоритет и спринты')?.cells.lead ?? { kind: 'no' })).toBe('yes');
        const noTasks = roleMatrix({
            members: {},
            roles: { developer: { paths: { write: ['docs/**'] } } },
        });
        expect(
            show(
                noTasks.find((r) => r.label === 'Назначать исполнителя')?.cells.developer ?? {
                    kind: 'no',
                },
            ),
        ).toBe('через PR');
        expect(
            show(
                noTasks.find((r) => r.label === 'Задачи: статус, описание, оценка')?.cells
                    .developer ?? { kind: 'no' },
            ),
        ).toBe('через PR');
    });
});
