import { describe, expect, it } from 'vitest';

import {
    agentsForTask,
    agentsForWorkspace,
    commitMessage,
    LAUNCH_SCHEMA,
    launchEvent,
    launchPrompt,
    moscowDate,
    workspaceAgents,
} from '../../src';

const agent = (name: string, trigger: string, extra = '') => `name: ${name}
${extra}instructions: agents/x.md
triggers:
  - ${trigger}
access:
  read: ["tasks/**"]
tools: [read_task, update_task]
policy:
  "*": deny
`;

const files = new Map([
    ['agents/triage.yml', agent('Триаж', 'on: task.created')],
    ['agents/digest.yml', agent('Сводки', 'schedule: "0 6 * * 1-5"')],
    ['agents/decomposition.yml', agent('Декомпозиция', 'manual: true')],
    ['agents/statuses.yml', agent('Статусы', 'on: pr.merged')],
    ['agents/off.yml', agent('Выкл', 'manual: true', 'enabled: false\n')],
    ['agents/broken.yml', 'name: [\n'],
    ['agents/triage.md', '# Инструкция'],
    ['agents/nested/x.yml', agent('Вложенный', 'manual: true')],
]);

describe('агенты для запуска из приложения', () => {
    it('включённые по схеме, по имени; agents.enabled: false — никого', () => {
        expect(workspaceAgents(files, null).map((a) => a.name)).toEqual([
            'decomposition',
            'digest',
            'statuses',
            'triage',
        ]);
        expect(workspaceAgents(files, 'agents:\n  enabled: false\n')).toEqual([]);
        expect(workspaceAgents(files, 'agents:\n  enabled: true\n')).toHaveLength(4);
    });

    it('для карточки задачи — события задач и репозиториев, ручной запуск', () => {
        expect(agentsForTask(workspaceAgents(files, null)).map((a) => a.label)).toEqual([
            'Декомпозиция',
            'Статусы',
            'Триаж',
        ]);
    });

    it('для пространства — агенты с расписанием; дата по Москве', () => {
        expect(agentsForWorkspace(workspaceAgents(files, null)).map((a) => a.label)).toEqual([
            'Сводки',
        ]);
        expect(moscowDate(Date.parse('2026-11-09T21:30:00Z'))).toBe('2026-11-10');
        expect(moscowDate(Date.parse('2026-11-09T20:59:00Z'))).toBe('2026-11-09');
        expect(launchEvent({ kind: 'workspace', date: '2026-11-10' })).toBe(
            'Человек запустил тебя вручную на всём пространстве. Сегодня 2026-11-10 (дата по Москве).',
        );
    });

    it('промпт: правила инструментов, CLAUDE.md, инструкция, событие', () => {
        const triage = workspaceAgents(files, null).find((a) => a.name === 'triage');
        if (!triage) throw new Error('нет агента');
        const prompt = launchPrompt({
            agent: triage,
            claudeMd: '# Правила\n',
            instructions: 'Проставь теги.',
            target: { kind: 'task', id: 'TASK-0147', title: 'Таймер', path: 'tasks/TASK-0147.md' },
        });
        expect(prompt).toContain('mcp__pixo__read_task, mcp__pixo__update_task');
        expect(prompt).toContain('## Правила пространства (CLAUDE.md)\n\n# Правила\n');
        expect(prompt).toContain('## Инструкция агента (agents/x.md)\n\nПроставь теги.');
        expect(prompt).toContain('на задаче TASK-0147 «Таймер» (tasks/TASK-0147.md)');
        const empty = launchPrompt({
            agent: triage,
            claudeMd: null,
            instructions: null,
            target: { kind: 'workspace' },
        });
        expect(empty).toContain('(нет)');
        expect(empty).toContain('на всём пространстве');
        expect(LAUNCH_SCHEMA.required).toEqual(['summary']);
    });
});

describe('сообщение коммита', () => {
    it('текст и трейлеры перед трейлером клиента', () => {
        expect(commitMessage('task(TASK-1): edit', '0.1.0')).toBe(
            'task(TASK-1): edit\n\nWorkspace-Client: desktop/0.1.0',
        );
        expect(
            commitMessage('agent(triage): TASK-1', '0.1.0', {
                body: '- теги: про акт\n',
                trailers: [['Agent', 'triage\n']],
            }),
        ).toBe(
            'agent(triage): TASK-1\n\n- теги: про акт\n\nAgent: triage\nWorkspace-Client: desktop/0.1.0',
        );
    });
});
