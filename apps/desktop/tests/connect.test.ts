import { createPinia, setActivePinia } from 'pinia';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const tauri = vi.hoisted(() => ({ isTauri: vi.fn(() => true), invoke: vi.fn() }));
vi.mock('@tauri-apps/api/core', () => tauri);
vi.mock('@tauri-apps/api/path', () => ({
    appDataDir: () => Promise.resolve('/data'),
    join: (...parts: string[]) => Promise.resolve(parts.join('/')),
}));

import { type ConnectApi, connectApi } from '../src/connect/api';
import { useConnectStore } from '../src/stores/connect';
import { loadWorkspaceConfig } from '../src/sync/workspace-config';

const USER = { login: 'margarita-p', name: 'Маргарита П.', email: 'm@pixo.example' };
const PROJECT = {
    path: 'pixo_pro/knowledge',
    name: 'knowledge',
    url: 'https://gitlab.com/pixo_pro/knowledge.git',
};

function api(overrides: Partial<ConnectApi> = {}): ConnectApi {
    return {
        oauthAvailable: vi.fn(() => Promise.resolve(true)),
        signInWithToken: vi.fn(() => Promise.resolve(USER)),
        startDeviceFlow: vi.fn(() =>
            Promise.resolve({
                userCode: 'ABCD-EFGH',
                verificationUri: 'https://gitlab.com/oauth/device',
                verificationUriComplete: null,
            }),
        ),
        waitDeviceFlow: vi.fn(() => Promise.resolve('gitlab.com')),
        user: vi.fn(() => Promise.resolve(USER)),
        projects: vi.fn(() => Promise.resolve([PROJECT])),
        clone: vi.fn(() => Promise.resolve({})),
        defaultFolder: (name: string) => Promise.resolve(`/data/workspaces/${name}`),
        ...overrides,
    };
}

beforeEach(() => {
    setActivePinia(createPinia());
    window.localStorage.clear();
    tauri.invoke.mockReset();
});

describe('первый запуск', () => {
    it('OAuth: код, ожидание, пользователь, проект, клон, настройки', async () => {
        const store = useConnectStore();
        const fake = api();
        store.useApi(fake);
        await store.init();
        expect(store.oauth).toBe(true);
        await store.signInWithOauth();
        expect(fake.waitDeviceFlow).toHaveBeenCalledWith('ABCD-EFGH');
        expect(store.step).toBe('project');
        expect(store.projects).toEqual([PROJECT]);
        await store.choose(PROJECT);
        expect(store.folder).toBe('/data/workspaces/knowledge');
        expect(await store.connect()).toBe(true);
        expect(store.step).toBe('done');
        expect(loadWorkspaceConfig()).toEqual({
            path: '/data/workspaces/knowledge',
            host: { kind: 'gitlab' },
            author: { name: 'Маргарита П.', email: 'm@pixo.example' },
            login: 'margarita-p',
        });
    });

    it('ошибки: вход, ожидание, клон — человек остаётся на шаге', async () => {
        const store = useConnectStore();
        store.useApi(
            api({
                oauthAvailable: () => Promise.reject(new Error('x')),
                signInWithToken: () => Promise.reject(new Error('401')),
            }),
        );
        await store.init();
        expect(store.oauth).toBe(false);
        expect(store.error).toBeNull();
        await store.signInWithToken('плохой');
        expect(store.error).toBe('401');
        expect(store.step).toBe('sign-in');

        store.useApi(api({ startDeviceFlow: () => Promise.reject(new Error('нет client_id')) }));
        await store.signInWithOauth();
        expect(store.error).toBe('нет client_id');
        store.useApi(api({ waitDeviceFlow: () => Promise.reject(new Error('Код входа истёк')) }));
        await store.signInWithOauth();
        expect(store.device).toBeNull();
        expect(store.step).toBe('sign-in');

        store.useApi(api({ clone: () => Promise.reject(new Error('Нет сети')) }));
        await store.signInWithToken('glpat');
        expect(await store.connect()).toBe(false);
        await store.choose(PROJECT);
        expect(await store.connect()).toBe(false);
        expect(store.step).toBe('project');
        expect(store.error).toBe('Нет сети');
        expect(loadWorkspaceConfig()).toBeNull();
    });

    it('свой GitLab — адрес без слеша; команды Rust вызываются с хостом', async () => {
        const store = useConnectStore();
        store.baseUrl = 'https://gitlab.pixo.example/';
        tauri.invoke.mockResolvedValue(false);
        await store.init();
        expect(tauri.invoke).toHaveBeenCalledWith('auth_oauth_available', {
            host: { kind: 'gitlab', baseUrl: 'https://gitlab.pixo.example' },
        });
        tauri.invoke.mockResolvedValue([]);
        await connectApi.projects({ kind: 'gitlab' }, 'kn');
        expect(tauri.invoke).toHaveBeenLastCalledWith('hosting_projects', {
            host: { kind: 'gitlab' },
            search: 'kn',
        });
        expect(await connectApi.defaultFolder('knowledge')).toBe('/data/workspaces/knowledge');
    });
});
