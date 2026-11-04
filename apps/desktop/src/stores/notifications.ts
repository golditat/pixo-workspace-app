import {
    type AppNotification,
    collectNotifications,
    MAX_NOTIFICATIONS,
    mergeNotifications,
} from '@pixo/core';
import { defineStore } from 'pinia';
import { computed, ref } from 'vue';

import { currentIdentity } from '../identity';
import { useWorkspaceStore } from './workspace';

export const NOTIFICATIONS_KEY = 'pixo.notifications';
/** Первый запуск: сколько последних коммитов разобрать. */
const FIRST_SCAN = 100;
/** Обычный разбор после pull: больше — значит, давно не открывали; старое отбрасываем. */
const SCAN_LIMIT = 500;

interface Saved {
    /** Последний разобранный коммит. */
    seen: string | null;
    items: AppNotification[];
}

function storageKey(name: string): string {
    return `${NOTIFICATIONS_KEY}:${name}`;
}

function load(name: string): Saved {
    try {
        const raw = window.localStorage.getItem(storageKey(name));
        const value = raw ? (JSON.parse(raw) as Partial<Saved>) : {};
        return {
            seen: typeof value.seen === 'string' ? value.seen : null,
            items: Array.isArray(value.items) ? value.items : [],
        };
    } catch {
        return { seen: null, items: [] };
    }
}

/**
 * Уведомления в приложении (M9): после каждого pull разбираются коммиты с последнего просмотренного.
 * Список и «прочитано» хранятся только локально.
 */
export const useNotificationsStore = defineStore('notifications', () => {
    const workspace = useWorkspaceStore();
    const items = ref<AppNotification[]>([]);
    const seen = ref<string | null>(null);
    const loadedFor = ref<string | null>(null);
    const unread = computed(() => items.value.filter((n) => !n.read).length);

    function save(): void {
        if (loadedFor.value === null) return;
        const value: Saved = { seen: seen.value, items: items.value };
        window.localStorage.setItem(storageKey(loadedFor.value), JSON.stringify(value));
    }

    /** Разобрать новые коммиты. Вызывается после загрузки пространства и после синхронизации. */
    async function refresh(): Promise<void> {
        const port = workspace.port;
        if (!port) return;
        if (loadedFor.value !== port.name) {
            const saved = load(port.name);
            loadedFor.value = port.name;
            items.value = saved.items;
            seen.value = saved.seen;
        }
        const commits = await port.commitsSince(seen.value, seen.value ? SCAN_LIMIT : FIRST_SCAN);
        if (commits.length === 0) return;
        const incoming = await collectNotifications(
            commits,
            (commit, path) => port.readAtCommit(commit, path),
            currentIdentity(),
            workspace.statuses,
        );
        items.value = mergeNotifications(items.value, incoming, MAX_NOTIFICATIONS);
        seen.value = commits[0]?.commit ?? seen.value;
        save();
    }

    function markRead(id: string): void {
        items.value = items.value.map((n) => (n.id === id ? { ...n, read: true } : n));
        save();
    }

    function markAllRead(): void {
        items.value = items.value.map((n) => ({ ...n, read: true }));
        save();
    }

    return { items, unread, refresh, markRead, markAllRead };
});
