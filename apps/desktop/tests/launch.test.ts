/* eslint-disable @typescript-eslint/require-await -- выдуманные асинхронные реализации интерфейсов */
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import type { CommitGroup } from '@pixo/core';
import { flushPromises } from '@vue/test-utils';
import { createPinia, setActivePinia } from 'pinia';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const tauri = vi.hoisted(() => ({ isTauri: vi.fn(() => false), invoke: vi.fn() }));
vi.mock('@tauri-apps/api/core', () => tauri);

import type { DemoLauncher } from '../src/agent/launch';
import { DEMO_REPLAYS, TauriLauncher } from '../src/agent/launch';
import { MemoryWorkspace } from '../src/files/workspace-port';
import { useAgentStore } from '../src/stores/agent';
import { useLaunchStore } from '../src/stores/launch';
import { usePersonalAgentsStore } from '../src/stores/personal-agents';
import { useWorkspaceStore } from '../src/stores/workspace';
import { saveWorkspaceConfig } from '../src/sync/workspace-config';

const DEMO = join(__dirname, '../../../fixtures/workspace-demo');

function demoFiles(): Record<string, string> {
    const files: Record<string, string> = {};
    for (const entry of readdirSync(DEMO, { recursive: true, withFileTypes: true })) {
        if (!entry.isFile()) continue;
        const full = join(entry.parentPath, entry.name);
        files[full.slice(DEMO.length + 1).replaceAll('\\', '/')] = readFileSync(full, 'utf8');
    }
    return files;
}

const TARGET = {
    kind: 'task' as const,
    id: 'TASK-0147',
    title: 'Таймер автоприёмки акта',
    path: 'tasks/TASK-0147.md',
};

beforeEach(() => {
    window.localStorage.clear();
    setActivePinia(createPinia());
    tauri.invoke.mockReset();
    tauri.isTauri.mockReturnValue(false);
});

function named<T extends { name: string }>(agents: readonly T[], name: string): T {
    const agent = agents.find((a) => a.name === name);
    if (!agent) throw new Error(`нет агента ${name}`);
    return agent;
}

async function setup() {
    const memory = new MemoryWorkspace(demoFiles());
    const workspace = useWorkspaceStore();
    await workspace.load(memory);
    const groups: CommitGroup[] = [];
    workspace.onGroup = (group) => groups.push(group);
    useAgentStore().runner = { detect: async () => ['claude'], run: async () => ({}) };
    await flushPromises();
    return { memory, workspace, groups, launch: useLaunchStore() };
}

/** Запуск без ошибки; вернёт запись очереди. */
async function run(
    launch: ReturnType<typeof useLaunchStore>,
    agent: Parameters<ReturnType<typeof useLaunchStore>['start']>[0],
    target: Parameters<ReturnType<typeof useLaunchStore>['start']>[1] = TARGET,
) {
    const outcome = await launch.start(agent, target);
    expect(outcome.error).toBeNull();
    if (!outcome.record) throw new Error('нет записи');
    return outcome.record;
}

