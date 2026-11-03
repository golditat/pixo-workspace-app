import { describe, expect, it } from 'vitest';

import { commitMessage, describeChange } from '../../src';
import { TASK } from './fake-git';

function change(path: string, before: string | null, after: string | null) {
    return describeChange({ path, before, after });
}

describe('сообщения коммитов', () => {
    it('смена статуса задачи — как в ТЗ', () => {
        const after = TASK.replace('status: todo', 'status: in-progress').replace(
            'updated: 2026-10-29T10:12:00Z',
            'updated: 2026-11-04T08:00:00Z',
        );
        expect(change('tasks/TASK-0142.md', TASK, after)).toBe(
            'task(TASK-0142): status todo → in-progress',
        );
    });

    it('несколько полей, добавленное и удалённое поле, списки и тело', () => {
        const after = TASK.replace('status: todo', 'status: done')
            .replace('assignee: ivan-petrov\n', '')
            .replace('tags: [выплаты]', 'tags: [выплаты, сбп]')
            .replace('type: feature\n', 'type: feature\nepic: EPIC-007\n')
            .replace('Описание.', 'Новое описание.');
        expect(change('tasks/TASK-0142.md', TASK, after)).toBe(
            'task(TASK-0142): status todo → done, assignee ivan-petrov → —, epic — → EPIC-007, tags, body',
        );
    });

    it('слишком длинное описание — только имена полей', () => {
        const long = 'очень длинный заголовок задачи '.repeat(4).trim();
        const after = TASK.replace('title: Выплаты исполнителям через СБП', `title: ${long}`);
        expect(change('tasks/TASK-0142.md', TASK, after)).toBe('task(TASK-0142): title');
    });

    it('задача без изменений полей и с битым frontmatter', () => {
        const touched = TASK.replace(
            'updated: 2026-10-29T10:12:00Z',
            'updated: 2026-11-04T08:00:00Z',
        );
        expect(change('tasks/TASK-0142.md', TASK, touched)).toBe('task(TASK-0142): edit');
        expect(change('tasks/TASK-0142.md', TASK, '---\na: [\n---\n')).toBe(
            'task(TASK-0142): edit',
        );
    });

    it.each([
        ['tasks/TASK-0143.md', null, TASK, 'task(TASK-0143): create'],
        ['tasks/TASK-0143.md', TASK, null, 'task(TASK-0143): delete'],
        ['tasks/_drafts/01JBV4Q8R6KX2M9T3W5Y7Z0A1C.md', null, TASK, 'task(draft): create'],
        [
            'tasks/_drafts/01JBV4Q8R6KX2M9T3W5Y7Z0A1C.md',
            TASK,
            TASK.replace('todo', 'backlog'),
            'task(draft): status todo → backlog',
        ],
        ['comments/TASK-0142/20261028T134000Z-maria-smirnova.md', null, 'x', 'comment(TASK-0142)'],
        [
            'comments/TASK-0142/20261028T134000Z-maria-smirnova.md',
            'x',
            'y',
            'comment(TASK-0142): edit',
        ],
        [
            'comments/docs/payouts/sbp-spec/20261030T120000Z-alexey-k.md',
            'x',
            null,
            'comment(docs/payouts/sbp-spec): delete',
        ],
        ['docs/payouts/sbp-spec.md', 'a', 'b', 'docs: edit payouts/sbp-spec'],
        ['docs/payouts/new.md', null, 'b', 'docs: create payouts/new'],
        [
            'docs/payouts/payout-calculator.artifact.html',
            'a',
            'b',
            'artifact(payout-calculator): edit',
        ],
        ['sprints/2026-S23.md', null, 'a', 'sprint(2026-S23): create'],
        ['workspace.yml', 'a', 'b', 'config: edit workspace.yml'],
        ['agents/triage.yml', 'a', 'b', 'config: edit agents/triage.yml'],
        ['templates/bug.md', 'a', 'b', 'edit templates/bug.md'],
    ])('%s', (path, before, after, expected) => {
        expect(change(path, before, after)).toBe(expected);
    });

    it('трейлер с версией клиента', () => {
        expect(commitMessage('docs: edit payouts/sbp-spec', '0.1.0')).toBe(
            'docs: edit payouts/sbp-spec\n\nWorkspace-Client: desktop/0.1.0',
        );
    });
});
