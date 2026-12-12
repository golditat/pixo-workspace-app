import { OfflineError, type SyncState } from '@pixo/core';
import { flushPromises, mount } from '@vue/test-utils';
import { createPinia, setActivePinia } from 'pinia';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const tauri = vi.hoisted(() => ({ isTauri: vi.fn(() => false), invoke: vi.fn() }));
vi.mock('@tauri-apps/api/core', () => tauri);

import AppHeader from '../src/layout/AppHeader.vue';
import { createGit, useSyncStore } from '../src/stores/sync';
import { DemoGit, demoScenario } from '../src/sync/demo-git';
import { TauriGit } from '../src/sync/tauri-git';
import {
    LAST_SYNC_KEY,
    loadWorkspaceConfig,
    WORKSPACE_KEY,
    type WorkspaceConfig,
} from '../src/sync/workspace-config';

const config: WorkspaceConfig = {
    path: '/Users/demo/pixo',
    host: { kind: 'gitlab' },
    author: { name: 'Мария Смирнова', email: 'maria@example.com' },
};

beforeEach(() => {
    setActivePinia(createPinia());
    window.localStorage.clear();
    tauri.isTauri.mockReturnValue(false);
    tauri.invoke.mockReset();
});

describe('store синхронизации', () => {
    it('демо-git: две правки → синхронизация → «только что», счётчик обнулён', async () => {
        const store = useSyncStore();
        const git = new DemoGit();
        store.start(git);
        await flushPromises();
        expect(store.connected).toBe(true);
        expect(store.pending).toBe(2);
        expect(store.text).toBe('Ещё не синхронизировано');

        await store.sync();
        expect(store.pending).toBe(0);
        expect(store.text).toBe('Синхронизировано только что');
        expect(git.log).toEqual([
            'docs: edit payouts/sbp-spec',
            'task(TASK-0142): status todo → in-progress, body',
        ]);
        expect(Number(window.localStorage.getItem(LAST_SYNC_KEY))).toBeGreaterThan(0);

        // Время последней синхронизации переживает перезапуск.
        setActivePinia(createPinia());
        const again = useSyncStore();
        again.start(new DemoGit());
        expect(again.text).toBe('Синхронизировано только что');
        again.noteEdit();
        again.setAutoSync(true);
        again.setAutoSync(false);
    });

    it('без сети: «работаем локально», правки в локальных коммитах', async () => {
        const store = useSyncStore();
        store.start(new DemoGit('offline'));
        await store.sync();
        expect(store.text).toBe('Нет сети — работаем локально');
        expect(store.pending).toBe(2);
        expect((store.state as SyncState).phase).toBe('offline');
    });

    it('конфликт: что решить, решение, синхронизация', async () => {
        const store = useSyncStore();
        const git = new DemoGit('conflict');
        store.start(git);
        await store.sync();
        expect(store.text).toBe('Конфликт в 1 файле — нужно решение');
        expect(store.conflicts).toHaveLength(1);
        expect(store.conflicts[0]).toMatchObject({
            path: 'tasks/TASK-0142.md',
            fields: [{ path: 'status', ours: 'in-progress', theirs: 'in-review' }],
            body: [{ index: 0 }],
        });
        await store.resolve({
            'tasks/TASK-0142.md': { fields: { status: 'theirs' }, body: { 0: 'ours' } },
        });
        expect(store.conflicts).toEqual([]);
        expect(store.text).toBe('Синхронизировано только что');
        const text = git.file('tasks/TASK-0142.md') ?? '';
        // Исполнитель слился сам, статус — их, описание — наше.
        expect(text).toContain('assignee: alexey-k');
        expect(text).toContain('status: in-review');
        expect(text).toContain('через СБП');
    });

    it('без пространства — не подключено, синхронизация ничего не делает', async () => {
        const store = useSyncStore();
        store.start(null);
        expect(store.connected).toBe(false);
        expect(store.text).toBe('Пространство не подключено');
        await store.sync();
        store.noteEdit();
        expect(store.pending).toBe(0);
    });
});

describe('уведомления о номерах', () => {
    it('копятся и закрываются по одному', async () => {
        const store = useSyncStore();
        const git = new DemoGit();
        await git.writeWork(
            'tasks/_drafts/01JBV4Q8R6KX2M9T3W5Y7Z0A1C.md',
            '---\nid: null\ntitle: Новая\n---\n',
        );
        store.start(git);
        await store.sync();
        expect(store.notices.map((n) => n.text)).toEqual(['Новая задача получила номер TASK-0143']);
        store.dismissNotice(store.notices[0]?.id ?? 0);
        expect(store.notices).toEqual([]);
    });
});

