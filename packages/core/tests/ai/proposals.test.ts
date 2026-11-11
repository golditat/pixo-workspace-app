import { describe, expect, it } from 'vitest';

import {
    acceptanceRate,
    AGENT_MODE_LABELS,
    agentMode,
    type ProposalRecord,
    proposalTitle,
    pruneProposals,
    scheduleText,
    staleFiles,
    triggerText,
} from '../../src';

const record = (patch: Partial<ProposalRecord>): ProposalRecord => ({
    id: 'p',
    agent: 'triage',
    agentLabel: 'Агент триажа',
    target: { kind: 'task', id: 'TASK-0147', title: 'Таймер', path: 'tasks/TASK-0147.md' },
    created: '2026-11-10T10:00:00Z',
    summary: '',
    changes: [{ path: 'tasks/TASK-0147.md', before: 'a', after: 'b', entries: [] }],
    denied: [],
    status: 'pending',
    ...patch,
});

describe('очередь предложений', () => {
    it('заголовок: задача или пространство', () => {
        expect(proposalTitle(record({}))).toBe('TASK-0147 · Таймер');
        expect(proposalTitle(record({ target: { kind: 'workspace' } }))).toBe('Всё пространство');
    });

    it('устаревшие файлы — текст рабочей копии отличается от того, что видел агент', () => {
        const r = record({
            changes: [
                { path: 'a.md', before: 'a', after: 'b', entries: [] },
                { path: 'new.md', before: null, after: 'x', entries: [] },
            ],
        });
        expect(staleFiles(r, (p) => (p === 'a.md' ? 'a' : null))).toEqual([]);
        expect(staleFiles(r, (p) => (p === 'a.md' ? 'изменён' : 'появился'))).toEqual([
            'a.md',
            'new.md',
        ]);
    });

    it('чистка: решённые старше 30 дней и сверх лимита уходят, ожидающие — никогда', () => {
        const now = Date.parse('2026-11-10T12:00:00Z');
        const list = [
            record({ id: 'old-pending', created: '2026-09-01T00:00:00Z' }),
            record({ id: 'old', status: 'rejected', decided: '2026-09-01T00:00:00Z' }),
            record({ id: 'a', status: 'accepted', decided: '2026-11-09T00:00:00Z' }),
            record({ id: 'b', status: 'edited', decided: '2026-11-08T00:00:00Z' }),
        ];
        expect(pruneProposals(list, now).map((r) => r.id)).toEqual(['old-pending', 'a', 'b']);
        expect(pruneProposals(list, now, 30, 2).map((r) => r.id)).toEqual(['old-pending', 'a']);
    });

    it('«принято без правок» за месяц', () => {
        const list = [
            record({ status: 'accepted', decided: '2026-11-02T00:00:00Z' }),
            record({ status: 'accepted', decided: '2026-11-03T00:00:00Z' }),
            record({ status: 'edited', decided: '2026-11-04T00:00:00Z' }),
            record({ status: 'rejected', decided: '2026-11-05T00:00:00Z' }),
            record({ status: 'accepted', decided: '2026-10-30T00:00:00Z' }),
            record({ status: 'pending' }),
        ];
        expect(acceptanceRate(list, '2026-11')).toEqual({ decided: 4, clean: 2, percent: 50 });
        expect(acceptanceRate(list, '2026-12').percent).toBeNull();
    });
});

describe('подписи агентов', () => {
    it('режим: есть review — предлагает; только auto — сам; иначе — только читает', () => {
        expect(
            agentMode({ policy: { 'task.update.tags': 'auto', a: 'review', '*': 'deny' } }),
        ).toBe('review');
        expect(agentMode({ policy: { 'doc.edit': 'auto', '*': 'deny' } })).toBe('auto');
        expect(AGENT_MODE_LABELS[agentMode({ policy: { '*': 'deny' } })]).toBe('Только читает');
    });

    it('расписание по Москве и события', () => {
        expect(scheduleText('0 6 * * 1-5')).toBe('по будням в 9:00');
        expect(scheduleText('30 22 * * *')).toBe('каждый день в 1:30');
        expect(scheduleText('0 6 1 * *')).toBe('по расписанию');
        expect(scheduleText('0 6 * * 2')).toBe('по расписанию в 9:00');
        expect(
            triggerText({
                triggers: [{ on: 'task.created' }, { schedule: '0 6 * * 1-5' }, { manual: true }],
            }),
        ).toBe('новые задачи, по будням в 9:00');
        expect(
            triggerText({
                triggers: [{ on: 'pr.opened' }, { on: 'pr.merged' }, { on: 'task.changed' }],
            }),
        ).toBe('по событиям git, изменения задач');
        expect(triggerText({ triggers: [{ manual: true }] })).toBe('вручную');
    });
});
