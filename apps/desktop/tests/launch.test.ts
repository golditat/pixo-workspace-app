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

describe('запуск агента из приложения', () => {
    it('агенты для задачи; черновик — без записи; «Применить» — один коммит с Agent:', async () => {
        const { memory, workspace, groups, launch } = await setup();
        expect(launch.forTask.map((a) => a.name)).toEqual(['decomposition', 'statuses', 'triage']);
        expect(launch.forWorkspace.map((a) => a.name)).toEqual(['digest', 'triage']);
        const triage = launch.forTask.find((a) => a.name === 'triage');
        if (!triage) throw new Error('нет триажа');
        const before = memory.read('tasks/TASK-0147.md');

        expect(await launch.start(triage, TARGET)).toBeNull();
        const proposal = launch.proposal;
        expect(proposal?.changes.map((c) => c.path)).toEqual([
            expect.stringMatching(/^comments\/TASK-0147\/\d{8}T\d{6}Z-agent-triage\.md$/),
            'tasks/TASK-0147.md',
        ]);
        const task = proposal?.changes[1];
        expect(task?.after).toContain('tags: [безопасная-сделка, акт]');
        expect(task?.entries.map((e) => [e.action, e.decision])).toEqual([
            ['task.update.tags', 'auto'],
            ['task.update.epic', 'review'],
        ]);
        // Рабочая копия не тронута, пока не применили.
        expect(await memory.read('tasks/TASK-0147.md')).toBe(await before);
        expect(memory.writes.size).toBe(0);
        const prompt = (launch.launcher as DemoLauncher).lastJob?.prompt ?? '';
        expect(prompt).toContain('## Инструкция агента (agents/triage.md)');
        expect(prompt).toContain('на задаче TASK-0147 «Таймер автоприёмки акта»');
        expect((launch.launcher as DemoLauncher).lastJob?.login).toBe('margarita-p');

        expect(await launch.apply()).toBe(2);
        expect(launch.proposal).toBeNull();
        expect(await memory.read('tasks/TASK-0147.md')).toContain('акт]');
        expect(groups).toHaveLength(1);
        expect(groups[0]).toMatchObject({
            summary: 'agent(triage): TASK-0147',
            extra: { trailers: [['Agent', 'triage']] },
        });
        expect(groups[0]?.extra?.body).toContain('- Задача про подписание акта');
        expect(workspace.texts.get('tasks/TASK-0147.md')).toContain('акт]');
    });

    it('«Отменить» — без следа; повторный запуск, пока работает, — отказ', async () => {
        const { memory, groups, launch } = await setup();
        const triage = named(launch.forTask, 'triage');
        const pending = launch.start(triage, TARGET);
        expect(await launch.start(triage, TARGET)).toMatch(/уже работает/);
        expect(await pending).toBeNull();
        launch.discard();
        expect(launch.proposal).toBeNull();
        expect(memory.writes.size).toBe(0);
        expect(groups).toEqual([]);
        expect(await launch.apply()).toBe(0);
    });

    it('без изменений и без агента; ошибка запуска — текст', async () => {
        const { launch } = await setup();
        const decomposition = named(launch.forTask, 'decomposition');
        // Нет записи для агента — только чтение.
        const saved = DEMO_REPLAYS.decomposition;
        delete DEMO_REPLAYS.decomposition;
        try {
            expect(await launch.start(decomposition, TARGET)).toBeNull();
        } finally {
            DEMO_REPLAYS.decomposition = saved!;
        }
        expect(launch.proposal?.changes).toEqual([]);
        expect(launch.proposal?.summary).toBe('Демо-запуск: менять нечего.');
        launch.launcher = {
            launch: async () => {
                throw new Error('упал');
            },
        };
        expect(await launch.start(decomposition, TARGET)).toBe(
            'Агент декомпозиции (Claude Code): упал',
        );
        useAgentStore().installed = [];
        expect(await launch.start(decomposition, TARGET)).toMatch(/Не найден локальный агент/);
    });
});

describe('встроенные агенты (P-34), демо-запуск', () => {
    it('статусы: перевод и комментарий о причине', async () => {
        const { launch } = await setup();
        expect(await launch.start(named(launch.forTask, 'statuses'), TARGET)).toBeNull();
        const task = launch.proposal?.changes.find((c) => c.path === 'tasks/TASK-0147.md');
        expect(task?.after).toContain('status: in-review');
        expect(task?.entries.map((e) => [e.action, e.decision])).toEqual([
            ['task.update.status', 'auto'],
        ]);
        expect(launch.proposal?.changes).toHaveLength(2);
    });

    it('декомпозиция: подзадачи-черновики, вторая ждёт первую', async () => {
        const { launch, groups } = await setup();
        const epic = { ...TARGET, id: 'TASK-0142', path: 'tasks/TASK-0142.md' };
        expect(await launch.start(named(launch.forTask, 'decomposition'), epic)).toBeNull();
        const drafts = launch.proposal?.changes ?? [];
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
        expect(await launch.apply()).toBe(2);
        expect(groups[0]?.summary).toBe('agent(decomposition): TASK-0142');
    });

    it('сводки: документ дня на всём пространстве', async () => {
        const { launch, groups, memory } = await setup();
        const target = { kind: 'workspace' as const, date: '2026-11-10' };
        expect(await launch.start(named(launch.forWorkspace, 'digest'), target)).toBeNull();
        const doc = launch.proposal?.changes[0];
        expect(doc?.path).toBe('docs/daily/2026-11-10.md');
        expect(doc?.before).toBeNull();
        expect(doc?.after).toContain('title: Сводка за 2026-11-10');
        expect(doc?.entries.map((e) => [e.action, e.decision])).toEqual([['doc.create', 'auto']]);
        expect((launch.launcher as DemoLauncher).lastJob?.prompt).toContain(
            'Сегодня 2026-11-10 (дата по Москве).',
        );
        expect(await launch.apply()).toBe(1);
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
