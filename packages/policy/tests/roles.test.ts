import { DEMO_DIR, readWorkspace } from '@pixo/fixtures';
import { describe, expect, it } from 'vitest';

import {
    acceptsAgentProposal,
    approvesConfig,
    checkChanges,
    type Decision,
    DEFAULT_ROLES,
    HOSTING_ACCESS,
    rulesFor,
} from '../src';

// Таблица «Роли людей» из ТЗ — каждая строка для каждой роли.

const ACCESS = `members:
  anna-admin:   { role: admin }
  leo-lead:     { role: lead }
  dev-dima:     { role: developer }
  olga-observer: { role: observer }
`;
const PEOPLE = {
    admin: 'anna-admin',
    lead: 'leo-lead',
    developer: 'dev-dima',
    observer: 'olga-observer',
} as const;
type Role = keyof typeof PEOPLE;
const ROLES = Object.keys(PEOPLE) as Role[];

const demo = readWorkspace(DEMO_DIR);
const base = new Map(demo).set('access.yml', ACCESS);
const TASK = 'tasks/TASK-0147.md';
const task = base.get(TASK) ?? '';

function decision(role: Role, changes: Record<string, string | null>): Decision {
    return checkChanges({ base, changes: new Map(Object.entries(changes)), author: PEOPLE[role] })
        .decision;
}

function table(
    expected: Record<Role, Decision>,
    changes: (role: Role) => Record<string, string | null>,
) {
    for (const role of ROLES)
        expect([role, decision(role, changes(role))]).toEqual([role, expected[role]]);
}

const comment = (author: string) =>
    `---\nauthor: ${author}\ncreated: 2026-11-04T10:00:00Z\n---\nКомментарий.\n`;

