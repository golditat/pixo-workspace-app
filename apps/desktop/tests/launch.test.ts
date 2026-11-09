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
import { TauriLauncher } from '../src/agent/launch';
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
        expect(launch.forTask.map((a) => a.name)).toEqual(['decomposition', 'triage']);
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
        const triage = launch.forTask[1];
        if (!triage) throw new Error('нет агента');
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
        const decomposition = launch.forTask[0];
        if (!decomposition) throw new Error('нет агента');
        // Нет записи для декомпозиции — только чтение.
        expect(await launch.start(decomposition, TARGET)).toBeNull();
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
        const agent = launch.forTask[1];
        if (!agent) throw new Error('нет агента');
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
