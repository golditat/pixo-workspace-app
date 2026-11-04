import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import {
    activeSprint,
    buildBoard,
    DEFAULT_STATUSES,
    isTaskPath,
    transitionHint,
    workspacePrioritization,
    workspaceStatuses,
} from '../../src';

const DEMO = join(__dirname, '../../../../fixtures/workspace-demo');

function readDir(dir: string): Map<string, string> {
    const files = new Map<string, string>();
    for (const entry of readdirSync(join(DEMO, dir), { recursive: true, withFileTypes: true })) {
        if (!entry.isFile()) continue;
        const full = join(entry.parentPath, entry.name);
        files.set(full.slice(DEMO.length + 1).replaceAll('\\', '/'), readFileSync(full, 'utf8'));
    }
    return files;
}

const workspace = readFileSync(join(DEMO, 'workspace.yml'), 'utf8');
const options = {
    statuses: workspaceStatuses(workspace),
    prioritization: workspacePrioritization(workspace),
    sprints: readDir('sprints'),
};

describe('доска', () => {
    it('workspace-demo — колонки, порядок, плашки и баллы как на макете', () => {
        const board = buildBoard(readDir('tasks'), options);
        expect(
            board.columns.map((c) => [c.status.label, c.cards.map((card) => card.label)]),
        ).toEqual([
            ['К работе', ['TASK-0151', 'TASK-0147', 'TASK-0155']],
            ['В работе', ['TASK-0158', 'TASK-0142', 'TASK-0161']],
            ['На ревью', ['TASK-0139', 'TASK-0144']],
            ['Готово', ['TASK-0131', 'TASK-0133', 'TASK-0136']],
        ]);
        const card = (label: string) =>
            board.columns.flatMap((c) => c.cards).find((c) => c.label === label);
        expect(card('TASK-0142')).toMatchObject({
            badge: { kind: 'blocked', text: 'Ждёт TASK-0139' },
            links: 3,
            assignee: 'ivan-petrov',
        });
        expect(Math.round(card('TASK-0142')?.score ?? 0)).toBe(128);
        expect(card('TASK-0158')?.badge).toEqual({
            kind: 'pinned',
            text: 'Закреплена: Срок аудита 15 ноября',
        });
        expect(card('TASK-0158')?.score).toBeNull();
        expect(card('TASK-0155')?.assignee).toBeNull();
        expect(card('TASK-0131')?.done).toBe(true);
        expect(board.sprint).toEqual({
            id: '2026-S22',
            end: '2026-11-12',
            planned: 19,
            capacity: 20,
        });
    });

    it('без активного спринта — все задачи вне бэклога; неизвестный статус — своя колонка', () => {
        const tasks = new Map([
            ['tasks/TASK-1.md', '---\nid: TASK-1\ntitle: A\nstatus: done\nsprint: S1\n---\n'],
            [
                'tasks/TASK-2.md',
                '---\nid: TASK-2\ntitle: B\nstatus: archived\nblocked_by: [TASK-1, TASK-9]\n---\n',
            ],
            [
                'tasks/TASK-3.md',
                '---\nid: TASK-3\nstatus: todo\npin: { rank: 2, reason: x }\nblocked_by: [TASK-1]\n---\n',
            ],
            ['tasks/TASK-4.md', '---\nid: TASK-4\nstatus: todo\npin: { reason: y }\n---\n'],
            ['tasks/TASK-5.md', '---\nid: TASK-5\nstatus: todo\npin: { rank: 1 }\n---\n'],
            ['tasks/_drafts/01J.md', '---\nid: null\ntitle: Черновик\nstatus: todo\n---\n'],
            ['tasks/TASK-6.md', '---\nid: TASK-6\nstatus: backlog\n---\n'],
            ['tasks/TASK-7.md', '---\na: [\n---\n'],
            ['tasks/index.md', '---\ntitle: Задачи\n---\n'],
            ['docs/a.md', '---\nstatus: todo\n---\n'],
        ]);
        const board = buildBoard(tasks, {
            statuses: DEFAULT_STATUSES,
            prioritization: { framework: 'rice' },
        });
        expect(board.sprint).toBeNull();
        expect(board.columns.map((c) => [c.status.id, c.cards.map((card) => card.path)])).toEqual([
            [
                'todo',
                ['tasks/TASK-5.md', 'tasks/TASK-3.md', 'tasks/TASK-4.md', 'tasks/_drafts/01J.md'],
            ],
            ['in-progress', []],
            ['in-review', []],
            ['done', ['tasks/TASK-1.md']],
            ['archived', ['tasks/TASK-2.md']],
        ]);
        const todo = board.columns[0]?.cards ?? [];
        expect(todo.map((c) => c.badge?.kind ?? null)).toEqual([null, 'pinned', 'pinned', null]);
        expect(board.columns[4]?.cards[0]?.badge).toMatchObject({ text: 'Ждёт TASK-9' });
        expect(todo[3]?.label).toBe('Новая');
    });

    it('служебное: путь задачи, активный спринт, подсказка перехода', () => {
        expect(isTaskPath('tasks/TASK-1.md')).toBe(true);
        expect(isTaskPath('tasks/_drafts/01J.md')).toBe(true);
        expect(isTaskPath('tasks/index.md')).toBe(false);
        expect(isTaskPath('tasks/a/b.md')).toBe(false);
        expect(activeSprint(new Map([['sprints/S1.md', '---\nstatus: active\n---\n']]))).toEqual({
            id: 'S1',
            end: null,
            capacity: null,
        });
        expect(activeSprint(new Map([['sprints/S1.md', 'x']]))).toBeNull();
        const [, todo, progress] = DEFAULT_STATUSES;
        expect(transitionHint(DEFAULT_STATUSES[4]!, [progress!])).toBe(
            'Из «Готово» можно только в «В работе»',
        );
        expect(transitionHint(todo!, [])).toBe('Из «К работе» переходов нет');
    });
});

