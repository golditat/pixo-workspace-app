import type { SearchResult } from '@pixo/search';
import { defineStore } from 'pinia';
import { ref, shallowRef, watch } from 'vue';

import { currentIdentity } from '../identity';
import { createSearchClient, type SearchClient } from '../search/client';
import { useWorkspaceStore } from './workspace';

/** Пауза после ввода перед поиском. */
const DEBOUNCE_MS = 80;

/**
 * Поиск Ctrl K (M5): индекс строится в воркере при первой загрузке пространства, дальше получает
 * только изменённые файлы — после правок и после каждой синхронизации (pull).
 */
export const useSearchStore = defineStore('search', () => {
    const workspace = useWorkspaceStore();
    const query = ref('');
    const result = shallowRef<SearchResult | null>(null);
    let client: SearchClient | null = null;
    let indexed = new Map<string, string>();

    watch(
        () => workspace.texts,
        (texts) => {
            if (texts.size === 0 && indexed.size === 0) return;
            if (!client) {
                client = createSearchClient();
                client.build(texts);
            } else {
                const changes = new Map<string, string | null>();
                for (const [path, text] of texts)
                    if (indexed.get(path) !== text) changes.set(path, text);
                for (const path of indexed.keys()) if (!texts.has(path)) changes.set(path, null);
                if (changes.size > 0) client.update(changes);
            }
            indexed = new Map(texts);
            if (query.value.trim()) void run();
        },
        { immediate: true },
    );

    let timer: ReturnType<typeof setTimeout> | null = null;
    let latest = 0;
    async function run(): Promise<void> {
        const text = query.value;
        if (!client || !text.trim()) {
            result.value = null;
            return;
        }
        latest += 1;
        const ticket = latest;
        const found = await client.search(text, {
            me: currentIdentity().login,
            statuses: workspace.statuses,
        });
        // Пока искали, человек дописал запрос — старый ответ не показываем.
        if (ticket === latest) result.value = found;
    }

    watch(query, () => {
        if (timer) clearTimeout(timer);
        timer = setTimeout(() => void run(), DEBOUNCE_MS);
    });

    function clear(): void {
        query.value = '';
        result.value = null;
    }

    return { query, result, clear };
});
