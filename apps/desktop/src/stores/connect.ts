import { defineStore } from 'pinia';
import { computed, ref } from 'vue';

import {
    type ConnectApi,
    connectApi,
    type ConnectHost,
    type DeviceCode,
    type HostingProject,
    type HostingUser,
} from '../connect/api';
import { saveWorkspaceConfig } from '../sync/workspace-config';

export type ConnectStep = 'sign-in' | 'project' | 'cloning' | 'done';

/**
 * Первый запуск (M1, п. 1): вход в GitLab (OAuth device flow, если приложение зарегистрировано,
 * иначе — токен доступа), выбор репозитория данных, клон, запоминание пространства.
 */
export const useConnectStore = defineStore('connect', () => {
    let api: ConnectApi = connectApi;
    const baseUrl = ref('https://gitlab.com');
    const step = ref<ConnectStep>('sign-in');
    const oauth = ref(false);
    const device = ref<DeviceCode | null>(null);
    const user = ref<HostingUser | null>(null);
    const projects = ref<HostingProject[]>([]);
    const project = ref<HostingProject | null>(null);
    const folder = ref('');
    const busy = ref(false);
    const error = ref<string | null>(null);

    const host = computed<ConnectHost>(() => {
        const url = baseUrl.value.trim().replace(/\/+$/, '');
        return url && url !== 'https://gitlab.com'
            ? { kind: 'gitlab', baseUrl: url }
            : { kind: 'gitlab' };
    });

    function useApi(next: ConnectApi): void {
        api = next;
    }

    async function run<T>(job: () => Promise<T>): Promise<T | null> {
        busy.value = true;
        error.value = null;
        try {
            return await job();
        } catch (e) {
            error.value = e instanceof Error ? e.message : String(e);
            return null;
        } finally {
            busy.value = false;
        }
    }

    async function init(): Promise<void> {
        oauth.value = (await run(() => api.oauthAvailable(host.value))) ?? false;
        error.value = null;
    }

    async function signedIn(next: HostingUser): Promise<void> {
        user.value = next;
        step.value = 'project';
        await search('');
    }

    async function signInWithToken(token: string): Promise<void> {
        const next = await run(() => api.signInWithToken(host.value, token.trim()));
        if (next) await signedIn(next);
    }

    async function signInWithOauth(): Promise<void> {
        const code = await run(() => api.startDeviceFlow(host.value));
        if (!code) return;
        device.value = code;
        const ok = await run(() => api.waitDeviceFlow(code.userCode));
        device.value = null;
        if (ok === null) return;
        const next = await run(() => api.user(host.value));
        if (next) await signedIn(next);
    }

    async function search(text: string): Promise<void> {
        projects.value = (await run(() => api.projects(host.value, text))) ?? [];
    }

    async function choose(next: HostingProject): Promise<void> {
        project.value = next;
        folder.value =
            (await run(() => api.defaultFolder(next.path.split('/').at(-1) ?? next.name))) ?? '';
    }

    /** Клон и запоминание; `true` — пространство подключено, приложение можно перезагрузить. */
    async function connect(): Promise<boolean> {
        const chosen = project.value;
        const me = user.value;
        if (!chosen || !me || !folder.value.trim()) return false;
        step.value = 'cloning';
        const cloned = await run(() => api.clone(host.value, chosen.url, folder.value.trim()));
        if (cloned === null) {
            step.value = 'project';
            return false;
        }
        saveWorkspaceConfig({
            path: folder.value.trim(),
            host: host.value,
            author: { name: me.name, email: me.email },
            login: me.login,
        });
        step.value = 'done';
        return true;
    }

    return {
        baseUrl,
        step,
        oauth,
        device,
        user,
        projects,
        project,
        folder,
        busy,
        error,
        useApi,
        init,
        signInWithToken,
        signInWithOauth,
        search,
        choose,
        connect,
    };
});
