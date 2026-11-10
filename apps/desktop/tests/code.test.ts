/* eslint-disable @typescript-eslint/require-await -- выдуманные асинхронные реализации интерфейсов */
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import type { CodeEvent, CommitGroup } from '@pixo/core';
import { flushPromises } from '@vue/test-utils';
import { createPinia, setActivePinia } from 'pinia';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const tauri = vi.hoisted(() => ({ isTauri: vi.fn(() => false), invoke: vi.fn() }));
vi.mock('@tauri-apps/api/core', () => tauri);

import { GitlabCode, gitlabEvents } from '../src/code/hosting';
import { MemoryWorkspace } from '../src/files/workspace-port';
import { CODE_TTL, useCodeStore } from '../src/stores/code';
import { useTaskStore } from '../src/stores/task';
import { useWorkspaceStore } from '../src/stores/workspace';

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

const mr = (task: string, state: CodeEvent['state'], ref = '!77'): CodeEvent => ({
    kind: 'mr',
    repo: 'pixo/pixo-frontend',
    ref,
    title: `${task}: правка`,
    url: `https://gitlab.example/mr/${ref.slice(1)}`,
    state,
    author: 'margarita-p',
    time: Date.parse('2026-11-10T10:00:00Z'),
    tasks: [task],
});

beforeEach(() => {
    window.localStorage.clear();
    setActivePinia(createPinia());
});

async function setup(files = demoFiles(), events: CodeEvent[] = []) {
    const memory = new MemoryWorkspace(files);
    const workspace = useWorkspaceStore();
    await workspace.load(memory);
    const groups: CommitGroup[] = [];
    workspace.onGroup = (group) => groups.push(group);
    const code = useCodeStore();
    let calls = 0;
    code.hosting = {
        events: async (repos) => {
            calls += 1;
            expect(repos).toEqual(['pixo/pixo-backend', 'pixo/pixo-frontend']);
            return events;
        },
    };
    await flushPromises();
    return { memory, workspace, code, groups, calls: () => calls };
}

describe('кодовые репозитории (P-37)', () => {
    it('правило статусов — только мои задачи, одним коммитом с Rule:, без повтора', async () => {
        const { code, groups, memory, calls } = await setup(undefined, [
            mr('TASK-0144', 'merged'),
            mr('TASK-0161', 'open', '!412'),
        ]);
        const moves = await code.refresh(true, 1_000_000);
        expect(moves).toEqual([
            {
                id: 'TASK-0144',
                path: 'tasks/TASK-0144.md',
                from: 'in-review',
                to: 'done',
                reason: 'MR !77 в pixo-frontend смёржен',
            },
        ]);
        expect(await memory.read('tasks/TASK-0144.md')).toContain('status: done');
        expect(await memory.read('tasks/TASK-0161.md')).toContain('status: in-progress');
        expect(groups).toEqual([
            {
                paths: ['tasks/TASK-0144.md'],
                summary: 'tasks: status from git (1)',
                extra: {
                    body: '- TASK-0144: in-review → done — MR !77 в pixo-frontend смёржен',
                    trailers: [['Rule', 'git-status']],
                },
            },
        ]);
        expect(code.forTask('TASK-0161').map((e) => e.ref)).toEqual(['!412']);
        // Кэш 5 минут: без force — без запроса; потом — запрос, но перевод уже был.
        expect(await code.refresh(false, 1_000_000 + CODE_TTL - 1)).toEqual([]);
        expect(calls()).toBe(1);
        expect(await code.refresh(false, 1_000_000 + CODE_TTL)).toEqual([]);
        expect(calls()).toBe(2);
        expect(groups).toHaveLength(1);
    });

    it('задачу, которую ждут, правило не закрывает', async () => {
        const files = demoFiles();
        files['tasks/TASK-0139.md'] = files['tasks/TASK-0139.md']!.replace(
            /assignee: [a-z-]+/,
            'assignee: margarita-p',
        );
        const { code, groups } = await setup(files, [mr('TASK-0139', 'merged')]);
        expect(await code.refresh(true)).toEqual([]);
        expect(groups).toEqual([]);
    });

    it('нет code_repos — запросов нет; карточка: плашка MR, команда ветки, событие в ленте', async () => {
        const files = demoFiles();
        files['workspace.yml'] = files['workspace.yml']!.replace(/ {2}code_repos: .*\n/, '');
        const empty = await setup(files);
        expect(await empty.code.refresh(true)).toEqual([]);
        expect(empty.calls()).toBe(0);

        setActivePinia(createPinia());
        const { code, workspace } = await setup(undefined, [mr('TASK-0161', 'open', '!412')]);
        await code.refresh(true);
        workspace.select('tasks/TASK-0161.md');
        await flushPromises();
        const task = useTaskStore();
        expect(task.code).toEqual({
            chip: { text: 'MR !412 · открыт', url: 'https://gitlab.example/mr/412' },
            branch: 'git checkout -b feature/TASK-0161-oshibka-okrugleniya-kopeek-v-akte',
        });
        expect(task.activity.find((a) => a.kind === 'code')).toMatchObject({
            name: 'margarita-p',
            text: 'открыл MR !412 в pixo-frontend: «TASK-0161: правка»',
            url: 'https://gitlab.example/mr/412',
        });
    });
});