describe('запуск агента и очередь предложений', () => {
    it('результат — в очередь, файлы не тронуты; «Принять» — один коммит с Agent:', async () => {
        const { memory, workspace, groups, launch } = await setup();
        expect(launch.forTask.map((a) => a.name)).toEqual(['decomposition', 'statuses', 'triage']);
        expect(launch.forWorkspace.map((a) => a.name)).toEqual(['digest', 'triage']);
        const before = await memory.read('tasks/TASK-0147.md');

        const record = await run(launch, named(launch.forTask, 'triage'));
        expect(launch.pending.map((p) => p.id)).toEqual([record.id]);
        expect(record).toMatchObject({ agent: 'triage', agentLabel: 'Агент триажа' });
        expect(record.changes.map((c) => c.path)).toEqual([
            expect.stringMatching(/^comments\/TASK-0147\/\d{8}T\d{6}Z-agent-triage\.md$/),
            'tasks/TASK-0147.md',
        ]);
        const task = record.changes[1];
        expect(task?.after).toContain('tags: [безопасная-сделка, акт]');
        expect(task?.entries.map((e) => [e.action, e.decision])).toEqual([
            ['task.update.tags', 'auto'],
            ['task.update.epic', 'review'],
        ]);
        // Рабочая копия не тронута, пока не приняли.
        expect(await memory.read('tasks/TASK-0147.md')).toBe(before);
        expect(memory.writes.size).toBe(0);
        const prompt = (launch.launcher as DemoLauncher).lastJob?.prompt ?? '';
        expect(prompt).toContain('## Инструкция агента (agents/triage.md)');
        expect(prompt).toContain('на задаче TASK-0147 «Таймер автоприёмки акта»');
        expect((launch.launcher as DemoLauncher).lastJob?.login).toBe('margarita-p');
        // Очередь переживает перезапуск: лежит в localStorage пространства.
        await flushPromises();
        expect(window.localStorage.getItem(`pixo.proposals:${workspace.name}`)).toContain(
            record.id,
        );

        expect(await launch.accept(record.id)).toEqual({ count: 2, error: null, open: null });
        expect(launch.pending).toEqual([]);
        expect(launch.proposals[0]?.status).toBe('accepted');
        expect(await memory.read('tasks/TASK-0147.md')).toContain('акт]');
        expect(groups).toHaveLength(1);
        expect(groups[0]).toMatchObject({
            summary: 'agent(triage): TASK-0147',
            extra: { trailers: [['Agent', 'triage']] },
        });
        expect(groups[0]?.extra?.body).toContain('- Задача про подписание акта');
        expect(workspace.texts.get('tasks/TASK-0147.md')).toContain('акт]');
        // Повторно принять нельзя.
        expect((await launch.accept(record.id)).count).toBe(0);
    });

    it('личный агент (E-02): ручной запуск с задачи, очередь и принятие — от имени владельца', async () => {
        const { launch, memory } = await setup();
        const personal = usePersonalAgentsStore();
        personal.save('my-helper', {
            label: 'Мой помощник',
            yml: `name: Мой помощник\nenabled: true\ninstructions: agents/my-helper.md\ntriggers:\n  - manual: true\naccess:\n  read:\n    - tasks/**\ntools: [read_task, comment]\npolicy:\n  comment.create: auto\n`,
            md: '# Мой помощник\n\nОставь короткий комментарий к задаче.\n',
        });
        expect(launch.forTask.map((a) => a.name)).toContain('my-helper');
        expect(launch.forWorkspace.map((a) => a.name)).not.toContain('my-helper');

        // Демо-прогон без заготовленного сценария: агент прочитал задачу и ничего не предложил.
        const outcome = await launch.start(named(launch.forTask, 'my-helper'), TARGET);
        expect(outcome.error).toBeNull();
        expect(outcome.record).toBeNull();
        const job = (launch.launcher as DemoLauncher).lastJob;
        expect(job?.login).toBe('margarita-p');
        expect(job?.prompt).toContain('## Инструкция агента (agents/my-helper.md)');
        expect(job?.prompt).toContain('Оставь короткий комментарий');
        expect(job?.files.get('agents/my-helper.yml')).toContain('Мой помощник');
        expect(memory.writes.size).toBe(0);
        expect(launch.pending).toEqual([]);

        // Личный агент переживает перезапуск хранилищ; удаление убирает из списков запуска.
        expect(usePersonalAgentsStore().names).toEqual(['my-helper']);
        usePersonalAgentsStore().remove('my-helper');
        expect(launch.forTask.map((a) => a.name)).not.toContain('my-helper');
    });

    it('«Отклонить» — без следа, «Вернуть» — снова в очередь; пока работает — отказ', async () => {
        const { memory, groups, launch } = await setup();
        const triage = named(launch.forTask, 'triage');
        const pending = launch.start(triage, TARGET);
        expect((await launch.start(triage, TARGET)).error).toMatch(/уже работает/);
        const record = (await pending).record!;
        launch.reject(record.id);
        expect(launch.pending).toEqual([]);
        expect(launch.proposals[0]).toMatchObject({ status: 'rejected' });
        expect(memory.writes.size).toBe(0);
        expect(groups).toEqual([]);
        launch.restore(record.id);
        expect(launch.pending.map((p) => p.id)).toEqual([record.id]);
        expect(launch.pending[0]?.decided).toBeUndefined();
    });

    it('«Поправить» — коммит и файл для правки; изменился файл — принять нельзя', async () => {
        const { launch, workspace, memory } = await setup();
        const first = await run(launch, named(launch.forTask, 'statuses'));
        expect(await launch.accept(first.id, true)).toMatchObject({
            count: 2,
            open: 'tasks/TASK-0147.md',
        });
        expect(launch.proposals.find((p) => p.id === first.id)?.status).toBe('edited');

        const second = await run(launch, named(launch.forTask, 'triage'));
        await workspace.save(
            'tasks/TASK-0147.md',
            `${await memory.read('tasks/TASK-0147.md')}\nправка`,
        );
        const stale = await launch.accept(second.id);
        expect(stale.count).toBe(0);
        expect(stale.error).toMatch(/изменились tasks\/TASK-0147\.md/);
        expect(launch.pending.map((p) => p.id)).toEqual([second.id]);
    });

    it('менять нечего, ошибка запуска, нет агента; журнал команды — коммиты с Agent:', async () => {
        const { launch } = await setup();
        const decomposition = named(launch.forTask, 'decomposition');
        // Нет записи для агента — только чтение.
        const saved = DEMO_REPLAYS.decomposition;
        delete DEMO_REPLAYS.decomposition;
        try {
            expect(await launch.start(decomposition, TARGET)).toEqual({
                error: null,
                record: null,
            });
        } finally {
            DEMO_REPLAYS.decomposition = saved!;
        }
        expect(launch.proposals).toEqual([]);
        launch.launcher = {
            launch: async () => {
                throw new Error('упал');
            },
        };
        expect((await launch.start(decomposition, TARGET)).error).toBe(
            'Агент декомпозиции (Claude Code): упал',
        );
        await launch.loadTeam();
        expect(launch.team.every((c) => c.agent)).toBe(true);
        useAgentStore().installed = [];
        expect((await launch.start(decomposition, TARGET)).error).toMatch(
            /Не найден локальный агент/,
        );
    });
});