describe('скорость', () => {
    it('критерий: доска на 1 000 задач строится быстрее 300 мс', () => {
        const statuses = ['todo', 'in-progress', 'in-review', 'done', 'backlog'];
        const tasks = new Map<string, string>();
        for (let i = 1; i <= 1000; i += 1) {
            const id = `TASK-${String(i).padStart(4, '0')}`;
            tasks.set(
                `tasks/${id}.md`,
                `---\nid: ${id}\ntitle: Задача номер ${i}\ntype: feature\nstatus: ${statuses[i % 5]}\nassignee: ivan-petrov\nsprint: 2026-S22\nestimate: ${i % 8}\nblocked_by: [TASK-${String(i + 1).padStart(4, '0')}]\ntags: [выплаты, сбп]\nscore:\n  reach: ${i}\n  impact: 2\n  confidence: { value: 0.8, source: ai }\n  effort: 3\ncreated: 2026-10-20T09:14:00Z\nupdated: 2026-10-29T10:12:00Z\ncreated_by: maria-smirnova\n---\nОписание задачи со ссылкой на [[sbp-spec]] и [[commission]].\n\n## Критерии приёмки\n\n- [ ] Первый\n- [x] Второй\n`,
            );
        }
        buildBoard(tasks, options);
        const started = performance.now();
        const board = buildBoard(tasks, options);
        const elapsed = performance.now() - started;
        expect(board.columns.reduce((n, c) => n + c.cards.length, 0)).toBe(800);
        expect(elapsed).toBeLessThan(300);
    });
});

describe('фильтры доски', () => {
    it('эпик, типы, без исполнителя, мои', async () => {
        const { boardEpics, filterBoard } = await import('../../src');
        const board = buildBoard(readDir('tasks'), options);
        const labels = (b: typeof board) =>
            b.columns.flatMap((c) => c.cards.map((card) => card.label));
        expect(boardEpics(board)).toEqual(['EPIC-007', 'EPIC-008']);
        expect(labels(filterBoard(board, { epic: 'EPIC-007' }))).toEqual([
            'TASK-0147',
            'TASK-0142',
            'TASK-0161',
            'TASK-0139',
        ]);
        expect(labels(filterBoard(board, { types: ['bug'] }))).toEqual(['TASK-0161']);
        expect(labels(filterBoard(board, { unassigned: true }))).toEqual(['TASK-0155']);
        expect(labels(filterBoard(board, { assignee: 'margarita-p' }))).toEqual([
            'TASK-0144',
            'TASK-0131',
            'TASK-0136',
        ]);
        expect(labels(filterBoard(board, {}))).toHaveLength(11);
    });
});