describe('GitLab', () => {
    it('ветки, MR и коммиты с номером задачи; без номера — пропуск', () => {
        const events = gitlabEvents('pixo/pixo-backend', 'TASK', {
            branches: [
                {
                    name: 'feature/TASK-142-sbp',
                    web_url: 'https://g/b',
                    commit: { author_name: 'Иван', committed_date: '2026-11-10T10:00:00Z' },
                },
                { name: 'main' },
            ],
            mrs: [
                {
                    iid: 9,
                    title: 'Выплаты',
                    description: 'Закрывает TASK-0139',
                    source_branch: 'fix',
                    state: 'merged',
                    web_url: 'https://g/mr/9',
                    updated_at: '2026-11-10T11:00:00Z',
                    author: { username: 'ivan-petrov' },
                },
                {
                    iid: 10,
                    title: 'Без задачи',
                    source_branch: 'x',
                    state: 'opened',
                    web_url: 'https://g/mr/10',
                    updated_at: '2026-11-10T11:00:00Z',
                },
            ],
            commits: [
                {
                    short_id: 'abc1234',
                    title: 'fix',
                    message: 'fix\n\nTASK-0142 копейки',
                    author_name: 'Мария',
                    committed_date: 'не дата',
                },
            ],
        });
        expect(events.map((e) => [e.kind, e.ref, e.state, e.tasks, e.time])).toEqual([
            [
                'branch',
                'feature/TASK-142-sbp',
                null,
                ['TASK-0142'],
                Date.parse('2026-11-10T10:00:00Z'),
            ],
            ['mr', '!9', 'merged', ['TASK-0139'], Date.parse('2026-11-10T11:00:00Z')],
            ['commit', 'abc1234', null, ['TASK-0142'], 0],
        ]);
    });

    it('запросы через hosting_api: только GET, недоступный репозиторий не мешает', async () => {
        tauri.invoke.mockImplementation(async (_cmd: string, args: { endpoint: string }) => {
            expect(args).toMatchObject({ method: 'GET', path: '/w' });
            if (args.endpoint.startsWith('/projects/pixo%2Fclosed')) throw new Error('403');
            if (args.endpoint.includes('/merge_requests'))
                return [
                    {
                        iid: 1,
                        title: 'TASK-0001',
                        source_branch: 'b',
                        state: 'opened',
                        web_url: 'u',
                        updated_at: '2026-11-10T10:00:00Z',
                    },
                ];
            return [];
        });
        const events = await new GitlabCode('/w', { kind: 'gitlab' }).events(
            ['pixo/open', 'pixo/closed'],
            'TASK',
            Date.parse('2026-11-11T00:00:00Z'),
        );
        expect(events.map((e) => [e.repo, e.ref])).toEqual([['pixo/open', '!1']]);
        const endpoints = tauri.invoke.mock.calls.map(
            (c) => (c[1] as { endpoint: string }).endpoint,
        );
        expect(endpoints).toContain(
            '/projects/pixo%2Fopen/repository/commits?per_page=100&since=2026-10-12T00%3A00%3A00.000Z',
        );
    });
});
