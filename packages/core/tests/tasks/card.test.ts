import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import {
    activityTime,
    allowedStatuses,
    buildActivity,
    createComment,
    dayMonth,
    daysLeft,
    DEFAULT_STATUSES,
    parseComment,
    parseMarkdown,
    setTaskDetails,
    setTaskProps,
    setTaskStatus,
    statusSteps,
    taskCard,
    taskChangePhrases,
    taskChanges,
    toggleCriterion,
    workspaceTransitions,
} from '../../src';

const DEMO = join(__dirname, '../../../../fixtures/workspace-demo');
const TASK = readFileSync(join(DEMO, 'tasks/TASK-0142.md'), 'utf8');
const NOW = Date.parse('2026-10-29T12:00:00Z');

describe('карточка задачи', () => {
    it('поля, описание, критерии и документы — как на макете', () => {
        const card = taskCard(TASK);
        expect(card).toMatchObject({
            id: 'TASK-0142',
            title: 'Выплаты исполнителям через СБП',
            type: 'feature',
            status: 'in-progress',
            assignee: 'ivan-petrov',
            epic: 'EPIC-007',
            sprint: '2026-S22',
            estimate: 5,
            due: '2026-11-12',
            blockedBy: ['TASK-0139'],
        });
        expect(card.description).toMatch(/^После подписания акта.*\[\[sbp-spec\]\]\.$/);
        expect(card.criteria.map((c) => c.done)).toEqual([true, true, false, false]);
        expect(card.criteria[2]?.text).toBe('Исполнитель получает уведомление и чек');
        expect(card.links).toEqual(['sbp-spec', 'commission', 'ADR-007-payout-provider']);
    });

    it('без frontmatter и разделов — значения по умолчанию', () => {
        const card = taskCard('Просто текст [[TASK-0001]] [[draft:01J]]\n- [x] не критерий\n');
        expect(card).toMatchObject({
            id: null,
            title: '',
            type: 'feature',
            status: 'backlog',
            estimate: null,
            blockedBy: [],
            tags: [],
            criteria: [],
            links: [],
        });
    });

    it('статус: меняются ровно две строки', () => {
        const next = setTaskStatus(TASK, 'in-review', NOW);
        const before = TASK.split('\n');
        const after = next.split('\n');
        expect(after).toHaveLength(before.length);
        const changed = before.flatMap((line, i) => (line === after[i] ? [] : [after[i]]));
        expect(changed).toEqual(['status: in-review', 'updated: 2026-10-29T12:00:00Z']);
        expect(setTaskStatus(TASK, 'in-progress', NOW)).toBe(TASK);
        expect(setTaskStatus('---\na: [\n---\n', 'done')).toBe('---\na: [\n---\n');
    });

    it('правка деталей: название и описание меняются, разделы остаются', () => {
        const next = setTaskDetails(
            TASK,
            { title: 'Выплаты через SBP (v2)', description: 'Новое описание задачи.' },
            NOW,
        );
        const card = taskCard(next);
        expect(card.title).toBe('Выплаты через SBP (v2)');
        expect(card.description).toBe('Новое описание задачи.');
        expect(card.criteria.map((c) => c.text)).toEqual(
            taskCard(TASK).criteria.map((c) => c.text),
        );
        expect(card.links).toEqual(taskCard(TASK).links);
        expect(next).toContain('updated: 2026-10-29T12:00:00Z');
        expect(next).toContain('## Критерии приёмки');
    });

    it('правка деталей: пустое описание убирает текст, разделы и ссылки целы', () => {
        const next = setTaskDetails(TASK, { description: '' }, NOW);
        const card = taskCard(next);
        expect(card.description).toBe('');
        expect(card.criteria).toHaveLength(4);
        expect(card.links).toContain('sbp-spec');
        expect(setTaskDetails('---\na: [\n---\n', { title: 'x' })).toBe('---\na: [\n---\n');
    });

    it('свойства: назначение, спринт и подзадача ставятся', () => {
        const next = setTaskProps(
            TASK,
            { assignee: 'maria-smirnova', sprint: '2026-S23', parent: 'TASK-0139' },
            NOW,
        );
        const card = taskCard(next);
        expect(card.assignee).toBe('maria-smirnova');
        expect(card.sprint).toBe('2026-S23');
        expect(card.parent).toBe('TASK-0139');
        expect(next).toContain('updated: 2026-10-29T12:00:00Z');
        expect(next).toContain('## Критерии приёмки');
    });

    it('свойства: null убирает поле, теги и блокеры заменяются целиком', () => {
        const next = setTaskProps(
            TASK,
            { epic: null, estimate: 3, tags: ['выплаты', 'срочно'], blockedBy: [] },
            NOW,
        );
        const card = taskCard(next);
        expect(card.epic).toBeNull();
        expect(card.estimate).toBe(3);
        expect(card.tags).toEqual(['выплаты', 'срочно']);
        expect(card.blockedBy).toEqual([]);
        expect(next).not.toContain('epic:');
        expect(setTaskProps('---\na: [\n---\n', { assignee: null })).toBe('---\na: [\n---\n');
    });

    it('критерий: переключается одна строка тела и updated', () => {
        const next = toggleCriterion(TASK, 2, NOW);
        expect(taskCard(next).criteria.map((c) => c.done)).toEqual([true, true, true, false]);
        const diff = TASK.split('\n').filter((line, i) => line !== next.split('\n')[i]);
        expect(diff).toHaveLength(2);
        expect(taskCard(toggleCriterion(TASK, 0, NOW)).criteria[0]?.done).toBe(false);
        expect(toggleCriterion(TASK, 9, NOW)).toBe(TASK);
        expect(toggleCriterion('---\na: [\n---\n', 0)).toBe('---\na: [\n---\n');
    });

    it('переходы и степпер', () => {
        const transitions = workspaceTransitions(readFileSync(join(DEMO, 'workspace.yml'), 'utf8'));
        expect(transitions).toEqual({ done: ['in-progress'] });
        expect([...allowedStatuses('done', DEFAULT_STATUSES, transitions)]).toEqual([
            'in-progress',
        ]);
        expect(allowedStatuses('todo', DEFAULT_STATUSES, transitions).size).toBe(4);
        const steps = statusSteps('in-progress', DEFAULT_STATUSES, transitions);
        expect(steps.map((s) => s.state)).toEqual(['done', 'done', 'current', 'next', 'next']);
        expect(steps.map((s) => s.allowed)).toEqual([true, true, false, true, true]);
        expect(workspaceTransitions(null)).toEqual({});
        expect(workspaceTransitions('transitions: [a]')).toEqual({});
        expect(workspaceTransitions('transitions: { a: b, c: [d] }')).toEqual({ c: ['d'] });
    });

    it('даты: дни спринта, срок, время в ленте', () => {
        expect(daysLeft('2026-11-12', Date.parse('2026-10-29T00:00:00Z'))).toBe(14);
        expect(daysLeft('2026-10-01', NOW)).toBe(0);
        expect(dayMonth('2026-11-12')).toBe('12 ноября');
        expect(dayMonth('завтра')).toBe('завтра');
        const now = Date.parse('2026-10-29T12:00:00Z');
        expect(activityTime(Date.parse('2026-10-29T07:12:00Z'), now, 'Europe/Moscow')).toBe(
            'сегодня, 10:12',
        );
        expect(activityTime(Date.parse('2026-10-28T13:40:00Z'), now, 'Europe/Moscow')).toBe(
            'вчера, 16:40',
        );
        expect(activityTime(Date.parse('2026-10-20T09:14:00Z'), now, 'Europe/Moscow')).toBe(
            '20 октября, 12:14',
        );
    });
});