describe('откуда берётся git', () => {
    it('в браузере — демо со сценарием из адреса', () => {
        expect(createGit()).toBeInstanceOf(DemoGit);
        expect(demoScenario('?sync=offline')).toBe('offline');
        expect(demoScenario('?sync=conflict')).toBe('conflict');
        expect(demoScenario('?sync=другое')).toBe('ok');
    });

    it('в Tauri — команды Rust, если пространство подключено', () => {
        tauri.isTauri.mockReturnValue(true);
        expect(createGit()).toBeNull();
        window.localStorage.setItem(WORKSPACE_KEY, JSON.stringify(config));
        expect(createGit()).toBeInstanceOf(TauriGit);
    });

    it('настройки пространства: битые и неполные — не подключено', () => {
        const storage = (value: string | null) => ({ getItem: () => value });
        expect(loadWorkspaceConfig(storage(null))).toBeNull();
        expect(loadWorkspaceConfig(storage('{не json'))).toBeNull();
        expect(loadWorkspaceConfig(storage('{"path":"/x"}'))).toBeNull();
        expect(loadWorkspaceConfig(storage(JSON.stringify(config)))).toEqual(config);
    });
});

describe('TauriGit', () => {
    it('передаёт путь, хостинг и автора в команды Rust', async () => {
        const git = new TauriGit(config);
        tauri.invoke.mockResolvedValue([]);
        await git.changes();
        await git.readHead('tasks/TASK-0142.md');
        await git.readWork('tasks/TASK-0142.md');
        await git.commit(['tasks/TASK-0142.md'], 'task(TASK-0142): edit');
        await git.status();
        await git.fetch();
        await git.rebase();
        await git.rebase({ 'tasks/TASK-0142.md': 'x', 'a.md': null });
        await git.readAt('base', 'tasks/TASK-0142.md');
        await git.push();
        expect(tauri.invoke.mock.calls).toEqual([
            ['repo_changes', { path: config.path }],
            ['repo_read_head', { path: config.path, file: 'tasks/TASK-0142.md' }],
            ['repo_read_work', { path: config.path, file: 'tasks/TASK-0142.md' }],
            [
                'repo_commit_paths',
                {
                    path: config.path,
                    files: ['tasks/TASK-0142.md'],
                    message: 'task(TASK-0142): edit',
                    authorName: 'Мария Смирнова',
                    authorEmail: 'maria@example.com',
                },
            ],
            ['repo_status', { path: config.path }],
            ['repo_fetch', { path: config.path, host: config.host }],
            [
                'repo_rebase',
                {
                    path: config.path,
                    authorName: 'Мария Смирнова',
                    authorEmail: 'maria@example.com',
                    resolutions: null,
                },
            ],
            [
                'repo_rebase',
                {
                    path: config.path,
                    authorName: 'Мария Смирнова',
                    authorEmail: 'maria@example.com',
                    resolutions: { 'tasks/TASK-0142.md': 'x', 'a.md': null },
                },
            ],
            ['repo_read_at', { path: config.path, revision: 'base', file: 'tasks/TASK-0142.md' }],
            ['repo_push', { path: config.path, host: config.host }],
        ]);
    });

    it('«нет сети» из Rust — OfflineError, остальное — Error с текстом', async () => {
        const git = new TauriGit(config);
        tauri.invoke.mockRejectedValueOnce({
            kind: 'offline',
            message: 'Нет сети: connection refused',
        });
        await expect(git.fetch()).rejects.toBeInstanceOf(OfflineError);
        tauri.invoke.mockRejectedValueOnce({ kind: 'git', message: 'git: bad object' });
        await expect(git.fetch()).rejects.toThrow('git: bad object');
        tauri.invoke.mockRejectedValueOnce('строка');
        await expect(git.push()).rejects.toThrow('строка');
        tauri.invoke.mockRejectedValueOnce(new Error('сбой'));
        await expect(git.push()).rejects.toThrow('сбой');
    });
});

describe('AppHeader: статус синхронизации', () => {
    it.each([
        ['ok', 'Синхронизировано 2 минуты назад'],
        ['offline', 'Нет сети — работаем локально'],
        ['problem', 'Конфликт в 1 файле — нужно решение'],
    ] as const)('%s', (tone, text) => {
        const header = mount(AppHeader, {
            props: { syncStatus: text, syncTone: tone, pendingChanges: 3 },
        });
        const status = header.get('[role="status"]');
        expect(status.text()).toBe(text);
        expect(status.classes()).toContain(`app-header__status--${tone}`);
        expect(status.find('svg').exists()).toBe(true);
    });

    it('во время синхронизации кнопка занята, без пространства — выключена', async () => {
        const busy = mount(AppHeader, { props: { syncStatus: 'Синхронизация…', syncing: true } });
        expect(busy.get('button').attributes('aria-busy')).toBe('true');
        expect(busy.get('[role="status"]').find('svg').exists()).toBe(false);

        const never = mount(AppHeader, {
            props: { syncStatus: 'Ещё не синхронизировано', syncTone: 'none' },
        });
        expect(never.get('[role="status"]').find('svg').exists()).toBe(false);

        const off = mount(AppHeader, { props: { syncDisabled: true } });
        expect(off.get('button').attributes('disabled')).toBeDefined();
        expect(off.find('[role="status"]').exists()).toBe(false);
        await off.get('button').trigger('click');
        expect(off.emitted('sync')).toBeUndefined();
    });
});
