import type { SearchOptions, SearchResult } from '@pixo/search';

/** Сообщения интерфейса воркеру поиска. */
export type SearchRequest =
    | { type: 'build'; files: [string, string][] }
    | { type: 'update'; changes: [string, string | null][] }
    | { type: 'search'; id: number; query: string; options: SearchOptions };

export interface SearchResponse {
    id: number;
    result: SearchResult;
}
