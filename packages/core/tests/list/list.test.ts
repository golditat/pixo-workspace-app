import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import {
    COLUMN_LABELS,
    DEFAULT_COLUMNS,
    describeBulk,
    filterRows,
    groupRows,
    matchTask,
    parseTaskFilter,
    parseView,
    planBulk,
    serializeView,
    setTaskFields,
    sortRows,
    type TaskRow,
    taskRows,
    viewPath,
    workspacePrioritization,
    workspaceStatuses,
    workspaceTransitions,
} from '../../src';

const DEMO = join(__dirname, '../../../../fixtures/workspace-demo');
const workspace = readFileSync(join(DEMO, 'workspace.yml'), 'utf8');
const statuses = workspaceStatuses(workspace);
const transitions = workspaceTransitions(workspace);

function readTasks(): Map<string, string> {
    const files = new Map<string, string>();
    for (const entry of readdirSync(join(DEMO, 'tasks'), {
        recursive: true,
        withFileTypes: true,
    })) {
        if (!entry.isFile()) continue;
        const full = join(entry.parentPath, entry.name);
        files.set(full.slice(DEMO.length + 1).replaceAll('\\', '/'), readFileSync(full, 'utf8'));
    }
    return files;
}

const texts = readTasks();
const rows = taskRows(texts, { statuses, prioritization: workspacePrioritization(workspace) });
const ctx = { me: 'margarita-p', statuses };
const labels = (list: readonly TaskRow[]) => list.map((r) => r.label);
const find = (text: string) => labels(filterRows(rows, text, ctx).rows).sort();

describe('строки списка', () => {
    it('все задачи демо, включая бэклог и черновик', () => {
        expect(rows).toHaveLength(16);
        const task = rows.find((r) => r.label === 'TASK-0142');
        expect(task).toMatchObject({
            title: 'Выплаты исполнителям через СБП',
            status: 'in-progress',
            assignee: 'ivan-petrov',
            tags: ['выплаты', 'сбп'],
            blockedBy: ['TASK-0139'],
            done: false,
        });
        expect(Math.round(task?.score ?? 0)).toBe(128);
        expect(rows.filter((r) => r.id === null).map((r) => r.label)).toEqual(['Новая']);
        expect(COLUMN_LABELS.estimate).toBe('Оценка');
        expect(DEFAULT_COLUMNS[0]).toBe('id');
    });
});

describe('язык фильтров', () => {
    it('пример из ТЗ: status:in-progress assignee:@me tag:сбп', () => {
        expect(find('status:in-progress assignee:ivan-petrov tag:сбп')).toEqual(['TASK-0142']);
        expect(find('assignee:@me')).toEqual(['TASK-0131', 'TASK-0136', 'TASK-0144']);
        expect(find('status:in-progress assignee:@me tag:сбп')).toEqual([]);
    });

    it('несколько значений, отрицание, подпись статуса, типы по-русски', () => {
        expect(find('status:todo,in-review')).toEqual([
            'TASK-0139',
            'TASK-0144',
            'TASK-0147',
            'TASK-0151',
            'TASK-0155',
        ]);
        expect(find('status:"На ревью"')).toEqual(['TASK-0139', 'TASK-0144']);
        expect(find('type:баг -status:backlog')).toEqual(['TASK-0161']);
        expect(find('-type:feature,chore')).toEqual(['TASK-0161', 'TASK-0162']);
        expect(find('assignee:none is:open -status:backlog')).toEqual(['TASK-0155']);
    });

    it('числа и даты, is:, has:/no:, слова', () => {
        expect(find('estimate:>=4')).toEqual(['TASK-0142', 'TASK-0147', 'TASK-0151']);
        expect(find('estimate:2..3 has:assignee')).toEqual(['TASK-0139', 'TASK-0158']);
        expect(find('score:>100')).toEqual(['TASK-0139', 'TASK-0142']);
        expect(find('score:<48')).toEqual(['TASK-0160', 'TASK-0163']);
        expect(find('estimate:5')).toEqual(['TASK-0142']);
        expect(find('due:<2026-11-13')).toEqual(['TASK-0142']);
        expect(find('due:<2026-11-12')).toEqual([]);
        expect(find('updated:>=2026-10-29 updated:<=2026-10-29')).toContain('TASK-0142');
        expect(find('is:blocked')).toEqual(['TASK-0142']);
        expect(find('is:draft')).toEqual(['Новая']);
        expect(find('id:draft')).toEqual(['Новая']);
        expect(find('is:done')).toHaveLength(4);
        expect(find('no:estimate is:open').length).toBeGreaterThan(0);
        expect(find('no:tag')).not.toContain('TASK-0142');
        expect(find('tag:none')).toEqual(find('no:tags'));
        expect(find('сбп выплат')).toContain('TASK-0142');
        expect(find('task-0142')).toEqual(['TASK-0142']);
        expect(find('epic:EPIC-007 sprint:2026-S22')).toContain('TASK-0139');
        expect(find('id:TASK-0142')).toEqual(['TASK-0142']);
        expect(find('"через СБП"')).toEqual(['TASK-0142']);
    });

    it('ошибки — по токену, остальное фильтрует', () => {
        const { errors, terms } = parseTaskFilter(
            'foo:1 status: estimate:много due:завтра is:closed has:x score:1..x ок',
        );
        expect(errors.map((e) => e.message)).toEqual([
            'Неизвестное поле «foo»',
            'Нет значения после «status:»',
            'estimate: Ожидается число',
            'due: Ожидается дата ГГГГ-ММ-ДД',
            'is: нет варианта «closed» — можно open, done, draft, blocked',
            'has: нет варианта «x» — можно assignee, epic, sprint, tag, estimate, due, score',
            'score: Ожидается число',
        ]);
        expect(terms).toEqual([{ kind: 'text', value: 'ок', negate: false }]);
        const row = rows[0] as TaskRow;
        expect(matchTask(row, parseTaskFilter(''), ctx)).toBe(true);
        // Одинокий «-» — просто текст (в номере есть дефис).
        expect(matchTask(row, parseTaskFilter('-'), ctx)).toBe(true);
    });
});

