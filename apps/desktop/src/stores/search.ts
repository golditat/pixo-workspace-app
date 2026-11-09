import type { Fragment, SearchResult } from '@pixo/search';
import { isTauri } from '@tauri-apps/api/core';
import { defineStore } from 'pinia';
import { ref, shallowRef, watch } from 'vue';

import { currentIdentity } from '../identity';
import { createSearchClient, type SearchClient } from '../search/client';
import type { SemanticStatus } from '../search/protocol';
import { useWorkspaceStore } from './workspace';

/** Пауза после ввода перед поиском. */
const DEBOUNCE_MS = 80;

/**
 * Смысловой поиск включён в приложении, если `ai.embeddings` в workspace.yml не `off`; в веб-сборке
 * (dev, e2e) — только с `?semantic=1`, чтобы тесты не качали модель на 140 МБ.
 */
export function semanticWanted(embeddings: 'local' | 'off' = 'local'): boolean {
    if (embeddings === 'off') return false;
    return isTauri() || new URLSearchParams(globalThis.location?.search ?? '').has('semantic');
}

/**
 * Поиск Ctrl K (M5): индекс строится в воркере при первой загрузке пространства, дальше получает
 * только изменённые файлы — после правок и после каждой синхронизации (pull). Модель смыслового
 * поиска качается в фоне; до её готовности — полнотекст.
 */
export const useSearchStore = defineStore('search', () => {
    const workspace = useWorkspaceStore();
    const query = ref('');
    const result = shallowRef<SearchResult | null>(null);
    const semantic = ref<SemanticStatus>({ state: 'off' });
    let client: SearchClient | null = null;
    let indexed = new Map<string, string>();

    watch(
        () => workspace.texts,
        (texts) => {
            if (texts.size === 0 && indexed.size === 0) return;
            if (!client) {
                client = createSearchClient();
                client.onStatus((status) => {
                    semantic.value = status;
                });
                client.setAiIgnore(workspace.aiIgnore);
                client.build(texts);
                client.setSemantic(semanticWanted(workspace.ai.embeddings));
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

    // workspace.yml и .aiignore читаются позже текстов и меняются после pull.
    watch(
        () => workspace.aiIgnore,
        (text) => client?.setAiIgnore(text),
    );
    watch(
        () => workspace.ai.embeddings,
        (embeddings) => client?.setSemantic(semanticWanted(embeddings)),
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

    watch(
        () => workspace.aiIgnore,
        (text) => client?.setAiIgnore(text),
    );

    watch(query, () => {
        if (timer) clearTimeout(timer);
        timer = setTimeout(() => void run(), DEBOUNCE_MS);
    });

    /** Фрагменты для «Спросить»: до первой загрузки пространства — пусто. */
    function retrieve(text: string): Promise<Fragment[]> {
        if (!client) return Promise.resolve([]);
        return client.retrieve(text, { me: currentIdentity().login, statuses: workspace.statuses });
    }

    function clear(): void {
        query.value = '';
        result.value = null;
    }

    return { query, result, semantic, clear, retrieve };
});
