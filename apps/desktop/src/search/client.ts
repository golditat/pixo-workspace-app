import { SearchIndex, type SearchOptions, type SearchResult } from '@pixo/search';

import { type SemanticDeps, SemanticEngine } from './engine';
import type { SearchRequest, SearchResponse, SemanticStatus } from './protocol';

/** Поиск: в приложении — фоновый воркер, где воркеров нет (юнит-тесты) — индекс в потоке. */
export interface SearchClient {
    build(files: ReadonlyMap<string, string>): void;
    update(changes: ReadonlyMap<string, string | null>): void;
    /** Текст `.aiignore` (нет файла — `null`): закрытые пути без векторов. */
    setAiIgnore(text: string | null): void;
    /** Скачать модель и включить смысловой поиск (в фоне). */
    enableSemantic(): void;
    search(query: string, options: SearchOptions): Promise<SearchResult>;
    onStatus(listener: (status: SemanticStatus) => void): void;
}

abstract class BaseClient implements SearchClient {
    private next = 0;
    private pending = new Map<number, (result: SearchResult) => void>();
    private listener: ((status: SemanticStatus) => void) | null = null;

    protected abstract post(request: SearchRequest): void;

    protected receive(response: SearchResponse): void {
        if (response.type === 'status') {
            this.listener?.(response.status);
            return;
        }
        this.pending.get(response.id)?.(response.result);
        this.pending.delete(response.id);
    }

    build(files: ReadonlyMap<string, string>): void {
        this.post({ type: 'build', files: [...files] });
    }

    update(changes: ReadonlyMap<string, string | null>): void {
        this.post({ type: 'update', changes: [...changes] });
    }

    setAiIgnore(text: string | null): void {
        this.post({ type: 'aiignore', text });
    }

    enableSemantic(): void {
        this.post({ type: 'semantic' });
    }

    onStatus(listener: (status: SemanticStatus) => void): void {
        this.listener = listener;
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

export class WorkerSearch extends BaseClient {
    private worker = new Worker(new URL('./search.worker.ts', import.meta.url), { type: 'module' });

    constructor() {
        super();
        this.worker.onmessage = (event: MessageEvent<SearchResponse>) => this.receive(event.data);
    }

    protected post(request: SearchRequest): void {
        this.worker.postMessage(request);
    }
}

/** Без воркера: модель по умолчанию не грузится — тесты подставляют свою. */
const NO_MODEL: Omit<SemanticDeps, 'post'> = {
    open: () => Promise.reject(new Error('Смысловой поиск без воркера недоступен')),
    loadEmbedder: () => Promise.reject(new Error('Смысловой поиск без воркера недоступен')),
};

export class InlineSearch extends BaseClient {
    private engine: SemanticEngine;

    constructor(deps: Omit<SemanticDeps, 'post'> = NO_MODEL) {
        super();
        this.engine = new SemanticEngine(new SearchIndex(), {
            ...deps,
            post: (response) => this.receive(response),
        });
    }

    protected post(request: SearchRequest): void {
        this.engine.handle(request);
    }
}

export function createSearchClient(): SearchClient {
    return typeof Worker === 'undefined' ? new InlineSearch() : new WorkerSearch();
}