describe('сортировка и группировка', () => {
    it('по баллу: пустые в конце в обе стороны; по статусу — как в workspace.yml', () => {
        const desc = sortRows(rows, { field: 'score', order: 'desc' }, statuses);
        expect(labels(desc).slice(0, 3)).toEqual(['TASK-0139', 'TASK-0142', 'TASK-0151']);
        const asc = sortRows(rows, { field: 'score', order: 'asc' }, statuses);
        expect(labels(asc)[0]).toBe('TASK-0163');
        expect(asc.at(-1)?.score).toBeNull();
        const byStatus = sortRows(rows, { field: 'status', order: 'asc' }, statuses);
        expect(byStatus[0]?.status).toBe('backlog');
        expect(byStatus.at(-1)?.status).toBe('done');
        expect(labels(sortRows(rows, { field: 'id', order: 'asc' }, statuses))[0]).toBe(
            'TASK-0131',
        );
        expect(sortRows(rows, { field: 'tags', order: 'asc' }, statuses).at(-1)?.tags).toEqual([]);
        expect(sortRows(rows, { field: 'title', order: 'asc' }, statuses)[0]?.title).toMatch(
            /^[A-ZА-Я]/i,
        );
    });

    it('по статусу, по тегам (задача в нескольких группах), пустая группа последней', () => {
        const byStatus = groupRows(rows, 'status', statuses);
        expect(byStatus.map((g) => [g.label, g.rows.length])).toEqual([
            ['Бэклог', 4],
            ['К работе', 3],
            ['В работе', 3],
            ['На ревью', 2],
            ['Готово', 4],
        ]);
        const byTag = groupRows(rows, 'tags', statuses, (_f, v) => `#${v}`);
        expect(byTag.at(-1)?.label).toBe('Без тегов');
        expect(byTag.find((g) => g.key === 'сбп')?.label).toBe('#сбп');
        expect(byTag.filter((g) => g.rows.some((r) => r.label === 'TASK-0142')).length).toBe(2);
        expect(groupRows(rows, 'assignee', statuses).at(-1)?.label).toBe('Без исполнителя');
        expect(groupRows(rows, 'id', statuses).at(-1)?.label).toBe('Не указано');
        expect(groupRows([], 'type', statuses)).toEqual([]);
    });
});

