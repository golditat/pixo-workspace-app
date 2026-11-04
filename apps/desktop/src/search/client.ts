import { SearchIndex, type SearchOptions, type SearchResult } from '@pixo/search';

import type { SearchRequest, SearchResponse } from './protocol';

/** Поиск: в приложении — фоновый воркер, где воркеров нет (юнит-тесты) — индекс в потоке. */
export interface SearchClient {
    build(files: ReadonlyMap<string, string>): void;
    update(changes: ReadonlyMap<string, string | null>): void;
    search(query: string, options: SearchOptions): Promise<SearchResult>;
}

export class WorkerSearch implements SearchClient {
    private worker = new Worker(new URL('./search.worker.ts', import.meta.url), { type: 'module' });
    private next = 0;
    private pending = new Map<number, (result: SearchResult) => void>();

    constructor() {
        this.worker.onmessage = (event: MessageEvent<SearchResponse>) => {
            this.pending.get(event.data.id)?.(event.data.result);
            this.pending.delete(event.data.id);
        };
    }

    private post(request: SearchRequest): void {
        this.worker.postMessage(request);
    }

    build(files: ReadonlyMap<string, string>): void {
        this.post({ type: 'build', files: [...files] });
    }

    update(changes: ReadonlyMap<string, string | null>): void {
        this.post({ type: 'update', changes: [...changes] });
    }

    search(query: string, options: SearchOptions): Promise<SearchResult> {
        this.next += 1;
        const id = this.next;
        return new Promise((resolve) => {
            this.pending.set(id, resolve);
            // Опции — простые данные: структурное клонирование без прокси Vue.
            this.post({
                type: 'search',
                id,
                query,
                options: JSON.parse(JSON.stringify(options)) as SearchOptions,
            });
        });
    }
}

export class InlineSearch implements SearchClient {
    private index = new SearchIndex();

    build(files: ReadonlyMap<string, string>): void {
        this.index.build(files);
    }

    update(changes: ReadonlyMap<string, string | null>): void {
        this.index.update(changes);
    }

    search(query: string, options: SearchOptions): Promise<SearchResult> {
        return Promise.resolve(this.index.search(query, options));
    }
}

export function createSearchClient(): SearchClient {
    return typeof Worker === 'undefined' ? new InlineSearch() : new WorkerSearch();
}
