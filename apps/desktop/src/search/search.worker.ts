/// <reference lib="webworker" />
import { SearchIndex } from '@pixo/search';

import type { SearchRequest, SearchResponse } from './protocol';

// Индекс поиска живёт в фоновом воркере (M5): построение и поиск не тормозят интерфейс.
const index = new SearchIndex();

self.onmessage = (event: MessageEvent<SearchRequest>) => {
    const request = event.data;
    if (request.type === 'build') index.build(new Map(request.files));
    else if (request.type === 'update') index.update(new Map(request.changes));
    else {
        const response: SearchResponse = {
            id: request.id,
            result: index.search(request.query, request.options),
        };
        self.postMessage(response);
    }
};
