import { describe, expect, it } from 'vitest';

import { agentDecision, agentReadProblem, type AgentRules, fileActions, policyFor } from '../src';

const task = (extra = '') =>
    `---\nid: TASK-0001\ntitle: Задача\ntype: feature\nstatus: todo\n${extra}created: 2026-11-01T10:00:00Z\nupdated: 2026-11-01T10:00:00Z\ncreated_by: margarita-p\n---\n`;

const rules: AgentRules = {
    name: 'triage',
    config: {
        access: { read: ['tasks/**', 'docs/**'], write: ['tasks/**', 'comments/**'] },
        policy: {
            'task.update.tags': 'auto',
            'task.update.*': 'review',
            'task.mark_duplicate': 'auto',
            'comment.create': 'auto',
            '*': 'deny',
        },
    },
    aiIgnore: 'finance/**\n',
};

function decide(path: string, before: string | null, after: string | null) {
    return fileActions(path, before, after, (p) => p === 'workspace.yml').map((a) => [
        a.name,
        agentDecision(a, rules).decision,
    ]);
}

describe('политика агента', () => {
    it('самый точный ключ, синоним, общий; нет ключа — deny', () => {
        expect(policyFor(rules.config.policy, 'task.update.tags')).toBe('auto');
        expect(policyFor(rules.config.policy, 'task.update.epic')).toBe('review');
        expect(policyFor(rules.config.policy, 'task.update.duplicate_of')).toBe('auto');
        expect(policyFor(rules.config.policy, 'doc.edit')).toBe('deny');
        expect(policyFor({}, 'doc.edit')).toBe('deny');
    });

    it('решения по действиям: политика, created_by, служебные пути, удаление, .aiignore', () => {
        expect(decide('tasks/TASK-0001.md', task(), task('tags: [a]\n'))).toEqual([
            ['task.update.tags', 'auto'],
        ]);
        expect(
            decide(
                'tasks/TASK-0001.md',
                task(),
                task().replace('created_by: margarita-p', 'created_by: agent:triage'),
            ),
        ).toEqual([['task.update.created_by', 'deny']]);
        expect(decide('workspace.yml', 'a: 1\n', 'a: 2\n')).toEqual([['config.write', 'deny']]);
        expect(decide('tasks/TASK-0001.md', task(), null)).toEqual([['file.delete', 'deny']]);
        expect(decide('finance/a.md', null, '# x')).toEqual([['file.write', 'deny']]);
        expect(decide('docs/a.md', null, '# x')).toEqual([['doc.create', 'deny']]);
    });

    it('комментарии: только от имени агента', () => {
        const own = '---\nauthor: agent:triage\ncreated: 2026-11-01T10:00:00Z\n---\nТекст\n';
        const foreign = own.replace('agent:triage', 'maria-smirnova');
        expect(decide('comments/TASK-0001/x.md', null, own)).toEqual([['comment.create', 'auto']]);
        expect(decide('comments/TASK-0001/y.md', null, foreign)).toEqual([
            ['comment.create', 'deny'],
        ]);
        expect(decide('comments/TASK-0001/y.md', foreign, `${foreign}ещё`)).toEqual([
            ['comment.edit', 'deny'],
        ]);
        const reason = agentDecision(
            fileActions(
                'comments/T/z.md',
                null,
                '---\ncreated: 2026-11-01T10:00:00Z\n---\n',
                () => false,
            )[0]!,
            rules,
        ).reason;
        expect(reason).toContain('от имени —');
    });

    it('чтение: access.read и .aiignore', () => {
        expect(agentReadProblem(rules, 'tasks/TASK-0001.md')).toBeNull();
        expect(agentReadProblem(rules, 'finance/a.md')).toBe('finance/a.md закрыт .aiignore');
        expect(agentReadProblem(rules, 'sprints/S1.md')).toBe('sprints/S1.md вне access.read');
        expect(
            agentDecision(fileActions('tasks/x.md', null, task(), () => false)[0]!, {
                ...rules,
                config: { ...rules.config, access: { read: ['**'] } },
            }).reason,
        ).toContain('вне access.write');
    });
});
