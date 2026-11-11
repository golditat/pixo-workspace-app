import { createPinia, setActivePinia } from 'pinia';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const tauri = vi.hoisted(() => ({ isTauri: vi.fn(() => false), invoke: vi.fn() }));
vi.mock('@tauri-apps/api/core', () => tauri);
vi.mock('@tauri-apps/plugin-updater', () => ({ check: vi.fn() }));
vi.mock('@tauri-apps/plugin-process', () => ({ relaunch: vi.fn() }));

import { UPDATE_INTERVAL_MS, useUpdatesStore } from '../src/stores/updates';

type Event =
    | { event: 'Started'; data: { contentLength?: number } }
    | { event: 'Progress'; data: { chunkLength: number } }
    | { event: 'Finished' };

function fakeUpdate(events: Event[], fail = false) {
    return {
        version: '0.2.0',
        downloadAndInstall: vi.fn((cb: (event: Event) => void) => {
            for (const event of events) cb(event);
            return fail ? Promise.reject(new Error('подпись не сошлась')) : Promise.resolve();
        }),
    };
}

beforeEach(() => {
    setActivePinia(createPinia());
    tauri.isTauri.mockReturnValue(false);
});

describe('автообновление', () => {
    it('в браузере не проверяет; в приложении — при запуске и раз в 6 часов', async () => {
        vi.useFakeTimers();
        const store = useUpdatesStore();
        const check = vi.fn(() => Promise.resolve(null));
        store.useApi({ check, relaunch: vi.fn() });
        store.start();
        expect(check).not.toHaveBeenCalled();
        tauri.isTauri.mockReturnValue(true);
        store.start();
        store.start();
        await vi.advanceTimersByTimeAsync(0);
        expect(check).toHaveBeenCalledTimes(1);
        await vi.advanceTimersByTimeAsync(UPDATE_INTERVAL_MS);
        expect(check).toHaveBeenCalledTimes(2);
        vi.useRealTimers();
    });

    it('нет сети — тихо; есть версия — установка с прогрессом и перезапуск', async () => {
        const store = useUpdatesStore();
        const relaunch = vi.fn(() => Promise.resolve());
        store.useApi({ check: () => Promise.reject(new Error('offline')), relaunch });
        await store.refresh();
        expect(store.available).toBeNull();
        await store.install();
        expect(relaunch).not.toHaveBeenCalled();

        const update = fakeUpdate([
            { event: 'Started', data: { contentLength: 200 } },
            { event: 'Progress', data: { chunkLength: 100 } },
        ]);
        store.useApi({ check: () => Promise.resolve(update as never), relaunch });
        await store.refresh();
        expect(store.available?.version).toBe('0.2.0');
        const install = store.install();
        expect(store.progress).toBe(50);
        await install;
        expect(relaunch).toHaveBeenCalled();

        const unknownSize = fakeUpdate([
            { event: 'Started', data: {} },
            { event: 'Progress', data: { chunkLength: 5 } },
            { event: 'Finished' },
        ]);
        store.useApi({ check: () => Promise.resolve(unknownSize as never), relaunch });
        await store.refresh();
        await store.install();
        expect(store.progress).toBe(100);
    });

    it('ошибка установки — понятное сообщение; «закрыть» прячет баннер', async () => {
        const store = useUpdatesStore();
        store.useApi({
            check: () => Promise.resolve(fakeUpdate([], true) as never),
            relaunch: vi.fn(),
        });
        await store.refresh();
        await store.install();
        expect(store.error).toBe('Не удалось обновить: подпись не сошлась');
        expect(store.progress).toBeNull();
        store.dismiss();
        expect(store.available).toBeNull();
    });
});
