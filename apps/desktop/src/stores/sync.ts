import {
    type CommitGroup,
    type FileChoices,
    type GitPort,
    SyncController,
    type SyncState,
    syncStatusText,
} from '@pixo/core';
import { formatReport, policyHook } from '@pixo/policy';
import { isTauri } from '@tauri-apps/api/core';
import { defineStore } from 'pinia';
import { computed, ref, shallowRef } from 'vue';

import { currentIdentity } from '../identity';
import { proposalBranch, propose } from '../import/propose';
import { DemoGit, demoScenario } from '../sync/demo-git';
import { TauriGit } from '../sync/tauri-git';
import { LAST_SYNC_KEY, loadWorkspaceConfig } from '../sync/workspace-config';

const CLIENT_VERSION = __APP_VERSION__;
/** Как часто обновлять «N минут назад». */
const TICK_MS = 30_000;
/** Уведомления сами закрываются через 10 секунд (по итогам пилота: висели бесконечно). */
export const NOTICES_TTL_MS = 10_000;

/** Откуда брать git: Tauri с подключённым пространством, демо в браузере или ничего. */
export function createGit(): GitPort | null {
    if (!isTauri()) return new DemoGit(demoScenario(window.location.search));
    const config = loadWorkspaceConfig();
    return config ? new TauriGit(config) : null;
}

/** Синхронизация пространства для интерфейса: состояние, текст статуса, ручной запуск. */
export const useSyncStore = defineStore('sync', () => {
    const state = ref<SyncState | null>(null);
    const now = ref(Date.now());
    const controller = shallowRef<SyncController | null>(null);
    let tick: ReturnType<typeof setInterval> | null = null;

    function start(git: GitPort | null = createGit()): void {
        controller.value?.dispose();
        if (!git) {
            state.value = null;
            return;
        }
        const saved = Number(window.localStorage.getItem(LAST_SYNC_KEY));
        const sync = new SyncController({
            git,
            clientVersion: CLIENT_VERSION,
            lastSyncedAt: Number.isFinite(saved) && saved > 0 ? saved : null,
            hooks: {
                // Локальный policy-check (M1): запрещённое не уходит, требующее утверждения — MR.
                beforePush: policyHook({
                    login: currentIdentity().login,
                    propose: async ({ files, report }) => {
                        const login = currentIdentity().login;
                        const mr = await propose({
                            branch: proposalBranch('proposal', login),
                            files,
                            message: `policy: proposal from ${login}`,
                            title: `На утверждение: ${files.length} файл(ов) от ${login}`,
                            description: formatReport(report),
                        });
                        return mr.url;
                    },
                    onProposal: (url, paths) =>
                        notify(`Изменение отправлено на утверждение: ${paths.join(', ')} — ${url}`),
                }),
            },
            onChange: (next) => {
                // Новые уведомления добавляются к ещё не закрытым — и тоже закрываются сами.
                if (next.notices.length > 0 && next.notices !== state.value?.notices) {
                    for (const text of next.notices) notify(text);
                }
                state.value = next;
                if (next.lastSyncedAt !== null)
                    window.localStorage.setItem(LAST_SYNC_KEY, String(next.lastSyncedAt));
            },
        });
        controller.value = sync;
        state.value = sync.state;
        void sync.refresh();
        if (tick === null) tick = setInterval(() => (now.value = Date.now()), TICK_MS);
    }

    const connected = computed(() => state.value !== null);
    const pending = computed(() => state.value?.pending ?? 0);
    const syncing = computed(() => state.value?.phase === 'syncing');
    const text = computed(() =>
        state.value ? syncStatusText(state.value, now.value) : 'Пространство не подключено',
    );

    async function sync(): Promise<void> {
        await controller.value?.sync();
        now.value = Date.now();
    }

    const conflicts = computed(() => state.value?.conflicts ?? []);

    /**
     * Уведомления интерфейса. Закрываются сами через {@linkcode NOTICES_TTL_MS} (по итогам
     * пилота: висели бесконечно) либо крестиком.
     */
    const notices = ref<{ id: number; text: string }[]>([]);
    let noticeId = 0;
    let noticeTimer: ReturnType<typeof setTimeout> | null = null;

    function scheduleDismiss(): void {
        if (noticeTimer !== null) clearTimeout(noticeTimer);
        noticeTimer = setTimeout(() => {
            noticeTimer = null;
            notices.value = [];
        }, NOTICES_TTL_MS);
    }

    /** Своё уведомление интерфейса (не из синхронизации). */
    function notify(text: string): void {
        noticeId += 1;
        notices.value = [...notices.value, { id: noticeId, text }];
        scheduleDismiss();
    }

    function dismissNotice(id: number): void {
        notices.value = notices.value.filter((notice) => notice.id !== id);
    }

    /** Решить конфликты и сразу синхронизировать. */
    async function resolve(choices: Record<string, FileChoices>): Promise<void> {
        await controller.value?.resolve(choices);
        now.value = Date.now();
    }

    /** Пересчитать счётчик неотправленных изменений. */
    async function refresh(): Promise<void> {
        await controller.value?.refresh();
    }

    /** Операция из нескольких файлов — одним коммитом при ближайшем коммите. */
    function group(value: CommitGroup): void {
        controller.value?.group(value);
    }

    function noteEdit(): void {
        controller.value?.noteEdit();
    }

    function setAutoSync(enabled: boolean): void {
        controller.value?.setAutoSync(enabled);
    }

    return {
        state,
        connected,
        pending,
        syncing,
        text,
        conflicts,
        notices,
        dismissNotice,
        notify,
        start,
        sync,
        resolve,
        refresh,
        noteEdit,
        group,
        setAutoSync,
    };
});
