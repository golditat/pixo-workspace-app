import { isTauri } from '@tauri-apps/api/core';
import { relaunch } from '@tauri-apps/plugin-process';
import { check, type Update } from '@tauri-apps/plugin-updater';
import { defineStore } from 'pinia';
import { ref, shallowRef } from 'vue';

/** Как часто проверять обновления, пока приложение открыто. */
export const UPDATE_INTERVAL_MS = 6 * 60 * 60 * 1000;

/**
 * Пока обновления выключены: версию ставим вручную из релизов GitLab (см. README «Установка»).
 * Чтобы вернуть автообновление, достаточно выставить `true`.
 */
export const UPDATES_ENABLED = false;

export interface UpdaterApi {
    check: () => Promise<Update | null>;
    relaunch: () => Promise<void>;
}

/**
 * Автообновление (НФТ «Платформы»: Tauri updater): проверка при запуске и раз в 6 часов, установка
 * по кнопке и перезапуск. Файлы обновлений подписаны ключом проекта — чужое обновление не встанет.
 * Без сети или без опубликованной версии — тихо, без ошибок в интерфейсе.
 * Сейчас выключено (`UPDATES_ENABLED = false`) — пока релизы ставим вручную из GitLab.
 */
export const useUpdatesStore = defineStore('updates', () => {
    let api: UpdaterApi = { check, relaunch };
    const available = shallowRef<Update | null>(null);
    const progress = ref<number | null>(null);
    const error = ref<string | null>(null);
    let timer: ReturnType<typeof setInterval> | null = null;

    function useApi(next: UpdaterApi): void {
        api = next;
    }

    async function refresh(): Promise<void> {
        try {
            available.value = await api.check();
        } catch {
            // Нет сети или релиза ещё нет — попробуем в следующий раз.
        }
    }

    function start(): void {
        if (!UPDATES_ENABLED || !isTauri() || timer !== null) return;
        void refresh();
        timer = setInterval(() => void refresh(), UPDATE_INTERVAL_MS);
    }

    async function install(): Promise<void> {
        const update = available.value;
        if (!update) return;
        error.value = null;
        progress.value = 0;
        let total = 0;
        let done = 0;
        try {
            await update.downloadAndInstall((event) => {
                if (event.event === 'Started') total = event.data.contentLength ?? 0;
                if (event.event === 'Progress') {
                    done += event.data.chunkLength;
                    progress.value =
                        total > 0 ? Math.min(99, Math.round((done / total) * 100)) : null;
                }
                if (event.event === 'Finished') progress.value = 100;
            });
            await api.relaunch();
        } catch (e) {
            progress.value = null;
            error.value = `Не удалось обновить: ${e instanceof Error ? e.message : String(e)}`;
        }
    }

    function dismiss(): void {
        available.value = null;
    }

    return { available, progress, error, useApi, refresh, start, install, dismiss };
});
