import { type Embedder, parseAiIgnore, type SearchIndex, type VectorCache } from '@pixo/search';

import type { ModelCache } from './model-store';
import type { SearchRequest, SearchResponse, SemanticStatus } from './protocol';

export interface SemanticDeps {
    open(): Promise<{ modelCache: ModelCache; vectorCache: VectorCache }>;
    loadEmbedder(cache: ModelCache, onPercent: (percent: number) => void): Promise<Embedder>;
    post(response: SearchResponse): void;
}

/** Сколько фрагментов считать за один вызов модели: запрос человека ждёт не дольше пачки. */
const BATCH = 8;

/**
 * Логика воркера поиска: индекс, `.aiignore`, фоновая загрузка модели и подсчёт векторов. Пока
 * модели нет — обычный полнотекстовый поиск; векторы считаются заново после каждой правки.
 * Выключенный смысловой поиск (`embeddings: off`) — только полнотекст; модель, если уже загружена,
 * остаётся в памяти до повторного включения.
 */
export class SemanticEngine {
    private loaded: Embedder | null = null;
    private wanted = false;
    private cache: VectorCache | undefined;
    private started = false;
    private running = false;
    private dirty = false;
    private status: SemanticStatus = { state: 'off' };

    constructor(
        private readonly index: SearchIndex,
        private readonly deps: SemanticDeps,
    ) {}

    handle(request: SearchRequest): void {
        if (request.type === 'build') {
            this.index.build(new Map(request.files));
            this.changed();
        } else if (request.type === 'update') {
            this.index.update(new Map(request.changes));
            this.changed();
        } else if (request.type === 'aiignore') {
            this.index.setAiIgnore(request.text === null ? [] : parseAiIgnore(request.text));
            this.changed();
        } else if (request.type === 'semantic') void this.setSemantic(request.on);
        else if (request.type === 'retrieve')
            void this.retrieve(request.id, request.query, request.options);
        else void this.search(request.id, request.query, request.options);
    }

    /** Модель для запросов: только если смысловой поиск включён и модель готова. */
    private get embedder(): Embedder | null {
        return this.wanted ? this.loaded : null;
    }

    private setStatus(status: SemanticStatus): void {
        this.status = status;
        this.deps.post({ type: 'status', status });
    }

    private async search(
        id: number,
        query: string,
        options: Parameters<SearchIndex['search']>[1],
    ): Promise<void> {
        let result;
        try {
            result = await this.index.searchHybrid(query, options, this.embedder);
        } catch {
            // Модель сломалась на запросе — человек всё равно получает полнотекст.
            result = this.index.search(query, options);
        }
        this.deps.post({ type: 'result', id, result });
    }

    /** Фрагменты для «Спросить»: с векторами, если модель готова; сломалась — по словам. */
    private async retrieve(
        id: number,
        query: string,
        options: Parameters<SearchIndex['search']>[1],
    ): Promise<void> {
        let fragments;
        try {
            fragments = await this.index.retrieve(query, options, this.embedder);
        } catch {
            fragments = await this.index.retrieve(query, options, null);
        }
        this.deps.post({ type: 'fragments', id, fragments });
    }

    private async setSemantic(on: boolean): Promise<void> {
        this.wanted = on;
        if (!on) {
            this.setStatus({ state: 'off' });
            return;
        }
        if (this.loaded) {
            await this.embed();
            return;
        }
        if (this.started) return;
        this.started = true;
        this.setStatus({ state: 'loading', percent: 0 });
        try {
            const { modelCache, vectorCache } = await this.deps.open();
            this.cache = vectorCache;
            this.loaded = await this.deps.loadEmbedder(modelCache, (percent) => {
                if (this.wanted) this.setStatus({ state: 'loading', percent });
            });
        } catch (error) {
            this.started = false;
            this.setStatus({
                state: 'error',
                message: error instanceof Error ? error.message : String(error),
            });
            return;
        }
        if (this.wanted) await this.embed();
    }

    private changed(): void {
        this.dirty = true;
        if (this.embedder) void this.embed();
    }

    /** Досчитать векторы; пришли правки во время подсчёта — ещё круг. */
    private async embed(): Promise<void> {
        const embedder = this.embedder;
        if (!embedder || this.running) return;
        this.running = true;
        try {
            do {
                this.dirty = false;
                const { done, total } = this.index.vectorStatus();
                if (done < total) this.setStatus({ state: 'indexing', done, total });
                await this.index.embedPending(embedder, {
                    batch: BATCH,
                    cache: this.cache,
                    onProgress: (d, t) => this.setStatus({ state: 'indexing', done: d, total: t }),
                    shouldStop: () => this.dirty || !this.wanted,
                });
            } while (this.dirty && this.wanted);
            if (!this.wanted) this.setStatus({ state: 'off' });
            else if (this.status.state !== 'ready') this.setStatus({ state: 'ready' });
        } catch (error) {
            this.setStatus({
                state: 'error',
                message: error instanceof Error ? error.message : String(error),
            });
        } finally {
            this.running = false;
        }
    }
}
