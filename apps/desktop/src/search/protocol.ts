import type { Fragment, SearchOptions, SearchResult } from '@pixo/search';

/** Сообщения интерфейса воркеру поиска. */
export type SearchRequest =
    | { type: 'build'; files: [string, string][] }
    | { type: 'update'; changes: [string, string | null][] }
    | { type: 'aiignore'; text: string | null }
    /** Включить (качать модель) или выключить смысловой поиск — `ai.embeddings` из workspace.yml. */
    | { type: 'semantic'; on: boolean }
    | { type: 'search'; id: number; query: string; options: SearchOptions }
    | { type: 'retrieve'; id: number; query: string; options: SearchOptions };

/** Смысловой поиск (M5): выключен, качаем модель, считаем векторы, готов, ошибка. */
export type SemanticStatus =
    | { state: 'off' }
    | { state: 'loading'; percent: number }
    | { state: 'indexing'; done: number; total: number }
    | { state: 'ready' }
    | { state: 'error'; message: string };

export type SearchResponse =
    | { type: 'result'; id: number; result: SearchResult }
    | { type: 'fragments'; id: number; fragments: Fragment[] }
    | { type: 'status'; status: SemanticStatus };
