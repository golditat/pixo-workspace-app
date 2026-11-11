import { DEMO_DIR, readWorkspace } from '@pixo/fixtures';
import { describe, expect, it } from 'vitest';

import {
    checkChanges,
    fileActions,
    formatReport,
    globToRegExp,
    matchesAny,
    pathsBy,
    readAccess,
    roleRules,
} from '../src';

const demo = readWorkspace(DEMO_DIR);
const TASK = 'tasks/TASK-0147.md';
const task = demo.get(TASK) ?? '';
const check = (
    changes: Record<string, string | null>,
    author: string | null = 'alexey-k',
    base = demo,
) => checkChanges({ base, changes: new Map(Object.entries(changes)), author });

describe('glob', () => {
    it.each([
        ['docs/**', 'docs/a/b.md', true],
        ['docs/**', 'docs', false],
        ['**', 'any/path.md', true],
        ['agents/*.yml', 'agents/a.yml', true],
        ['agents/*.yml', 'agents/x/a.yml', false],
        ['**/secrets/**', 'docs/secrets/a.md', true],
        ['**/secrets/**', 'secrets/a.md', true],
        ['**/*.key', 'a/b/c.key', true],
        ['file?.md', 'file1.md', true],
        ['a.b', 'axb', false],
    ])('%s ~ %s → %s', (glob, path, expected) => {
        expect(globToRegExp(glob).test(path)).toBe(expected);
    });
    it('несколько шаблонов', () => {
        expect(matchesAny('docs/adr/x.md', ['tasks/**', 'docs/adr/**'])).toBe(true);
        expect(matchesAny('x', [])).toBe(false);
    });
});

describe('действия из диффа', () => {
    const isConfig = () => false;
    it('задача: создание, поля по одному, тело, удаление; updated — не действие', () => {
        expect(fileActions(TASK, null, task, isConfig).map((a) => a.name)).toEqual(['task.create']);
        const changed = task
            .replace('status: todo', 'status: done')
            .replace(/updated: .+/, 'updated: 2026-11-05T00:00:00Z');
        expect(fileActions(TASK, task, `${changed}\nтело\n`, isConfig).map((a) => a.name)).toEqual([
            'task.update.status',
            'task.update.body',
        ]);
        expect(fileActions(TASK, task, null, isConfig).map((a) => a.name)).toEqual(['file.delete']);
        expect(fileActions(TASK, task, task, isConfig)).toEqual([]);
    });
    it('остальные файлы', () => {
        const names = (path: string, before: string | null) =>
            fileActions(path, before, 'x', isConfig).map((a) => a.name);
        expect(names('comments/T/1.md', null)).toEqual(['comment.create']);
        expect(names('comments/T/1.md', 'y')).toEqual(['comment.edit']);
        expect(names('docs/a.md', null)).toEqual(['doc.create']);
        expect(names('docs/a.md', 'y')).toEqual(['doc.edit']);
        expect(names('sprints/S.md', 'y')).toEqual(['sprint.write']);
        expect(names('docs/a.artifact.html', null)).toEqual(['artifact.write']);
        expect(names('templates/a.md', null)).toEqual(['file.write']);
        expect(fileActions('workspace.yml', 'a', 'b', () => true).map((a) => a.name)).toEqual([
            'config.write',
        ]);
    });
});

describe('policy-check', () => {
    it('правила — из базовой ветки: свой access.yml в изменениях роль не меняет', () => {
        const report = check({
            'access.yml': 'members:\n  alexey-k: { role: admin }\n',
            [TASK]: task.replace('reach: 180', 'reach: 999'),
        });
        expect(report.role).toBe('developer');
        expect(report.actions.find((a) => a.name === 'task.update.score')?.decision).toBe('review');
    });

    it('нет роли, нет автора, нет access.yml — всё нельзя', () => {
        const change = { [TASK]: task.replace('status: todo', 'status: done') };
        expect(check(change, 'stranger').actions[0]?.reason).toBe('stranger нет в access.yml');
        expect(check(change, null).actions[0]?.reason).toBe('автор не определён');
        const noAccess = new Map(demo);
        noAccess.delete('access.yml');
        expect(check(change, 'alexey-k', noAccess).actions[0]?.reason).toBe(
            'Нет access.yml в базовой ветке',
        );
        expect(readAccess('a: [').error).toBe('access.yml не читается');
        expect(readAccess('members: 5').error).toBe('access.yml не проходит схему');
    });

    it('файл не по схеме, битый артефакт, created_by и чужие комментарии — нельзя', () => {
        expect(
            check({ [TASK]: task.replace('status: todo', 'status: несуществующий') }).actions[0]
                ?.reason,
        ).toMatch(/не проходит схему/);
        expect(check({ [TASK]: '---\na: [\n---\n' }).actions[0]?.reason).toMatch(/не читается/);
        expect(
            check({ 'docs/x.artifact.html': '<p>нет метаданных</p>' }).actions[0]?.reason,
        ).toMatch(/^артефакт: /);
        expect(
            check(
                { [TASK]: task.replace('created_by: ivan-petrov', 'created_by: alexey-k') },
                'margarita-p',
            ).decision,
        ).toBe('deny');
        const other = 'comments/TASK-0142/20261028T134000Z-maria-smirnova.md';
        expect(check({ [other]: `${demo.get(other) ?? ''}правка\n` }).decision).toBe('deny');
        expect(check({ [other]: `${demo.get(other) ?? ''}правка\n` }, 'margarita-p').decision).toBe(
            'auto',
        );
        expect(check({ [other]: null }, 'maria-smirnova').decision).toBe('auto');
        expect(
            check({
                'comments/TASK-0147/20261104T100000Z-alexey-k.md':
                    '---\nauthor: ivan-petrov\ncreated: 2026-11-04T10:00:00Z\n---\nот чужого имени\n',
            }).decision,
        ).toBe('deny');
    });

    it('донастройка роли в access.yml: свои поля и пути', () => {
        const access = `${demo.get('access.yml') ?? ''}`.replace(
            'fields: [title, body, type, status, estimate, tags, blocked_by, related, parent, due]',
            'fields: [title, body, sprint]',
        );
        const base = new Map(demo).set('access.yml', access);
        const sprint = check(
            { [TASK]: task.replace('sprint: 2026-S22', 'sprint: 2026-S23') },
            'alexey-k',
            base,
        );
        expect(sprint.decision).toBe('auto');
        const status = check(
            { [TASK]: task.replace('status: todo', 'status: done') },
            'alexey-k',
            base,
        );
        expect(status.decision).toBe('review');
        expect(roleRules('observer', { tasks: { assignee: 'self' } }).tasks.assignee).toBe('self');
        expect(roleRules('developer', undefined).paths.deny).toEqual(['docs/adr/**']);
    });

    it('отчёт таблицей и пути по решению', () => {
        const report = check({
            [TASK]: task
                .replace('reach: 180', 'reach: 200')
                .replace('status: todo', 'status: in-progress'),
            'docs/a|b.md': '# a\n',
        });
        expect(pathsBy(report, 'review')).toEqual([TASK]);
        const text = formatReport(report);
        expect(text).toMatch(
            /^\*\*policy-check: 👀 на утверждение\*\* — автор alexey-k \(developer\)/,
        );
        expect(text).toContain(
            '| `task.update.score` | `tasks/TASK-0147.md` | 👀 на утверждение | поле score — через MR |',
        );
        expect(text).toContain('`docs/a\\|b.md`');
        expect(formatReport(check({}))).toContain('Изменений нет.');
        expect(formatReport(check({ x: 'y' }, null))).toContain('автор неизвестен');
    });
});