describe('встроенные агенты (P-34), демо-запуск', () => {
    it('статусы: перевод и комментарий о причине', async () => {
        const { launch } = await setup();
        const record = await run(launch, named(launch.forTask, 'statuses'));
        const task = record.changes.find((c) => c.path === 'tasks/TASK-0147.md');
        expect(task?.after).toContain('status: in-review');
        expect(task?.entries.map((e) => [e.action, e.decision])).toEqual([
            ['task.update.status', 'auto'],
        ]);
        expect(record.changes).toHaveLength(2);
    });

    it('декомпозиция: подзадачи-черновики, вторая ждёт первую', async () => {
        const { launch, groups } = await setup();
        const epic = { ...TARGET, id: 'TASK-0142', path: 'tasks/TASK-0142.md' };
        const record = await run(launch, named(launch.forTask, 'decomposition'), epic);
        const drafts = record.changes;
        expect(drafts.map((c) => c.path)).toEqual([
            expect.stringMatching(/^tasks\/_drafts\/[0-9A-Z]{26}\.md$/),
            expect.stringMatching(/^tasks\/_drafts\/[0-9A-Z]{26}\.md$/),
        ]);
        expect(drafts.flatMap((c) => c.entries.map((e) => e.decision))).toEqual([
            'review',
            'review',
        ]);
        const [first, second] = [...drafts].sort((a, b) =>
            a.after.includes('Схема данных') ? -1 : b.after.includes('Схема данных') ? 1 : 0,
        );
        const ulid = first?.path.slice('tasks/_drafts/'.length, -'.md'.length);
        expect(second?.after).toContain(`blocked_by: [draft:${ulid}]`);
        expect(second?.after).toContain('parent: TASK-0142');
        expect((await launch.accept(record.id)).count).toBe(2);
        expect(groups[0]?.summary).toBe('agent(decomposition): TASK-0142');
    });

    it('сводки: документ дня на всём пространстве', async () => {
        const { launch, groups, memory } = await setup();
        const target = { kind: 'workspace' as const, date: '2026-11-10' };
        const record = await run(launch, named(launch.forWorkspace, 'digest'), target);
        const doc = record.changes[0];
        expect(doc?.path).toBe('docs/daily/2026-11-10.md');
        expect(doc?.before).toBeNull();
        expect(doc?.after).toContain('title: Сводка за 2026-11-10');
        expect(doc?.entries.map((e) => [e.action, e.decision])).toEqual([['doc.create', 'auto']]);
        expect((launch.launcher as DemoLauncher).lastJob?.prompt).toContain(
            'Сегодня 2026-11-10 (дата по Москве).',
        );
        expect((await launch.accept(record.id)).count).toBe(1);
        expect(groups[0]?.summary).toBe('agent(digest): workspace');
        expect(await memory.read('docs/daily/2026-11-10.md')).toContain('**В работе:**');
    });
});

describe('TauriLauncher', () => {
    it('передаёт имя, логин и инструменты; черновик и журнал — из Rust', async () => {
        saveWorkspaceConfig({
            path: '/w',
            host: 'gitlab.com',
            project: 'pixo/data',
            login: 'ivan-petrov',
            author: { name: 'Иван', email: 'i@example.com' },
        } as never);
        tauri.invoke.mockResolvedValue({
            output: {
                stdout: JSON.stringify({ structured_output: { summary: 'Готово.' } }),
                stderr: '',
                code: 0,
            },
            files: { 'tasks/TASK-1.md': 'x' },
            journal: [{ tool: 'update_task', path: 'tasks/TASK-1.md', decision: 'auto' }],
        });
        const { launch } = await setup();
        const agent = named(launch.forTask, 'triage');
        const result = await new TauriLauncher().launch('claude', {
            agent,
            target: TARGET,
            login: 'ivan-petrov',
            prompt: 'p',
            files: new Map(),
        });
        expect(tauri.invoke).toHaveBeenCalledWith(
            'agent_launch',
            expect.objectContaining({
                path: '/w',
                kind: 'claude',
                agent: 'triage',
                login: 'ivan-petrov',
                tools: agent.config.tools,
                timeoutSecs: 600,
            }),
        );
        expect(result.summary).toBe('Готово.');
        expect([...result.files.keys()]).toEqual(['tasks/TASK-1.md']);

        tauri.invoke.mockResolvedValue({
            output: { stdout: 'мусор', stderr: 'boom', code: 1 },
            files: {},
            journal: [],
        });
        await expect(
            new TauriLauncher().launch('claude', {
                agent,
                target: TARGET,
                login: 'x',
                prompt: 'p',
                files: new Map(),
            }),
        ).rejects.toThrow(/boom/);
        tauri.invoke.mockRejectedValue({ kind: 'other', message: 'Node не найден' });
        await expect(
            new TauriLauncher().launch('claude', {
                agent,
                target: TARGET,
                login: 'x',
                prompt: 'p',
                files: new Map(),
            }),
        ).rejects.toThrow('Node не найден');
    });
});
