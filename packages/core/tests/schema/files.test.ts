import { describe, expect, it } from 'vitest';

import { checkFileData, detectFileKind } from '../../src';
import { access, agent, comment, doc, sprint, task, withFields, workspace } from './examples';

describe('тип файла по пути', () => {
    it.each([
        ['workspace.yml', 'workspace'],
        ['access.yml', 'access'],
        ['agents/triage.yml', 'agent'],
        ['tasks/TASK-0142.md', 'task'],
        ['tasks/_drafts/01JBQ7ZK3X4Y5Z6A7B8C9D0E1F.md', 'task-draft'],
        ['comments/TASK-0142/20261029T101200Z-ivan-petrov.md', 'comment'],
        ['comments/docs/payouts/sbp-spec/20261029T101200Z-ivan-petrov.md', 'comment'],
        ['sprints/2026-S22.md', 'sprint'],
        ['docs/payouts/sbp-spec.md', 'doc'],
        ['docs/payouts/payout-calculator.artifact.html', 'artifact'],
        ['agents/triage.md', null],
        ['templates/bug.md', null],
        ['CLAUDE.md', null],
        ['finance/workspace.yml', null],
    ])('%s → %s', (path, kind) => {
        expect(detectFileKind(path)).toBe(kind);
    });
});

describe('проверка файла', () => {
    it.each([
        ['workspace.yml', workspace],
        ['access.yml', access],
        ['agents/triage.yml', agent],
        ['tasks/TASK-0142.md', task],
        ['tasks/_drafts/01JBQ7ZK3X4Y5Z6A7B8C9D0E1F.md', withFields(task, { id: null })],
        ['comments/TASK-0142/20261029T101200Z-agent-triage.md', comment],
        ['sprints/2026-S22.md', sprint],
        ['docs/payouts/sbp-spec.md', doc],
        ['docs/notes/без-frontmatter.md', {}],
    ])('принимает %s', (path, data) => {
        const result = checkFileData(path, data, { workspace });
        expect(result).toMatchObject({ success: true });
    });

    it.each([
        ['tasks/TASK-0143.md', task, 'именем файла'],
        ['tasks/TASK-0142.md', withFields(task, { id: null }), 'именем файла'],
        ['tasks/_drafts/not-a-ulid.md', withFields(task, { id: null }), 'ULID'],
        ['tasks/_drafts/01JBQ7ZK3X4Y5Z6A7B8C9D0E1F.md', task, 'id: null'],
        ['sprints/2026-S23.md', sprint, 'именем файла'],
        ['comments/TASK-0142/вчера.md', comment, 'Имя комментария'],
        ['templates/bug.md', {}, 'нет схемы'],
        ['docs/a.artifact.html', {}, 'checkArtifactHtml'],
    ])('отклоняет %s', (path, data, text) => {
        const result = checkFileData(path, data, { workspace });
        expect(result.success).toBe(false);
        expect(!result.success && result.issues.map((i) => i.message).join(' ')).toContain(text);
    });

    it('без workspace проверяет только форму задачи', () => {
        const odd = withFields(task, { type: 'epic' });
        expect(checkFileData('tasks/TASK-0142.md', odd).success).toBe(true);
        expect(checkFileData('tasks/TASK-0142.md', odd, { workspace }).success).toBe(false);
    });

    it('отдаёт путь поля в ошибке схемы', () => {
        const result = checkFileData('sprints/2026-S22.md', withFields(sprint, { status: 'done' }));
        expect(!result.success && result.issues[0]?.path).toEqual(['status']);
    });

    it('не падает на данных не-объекте', () => {
        expect(checkFileData('workspace.yml', 'строка').success).toBe(false);
        expect(checkFileData('docs/a.md', null).success).toBe(false);
    });
});