describe('лента активности', () => {
    const v1 = TASK.replace('status: in-progress', 'status: todo').replace(
        'assignee: ivan-petrov\n',
        '',
    );
    it('изменения полей — читаемыми фразами', () => {
        expect(taskChangePhrases(v1, TASK, DEFAULT_STATUSES)).toEqual([
            'сменил статус: К работе → В работе',
            'назначил исполнителя: ivan-petrov',
        ]);
        expect(taskChangePhrases(TASK, v1, DEFAULT_STATUSES)).toEqual([
            'сменил статус: В работе → К работе',
            'снял исполнителя',
        ]);
        const other = TASK.replace('estimate: 5\n', '')
            .replace('due: 2026-11-12', 'due: 2026-11-20')
            .replace('type: feature', 'type: bug')
            .replace('tags: [выплаты, сбп]', 'tags: [сбп]')
            .replace('pin:', 'pin:');
        expect(taskChangePhrases(TASK, other, DEFAULT_STATUSES)).toEqual([
            'изменил тип: фича → баг',
            'убрал оценку',
            'изменил срок: 2026-11-12 → 2026-11-20',
            'изменил теги: выплаты, сбп → сбп',
        ]);
        expect(
            taskChangePhrases(
                other,
                TASK.replace('score:', 'pin: { rank: 1 }\nscore:'),
                DEFAULT_STATUSES,
            ),
        ).toContain('указал оценку: 5');
        expect(taskChangePhrases(TASK, toggleCriterion(TASK, 2, NOW), DEFAULT_STATUSES)).toEqual([
            'отметил критерии приёмки: +1',
        ]);
        expect(
            taskChangePhrases(TASK, TASK.replace('После', 'Сразу после'), DEFAULT_STATUSES),
        ).toEqual(['изменил описание']);
        expect(taskChangePhrases(TASK, TASK, DEFAULT_STATUSES)).toEqual(['изменил задачу']);
        expect(taskChangePhrases(null, TASK, DEFAULT_STATUSES)).toEqual(['создал задачу']);
        expect(taskChangePhrases(TASK, null, DEFAULT_STATUSES)).toEqual(['удалил задачу']);
        expect(taskChangePhrases('---\na: [\n---\n', TASK, DEFAULT_STATUSES)).toEqual([
            'изменил задачу',
        ]);
        const scored = TASK.replace('reach: 400', 'reach: 500');
        expect(taskChangePhrases(TASK, scored, DEFAULT_STATUSES)).toEqual([
            'изменил оценку приоритета: … → …',
        ]);
    });

    it('история файла → изменения, старые — «создал задачу»', () => {
        const changes = taskChanges(
            [
                { commit: 'b', time: 2000, author: 'ivan-petrov', agent: null, text: TASK },
                { commit: 'a', time: 1000, author: 'maria-smirnova', agent: null, text: v1 },
            ],
            DEFAULT_STATUSES,
        );
        expect(changes.map((c) => c.phrases[0])).toEqual([
            'сменил статус: К работе → В работе',
            'создал задачу',
        ]);
    });

    it('комментарии и изменения — по времени, старые сверху', () => {
        const comment = parseComment(
            'comments/TASK-0142/20261029T080500Z-ivan-petrov.md',
            readFileSync(join(DEMO, 'comments/TASK-0142/20261029T080500Z-ivan-petrov.md'), 'utf8'),
        );
        expect(comment).toMatchObject({
            author: 'ivan-petrov',
            created: '2026-10-29T08:05:00Z',
            edited: null,
            replyTo: '20261028T134000Z-maria-smirnova',
            body: '@maria-smirnova согласен, беру интервалы оттуда.',
        });
        const change = {
            commit: 'a',
            time: Date.parse('2026-10-29T07:00:00Z'),
            author: 'x',
            agent: null,
            phrases: ['создал задачу'],
        };
        const broken = parseComment('c.md', 'без frontmatter');
        expect(broken).toMatchObject({ author: '', created: '', body: 'без frontmatter' });
        expect(buildActivity([comment, broken], [change]).map((i) => i.kind)).toEqual([
            'comment',
            'change',
            'comment',
        ]);
    });

    it('новый комментарий — отдельный файл с временем и автором в имени', () => {
        const at = Date.parse('2026-10-29T10:12:34.567Z');
        const human = createComment(
            { target: 'TASK-0142', author: 'maria-smirnova', body: '  Готово к ревью  ' },
            at,
        );
        expect(human.path).toBe('comments/TASK-0142/20261029T101234Z-maria-smirnova.md');
        expect(human.text).toBe(
            '---\nauthor: maria-smirnova\ncreated: 2026-10-29T10:12:34Z\n---\nГотово к ревью\n',
        );
        const agent = createComment(
            { target: 'TASK-0142', author: 'agent:statuses', body: 'Перевёл' },
            at,
        );
        expect(agent.path).toBe('comments/TASK-0142/20261029T101234Z-agent-statuses.md');
        expect(parseMarkdown(agent.text).success).toBe(true);
    });
});