describe('массовые изменения', () => {
    const now = Date.parse('2026-11-04T12:00:00Z');
    const paths = [
        'tasks/TASK-0147.md',
        'tasks/TASK-0151.md',
        'tasks/TASK-0131.md',
        'tasks/нет.md',
    ];

    it('статус: разрешённые меняются ровно в status/updated, запрещённые — пропуск с причиной', () => {
        const plan = planBulk(
            texts,
            paths,
            { kind: 'set', field: 'status', value: 'in-review' },
            { statuses, transitions, now },
        );
        expect([...plan.texts.keys()]).toEqual(['tasks/TASK-0147.md', 'tasks/TASK-0151.md']);
        expect(plan.skipped).toEqual([
            {
                path: 'tasks/TASK-0131.md',
                label: 'TASK-0131',
                reason: 'переход запрещён правилами',
            },
            { path: 'tasks/нет.md', label: 'tasks/нет.md', reason: 'файл не читается' },
        ]);
        const before = (texts.get('tasks/TASK-0147.md') ?? '').split('\n');
        const after = (plan.texts.get('tasks/TASK-0147.md') ?? '').split('\n');
        expect(before.filter((line, i) => line !== after[i])).toEqual([
            'status: todo',
            expect.stringMatching(/^updated: /),
        ]);
        expect(describeBulk({ kind: 'set', field: 'status', value: 'in-review' }, 2)).toBe(
            'tasks: set status in-review (2)',
        );
    });

    it('исполнитель, снятие поля, теги; без изменений — без записи', () => {
        const assign = planBulk(
            texts,
            paths.slice(0, 2),
            { kind: 'set', field: 'assignee', value: 'ivan-petrov' },
            { statuses, now },
        );
        expect(assign.texts.get('tasks/TASK-0151.md')).toContain('assignee: ivan-petrov');
        const unset = planBulk(
            texts,
            ['tasks/TASK-0147.md'],
            { kind: 'set', field: 'sprint', value: null },
            { statuses, now },
        );
        expect(unset.texts.get('tasks/TASK-0147.md')).not.toContain('sprint:');
        const tag = planBulk(
            texts,
            ['tasks/TASK-0142.md', 'tasks/TASK-0147.md'],
            { kind: 'add-tag', tag: 'сбп' },
            { statuses, now },
        );
        expect([...tag.texts.keys()]).toEqual(['tasks/TASK-0147.md']);
        expect(tag.texts.get('tasks/TASK-0147.md')).toMatch(/tags: \[.*сбп\]/);
        const untag = planBulk(
            texts,
            ['tasks/TASK-0142.md'],
            { kind: 'remove-tag', tag: 'сбп' },
            { statuses, now },
        );
        expect(untag.texts.get('tasks/TASK-0142.md')).toContain('tags: [выплаты]');
        const last = setTaskFields('---\ntags: [a]\n---\n', { tags: undefined }, now);
        expect(last).toBe('---\nupdated: 2026-11-04T12:00:00Z\n---\n');
        expect(setTaskFields('---\na: [\n---\n', { b: 1 })).toBe('---\na: [\n---\n');
        expect(describeBulk({ kind: 'set', field: 'sprint', value: null }, 1)).toBe(
            'tasks: unset sprint (1)',
        );
        expect(describeBulk({ kind: 'add-tag', tag: 'x' }, 3)).toBe('tasks: tag x (3)');
        expect(describeBulk({ kind: 'remove-tag', tag: 'x' }, 3)).toBe('tasks: untag x (3)');
    });
});

describe('общие виды', () => {
    it('демо-вид читается и фильтрует', () => {
        const path = 'views/sprint-v-rabote.yml';
        const view = parseView(path, readFileSync(join(DEMO, path), 'utf8'));
        expect(view).toMatchObject({
            name: 'Спринт — в работе',
            group: 'assignee',
            shared: true,
            id: path,
        });
        expect(find(view?.filter ?? '')).toEqual([
            'TASK-0139',
            'TASK-0142',
            'TASK-0144',
            'TASK-0158',
            'TASK-0161',
        ]);
        expect(parseView('views/x.yml', 'version: 1\nname: ""\n')).toBeNull();
        expect(parseView('views/x.yml', 'a: [')).toBeNull();
    });

    it('запись: новый — канонически, существующий — точечно; путь без совпадений', () => {
        const text = serializeView({
            version: 1,
            name: ' Мои ',
            filter: 'assignee:@me',
            sort: { field: 'due', order: 'asc' },
        });
        expect(text).toBe(
            'version: 1\nname: Мои\nfilter: assignee:@me\nsort: { field: due, order: asc }\n',
        );
        const edited = serializeView(
            { version: 1, name: 'Мои', filter: ' ', columns: ['id', 'title'], group: 'status' },
            '# комментарий\n' + text,
        );
        expect(edited).toContain('# комментарий');
        expect(parseView('views/m.yml', edited)).toMatchObject({
            columns: ['id', 'title'],
            group: 'status',
        });
        expect(edited).not.toContain('filter');
        expect(serializeView({ version: 1, name: 'x' }, 'a: [')).toBe('version: 1\nname: x\n');
        // Новый файл читается обратно тем же видом.
        expect(parseView('views/m.yml', text)).toMatchObject({
            filter: 'assignee:@me',
            sort: { field: 'due', order: 'asc' },
        });
        expect(viewPath('Мои задачи', new Set())).toBe('views/moi-zadachi.yml');
        expect(viewPath('Мои задачи', new Set(['views/moi-zadachi.yml']))).toBe(
            'views/moi-zadachi-2.yml',
        );
        expect(viewPath('!!!', new Set())).toBe('views/document.yml');
    });
});
