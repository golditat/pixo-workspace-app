import { describe, expect, it } from 'vitest';

import { buildQueue, type QueueTask } from '../../src';

function task(id: string, score: number | null, extra: Partial<QueueTask> = {}): QueueTask {
    return { id, score, blockedBy: [], ...extra };
}

const ids = (tasks: QueueTask[]) => buildQueue(tasks).entries.map((e) => e.id);

describe('очередь бэклога', () => {
    it('по убыванию балла, без балла — в конце с «Нужна оценка», равные — по номеру', () => {
        const queue = buildQueue([
            task('TASK-0003', 10),
            task('TASK-0001', null),
            task('TASK-10000', 50),
            task('TASK-9999', 50),
            task('TASK-0002', 99),
        ]);
        expect(queue.entries.map((e) => e.id)).toEqual([
            'TASK-0002',
            'TASK-9999',
            'TASK-10000',
            'TASK-0003',
            'TASK-0001',
        ]);
        expect(queue.entries.map((e) => e.position)).toEqual([1, 2, 3, 4, 5]);
        expect(queue.entries.at(-1)).toMatchObject({ needsEstimate: true, score: null });
        expect(queue.warnings).toEqual([]);
    });

    it('закреплённые — первыми по pin.rank', () => {
        expect(
            ids([
                task('TASK-0001', 100),
                task('TASK-0002', 1, { pin: { rank: 2, reason: 'Обещали клиенту' } }),
                task('TASK-0003', null, { pin: { rank: 1, reason: 'Регулятор' } }),
            ]),
        ).toEqual(['TASK-0003', 'TASK-0002', 'TASK-0001']);
    });

    it('блокер поднимается над задачей, которую блокирует, и подписан', () => {
        const queue = buildQueue([
            task('TASK-0001', 90, { blockedBy: ['TASK-0002'] }),
            task('TASK-0002', 5),
            task('TASK-0003', 50),
            task('TASK-0004', 95),
        ]);
        expect(queue.entries.map((e) => e.id)).toEqual([
            'TASK-0004',
            'TASK-0002',
            'TASK-0001',
            'TASK-0003',
        ]);
        expect(queue.entries[1]).toMatchObject({ raisedBy: 'TASK-0001', blockedBy: [] });
        expect(queue.entries[2]).toMatchObject({ raisedBy: null, blockedBy: ['TASK-0002'] });
        expect(queue.entries[0]?.raisedBy).toBeNull();
    });

    it('цепочка блокеров тянется от самой важной задачи; без балла — тоже', () => {
        const queue = buildQueue([
            task('TASK-0001', 80, { blockedBy: ['TASK-0002'] }),
            task('TASK-0002', 10, { blockedBy: ['TASK-0003'] }),
            task('TASK-0003', null),
            task('TASK-0004', 50),
        ]);
        expect(queue.entries.map((e) => [e.id, e.raisedBy])).toEqual([
            ['TASK-0003', 'TASK-0001'],
            ['TASK-0002', 'TASK-0001'],
            ['TASK-0001', null],
            ['TASK-0004', null],
        ]);
        expect(queue.entries[0]?.needsEstimate).toBe(true);
    });

    it('блокер важнее блокируемой — не поднят; закрытые и неизвестные блокеры не держат', () => {
        const queue = buildQueue([
            task('TASK-0001', 10, { blockedBy: ['TASK-0002', 'TASK-0404', 'TASK-0001'] }),
            task('TASK-0002', 70),
            task('TASK-0003', 40),
        ]);
        expect(queue.entries.map((e) => [e.id, e.raisedBy])).toEqual([
            ['TASK-0002', null],
            ['TASK-0003', null],
            ['TASK-0001', null],
        ]);
        expect(queue.entries[2]?.blockedBy).toEqual(['TASK-0002']);
    });

    it('блокер всегда выше блокируемой — на любом наборе', () => {
        let seed = 7;
        const random = () => (seed = (seed * 48271) % 2147483647) / 2147483647;
        const tasks = Array.from({ length: 200 }, (_, i) =>
            task(`TASK-${String(i).padStart(4, '0')}`, random() < 0.1 ? null : random() * 100, {
                // Блокеры — только с меньшим номером: циклов нет.
                blockedBy:
                    i > 0 && random() < 0.4
                        ? [`TASK-${String(Math.floor(random() * i)).padStart(4, '0')}`]
                        : [],
            }),
        );
        const queue = buildQueue(tasks);
        const position = new Map(queue.entries.map((e) => [e.id, e.position]));
        for (const t of tasks) {
            for (const b of t.blockedBy) {
                expect(position.get(b)).toBeLessThan(position.get(t.id) as number);
            }
        }
        expect(queue.entries).toHaveLength(200);
    });

    it('цикл — предупреждение со списком задач, рёбра цикла не учитываются', () => {
        const queue = buildQueue([
            task('TASK-0001', 10, { blockedBy: ['TASK-0003'] }),
            task('TASK-0002', 30, { blockedBy: ['TASK-0001'] }),
            task('TASK-0003', 20, { blockedBy: ['TASK-0002'] }),
            task('TASK-0004', 5, { blockedBy: ['TASK-0002'] }),
            task('TASK-0005', 1, { blockedBy: ['TASK-0006'] }),
            task('TASK-0006', 2, { blockedBy: ['TASK-0005'] }),
        ]);
        expect(queue.warnings).toEqual([
            { kind: 'cycle', tasks: ['TASK-0001', 'TASK-0002', 'TASK-0003'] },
            { kind: 'cycle', tasks: ['TASK-0005', 'TASK-0006'] },
        ]);
        // Внутри цикла — по баллу; ребро из цикла наружу (0002 → 0004) соблюдается.
        expect(queue.entries.map((e) => e.id)).toEqual([
            'TASK-0002',
            'TASK-0003',
            'TASK-0001',
            'TASK-0004',
            'TASK-0006',
            'TASK-0005',
        ]);
        expect(queue.entries[0]?.blockedBy).toEqual([]);
        expect(queue.entries[3]?.blockedBy).toEqual(['TASK-0002']);
    });

    it('закреплённая поднимает своих блокеров в начало и предупреждает', () => {
        const queue = buildQueue([
            task('TASK-0001', 1, { pin: { rank: 1, reason: 'Срочно' }, blockedBy: ['TASK-0002'] }),
            task('TASK-0002', 2),
            task('TASK-0003', 99),
        ]);
        expect(queue.entries.map((e) => [e.id, e.raisedBy])).toEqual([
            ['TASK-0001', null],
            ['TASK-0002', 'TASK-0001'],
            ['TASK-0003', null],
        ]);
        expect(queue.warnings).toEqual([
            { kind: 'pinned-above-blocker', task: 'TASK-0001', blocker: 'TASK-0002' },
        ]);
    });

    it('закреплённый блокер не мешает: блокируемая просто по своему баллу', () => {
        const queue = buildQueue([
            task('TASK-0001', 50, { blockedBy: ['TASK-0002'] }),
            task('TASK-0002', 1, { pin: { rank: 1, reason: 'Срочно' } }),
            task('TASK-0003', 60),
        ]);
        expect(queue.entries.map((e) => e.id)).toEqual(['TASK-0002', 'TASK-0003', 'TASK-0001']);
        expect(queue.warnings).toEqual([]);
    });

    it('повтор ID — берётся первая задача; повтор блокера — одно ребро', () => {
        const queue = buildQueue([
            task('TASK-0001', 10, { blockedBy: ['TASK-0002', 'TASK-0002'], estimate: 3 }),
            task('TASK-0002', 20),
            task('TASK-0001', 99),
        ]);
        expect(queue.entries.map((e) => [e.id, e.score, e.estimate])).toEqual([
            ['TASK-0002', 20, null],
            ['TASK-0001', 10, 3],
        ]);
        expect(queue.entries[1]?.blockedBy).toEqual(['TASK-0002']);
    });

    it('пустая очередь', () => {
        expect(buildQueue([])).toEqual({ entries: [], warnings: [] });
    });

    it('500 задач с зависимостями пересчитываются быстрее 50 мс', () => {
        let seed = 42;
        const random = () => (seed = (seed * 48271) % 2147483647) / 2147483647;
        const name = (i: number) => `TASK-${String(i).padStart(4, '0')}`;
        const tasks = Array.from({ length: 500 }, (_, i) =>
            task(name(i), random() < 0.1 ? null : Math.round(random() * 1000), {
                pin: i % 97 === 0 ? { rank: i + 1, reason: 'Закреплена' } : null,
                blockedBy: Array.from({ length: Math.floor(random() * 3) }, () =>
                    name(Math.floor(random() * 500)),
                ),
                estimate: 1 + Math.floor(random() * 8),
            }),
        );
        buildQueue(tasks); // прогрев JIT
        const times: number[] = [];
        for (let run = 0; run < 5; run += 1) {
            const started = performance.now();
            buildQueue(tasks);
            times.push(performance.now() - started);
        }
        expect(Math.min(...times)).toBeLessThan(50);
    });
});
