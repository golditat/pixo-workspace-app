import { describe, expect, it } from 'vitest';

import { accessSchema, agentSchema, workspaceSchema } from '../../src';
import { access, agent, withFields, workspace } from './examples';

describe('workspace.yml', () => {
    it('принимает пример из ТЗ', () => {
        expect(workspaceSchema.safeParse(workspace).success).toBe(true);
    });

    it('принимает минимальный файл', () => {
        const minimal = {
            version: 1,
            name: 'Demo',
            task_prefix: 'DEMO',
            statuses: [{ id: 'todo', label: 'К работе', tone: 'primary' }],
            types: ['feature'],
        };
        expect(workspaceSchema.safeParse(minimal).success).toBe(true);
    });

    it.each([
        ['будущая версия формата', { version: 2 }],
        ['префикс в нижнем регистре', { task_prefix: 'task' }],
        ['пустой список статусов', { statuses: [] }],
        [
            'неизвестный тон статуса',
            { statuses: [{ id: 'todo', label: 'К работе', tone: 'pink' }] },
        ],
        [
            'повтор id статуса',
            {
                statuses: [
                    { id: 'todo', label: 'А', tone: 'neutral' },
                    { id: 'todo', label: 'Б', tone: 'neutral' },
                ],
            },
        ],
        ['повтор типа', { types: ['bug', 'bug'] }],
        ['переход в неизвестный статус', { transitions: { done: ['archived'] } }],
        ['переход из неизвестного статуса', { transitions: { archived: ['todo'] } }],
        ['custom без формулы', { prioritization: { framework: 'custom', fields: {} } }],
        ['неизвестный фреймворк', { prioritization: { framework: 'moscow', fields: {} } }],
        [
            'формула с ошибкой',
            {
                prioritization: {
                    framework: 'custom',
                    fields: { a: { label: 'А' } },
                    formula: 'a *',
                },
            },
        ],
        [
            'формула с неизвестным полем',
            {
                prioritization: {
                    framework: 'custom',
                    fields: { a: { label: 'А' } },
                    formula: 'a * b',
                },
            },
        ],
        [
            'min больше max',
            {
                prioritization: {
                    framework: 'rice',
                    fields: { reach: { label: 'Охват', min: 5, max: 1 } },
                },
            },
        ],
        ['опечатка в ключе', { task_prefx: 'TASK' }],
        ['неизвестный хостинг', { integrations: { git_host: 'bitbucket' } }],
        [
            'репозиторий без владельца',
            { integrations: { git_host: 'github', code_repos: ['backend'] } },
        ],
        [
            'неизвестный мессенджер',
            { integrations: { git_host: 'github', messenger: { kind: 'icq', chat: '1' } } },
        ],
        [
            'повтор пути раздела',
            {
                sections: [
                    { path: 'finance', repo: 'pixo/a' },
                    { path: 'finance', repo: 'pixo/b' },
                ],
            },
        ],
        ['путь раздела с «..»', { sections: [{ path: '../finance', repo: 'pixo/a' }] }],
        ['дробная длина спринта', { sprints: { length_days: 13.5, capacity_sp: 20 } }],
        ['неизвестный режим эмбеддингов', { ai: { embeddings: 'cloud' } }],
    ])('отклоняет: %s', (_name, patch) => {
        expect(workspaceSchema.safeParse(withFields(workspace, patch)).success).toBe(false);
    });

    it('ошибка формулы — с местом', () => {
        const result = workspaceSchema.safeParse(
            withFields(workspace, {
                prioritization: {
                    framework: 'custom',
                    fields: { a: { label: 'А' } },
                    formula: '(a',
                },
            }),
        );
        expect(result.error?.issues[0]).toMatchObject({
            path: ['prioritization', 'formula'],
            message: 'Формула: Не хватает «)» (символ 3)',
        });
    });

    it('принимает выключатель агентов', () => {
        expect(
            workspaceSchema.safeParse(withFields(workspace, { agents: { enabled: false } }))
                .success,
        ).toBe(true);
    });
});

describe('access.yml', () => {
    it('принимает пример из ТЗ', () => {
        expect(accessSchema.safeParse(access).success).toBe(true);
    });

    it('принимает файл без донастройки ролей', () => {
        expect(
            accessSchema.safeParse({ members: { 'maria-smirnova': { role: 'admin' } } }).success,
        ).toBe(true);
    });

    it.each([
        ['неизвестная роль участника', { members: { 'alexey-k': { role: 'owner' } } }],
        ['логин с пробелом', { members: { 'alexey k': { role: 'developer' } } }],
        ['донастройка неизвестной роли', { roles: { owner: {} } }],
        [
            'неизвестное правило назначения',
            { roles: { developer: { tasks: { assignee: 'team' } } } },
        ],
        ['абсолютный путь', { roles: { developer: { paths: { write: ['/docs/**'] } } } }],
        ['опечатка в ключе роли', { roles: { developer: { path: { write: ['docs/**'] } } } }],
        ['лишний ключ в корне', { groups: {} }],
    ])('отклоняет: %s', (_name, patch) => {
        expect(accessSchema.safeParse(withFields(access, patch)).success).toBe(false);
    });
});

describe('agents/<name>.yml', () => {
    it('принимает пример из ТЗ', () => {
        expect(agentSchema.safeParse(agent).success).toBe(true);
    });

    it('принимает минимальный конфиг', () => {
        const minimal = {
            name: 'Сводки',
            instructions: 'agents/digest.md',
            triggers: [{ manual: true }],
            access: { read: ['tasks/**'] },
            tools: ['list_tasks'],
            policy: { '*': 'deny' },
        };
        expect(agentSchema.safeParse(minimal).success).toBe(true);
    });

    it.each([
        ['неизвестное событие', { triggers: [{ on: 'task.deleted' }] }],
        ['cron из трёх полей', { triggers: [{ schedule: '0 6 *' }] }],
        ['cron с буквами', { triggers: [{ schedule: '0 6 * * MON' }] }],
        ['manual: false', { triggers: [{ manual: false }] }],
        ['пустые триггеры', { triggers: [] }],
        ['неизвестный инструмент', { tools: ['bash'] }],
        ['неизвестное решение политики', { policy: { '*': 'allow' } }],
        ['кривой ключ политики', { policy: { 'Task Update': 'auto' } }],
        ['инструкция не в agents/', { instructions: 'docs/triage.md' }],
        ['нет access.read', { access: { write: ['tasks/**'] } }],
        ['путь доступа с «..»', { access: { read: ['../secrets/**'] } }],
        ['дробный лимит запусков', { limits: { max_runs_per_day: 1.5 } }],
        ['лишний ключ', { allowedTools: ['Bash'] }],
    ])('отклоняет: %s', (_name, patch) => {
        expect(agentSchema.safeParse(withFields(agent, patch)).success).toBe(false);
    });

    it('принимает ключ политики с маской', () => {
        expect(
            agentSchema.safeParse(withFields(agent, { policy: { 'task.update.*': 'review' } }))
                .success,
        ).toBe(true);
    });
});