describe('таблица ролей', () => {
    it('читать документы и задачи — все (чтение не меняет файлов: проверять нечего)', () => {
        for (const role of ROLES) expect(decision(role, {})).toBe('auto');
    });

    it('комментировать — все', () => {
        table({ admin: 'auto', lead: 'auto', developer: 'auto', observer: 'auto' }, (role) => ({
            [`comments/TASK-0147/20261104T100000Z-${PEOPLE[role]}.md`]: comment(PEOPLE[role]),
        }));
    });

    it('создавать и править документы — все, кроме наблюдателя; разработчик — кроме docs/adr/**', () => {
        const edit = {
            'docs/payouts/sbp-spec.md': `${base.get('docs/payouts/sbp-spec.md') ?? ''}\nДобавка.\n`,
        };
        const create = { 'docs/new.md': '---\ntitle: Новый\n---\nТекст\n' };
        const adr = { 'docs/adr/ADR-009-new.md': '---\ntitle: ADR-009\n---\nРешение\n' };
        table({ admin: 'auto', lead: 'auto', developer: 'auto', observer: 'deny' }, () => edit);
        table({ admin: 'auto', lead: 'auto', developer: 'auto', observer: 'deny' }, () => create);
        table({ admin: 'auto', lead: 'auto', developer: 'review', observer: 'deny' }, () => adr);
    });

    it('создавать задачи, менять статус, описание, оценку, связи — все, кроме наблюдателя', () => {
        const all = { admin: 'auto', lead: 'auto', developer: 'auto', observer: 'deny' } as const;
        table(all, () => ({
            'tasks/TASK-0164.md':
                '---\nid: TASK-0164\ntitle: Новая задача\ntype: feature\nstatus: backlog\ncreated: 2026-11-04T10:00:00Z\nupdated: 2026-11-04T10:00:00Z\ncreated_by: dev-dima\n---\n',
        }));
        table(all, () => ({ [TASK]: task.replace('status: todo', 'status: in-progress') }));
        table(all, () => ({ [TASK]: `${task}\nЕщё описание.\n` }));
        table(all, () => ({ [TASK]: task.replace('estimate: 4', 'estimate: 5') }));
        table(all, () => ({
            [TASK]: task.replace('related: [TASK-0142]', 'related: [TASK-0142, TASK-0139]'),
        }));
    });

    it('назначать исполнителя — админ и лид любого, разработчик только себя', () => {
        table({ admin: 'auto', lead: 'auto', developer: 'auto', observer: 'deny' }, (role) => ({
            [TASK]: task.replace('assignee: alexey-k', `assignee: ${PEOPLE[role]}`),
        }));
        table({ admin: 'auto', lead: 'auto', developer: 'review', observer: 'deny' }, () => ({
            [TASK]: task.replace('assignee: alexey-k', 'assignee: maria-smirnova'),
        }));
        // Снять себя может и разработчик; снять другого — через MR.
        const mine = new Map(base).set(
            TASK,
            task.replace('assignee: alexey-k', 'assignee: dev-dima'),
        );
        const unassign = (text: string) => text.replace(/assignee: .+\n/, '');
        expect(
            checkChanges({
                base: mine,
                changes: new Map([[TASK, unassign(mine.get(TASK) ?? '')]]),
                author: 'dev-dima',
            }).decision,
        ).toBe('auto');
        expect(decision('developer', { [TASK]: unassign(task) })).toBe('review');
    });

    it('менять score, pin, sprint и управлять спринтами — админ и лид; разработчик предлагает MR', () => {
        const proposes = {
            admin: 'auto',
            lead: 'auto',
            developer: 'review',
            observer: 'deny',
        } as const;
        table(proposes, () => ({ [TASK]: task.replace('reach: 180', 'reach: 200') }));
        table(proposes, () => ({ [TASK]: task.replace('sprint: 2026-S22', 'sprint: 2026-S23') }));
        table(proposes, () => ({
            [TASK]: task.replace('created:', 'pin:\n  rank: 2\n  reason: Срочно\ncreated:'),
        }));
        table(proposes, () => ({
            'sprints/2026-S23.md': (base.get('sprints/2026-S23.md') ?? '').replace(
                'goal: Умный подбор и экспорт актов',
                'goal: Только экспорт актов',
            ),
        }));
    });

    it('принимать предложения агентов — админ, лид; разработчик по своим задачам', () => {
        const access = {
            members: {
                [PEOPLE.admin]: { role: 'admin' as const },
                [PEOPLE.lead]: { role: 'lead' as const },
                [PEOPLE.developer]: { role: 'developer' as const },
                [PEOPLE.observer]: { role: 'observer' as const },
            },
        };
        const rules = (role: Role) => rulesFor(access, PEOPLE[role]) ?? DEFAULT_ROLES.observer;
        expect(ROLES.map((r) => acceptsAgentProposal(rules(r), PEOPLE[r], 'someone'))).toEqual([
            true,
            true,
            false,
            false,
        ]);
        expect(acceptsAgentProposal(rules('developer'), 'dev-dima', 'dev-dima')).toBe(true);
        expect(acceptsAgentProposal(rules('observer'), 'olga-observer', 'olga-observer')).toBe(
            false,
        );
    });

    it('настраивать пространство, роли, агентов — только через MR; утверждает админ', () => {
        const config = {
            admin: 'review',
            lead: 'review',
            developer: 'review',
            observer: 'deny',
        } as const;
        table(config, () => ({
            'workspace.yml': (base.get('workspace.yml') ?? '').replace(
                'name: Pixo',
                'name: Pixo Team',
            ),
        }));
        table(config, () => ({ 'access.yml': `${ACCESS}  new-person: { role: developer }\n` }));
        table(config, () => ({
            'agents/statuses.yml': `${base.get('agents/statuses.yml') ?? ''}` + '\n',
        }));
        table(config, () => ({ '.gitlab-ci.yml': 'include: []\n' }));
        const access = { members: { a: { role: 'admin' as const }, l: { role: 'lead' as const } } };
        expect(approvesConfig(rulesFor(access, 'a') ?? DEFAULT_ROLES.observer)).toBe(true);
        expect(approvesConfig(rulesFor(access, 'l') ?? DEFAULT_ROLES.observer)).toBe(false);
    });

    it('права на хостинге: admin, maintain, write, write — наблюдателю policy-check пускает только comments/**', () => {
        expect(HOSTING_ACCESS).toEqual({
            admin: 'admin',
            lead: 'maintain',
            developer: 'write',
            observer: 'write',
        });
        expect(decision('observer', { 'templates/x.md': '# x\n' })).toBe('deny');
        expect(decision('observer', { 'tasks/TASK-0147.md': null })).toBe('deny');
    });
});
