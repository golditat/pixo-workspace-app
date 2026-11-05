/// <reference lib="webworker" />
import { SearchIndex } from '@pixo/search';

import { SemanticEngine } from './engine';
import { modelCache, openSemanticDb, vectorCache } from './model-store';
import type { SearchRequest, SearchResponse } from './protocol';
import { loadEmbedder } from './semantic';

// Индекс поиска живёт в фоновом воркере (M5): построение, векторы и поиск не тормозят интерфейс.
const engine = new SemanticEngine(new SearchIndex(), {
    open: async () => {
        const db = await openSemanticDb();
        return { modelCache: modelCache(db), vectorCache: vectorCache(db) };
    },
    loadEmbedder,
    post: (response: SearchResponse) => self.postMessage(response),
});

self.onmessage = (event: MessageEvent<SearchRequest>) => engine.handle(event.data);
