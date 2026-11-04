import { create, insert, type Orama, remove, search } from '@orama/orama';
import {
    type FilterContext,
    matchTask,
    parseTaskFilter,
    type Prioritization,
    type StatusInfo,
    type TaskRow,
    taskRows,
} from '@pixo/core';

import { type Fragment, fragmentFile, KIND_LABELS, kindOf, type SearchKind } from './fragments';
import { fuzzyScore } from './fuzzy';
import { oramaTokenizer, stem, words } from './tokenize';

const SCHEMA = {
    path: 'string',
    kind: 'enum',
    title: 'string',
    heading: 'string',
    text: 'string',
    line: 'number',
} as const;

type Db = Orama<typeof SCHEMA>;

/** Совпадение по названию или номеру. */
export interface TitleHit {
    path: string;
    kind: SearchKind;
    title: string;
    score: number;
}

/** Совпадение по содержимому: фрагмент с подсвеченным местом. */
export interface ContentHit {
    path: string;
    kind: SearchKind;
    title: string;
    heading: string;
    line: number;
    /** Кусок текста вокруг совпадения: `before` + **`match`** + `after`. */
    snippet: { before: string; match: string; after: string };
    score: number;
}

export interface SearchGroup {
    kind: SearchKind;
    label: string;
    hits: ContentHit[];
}

export interface SearchResult {
    titles: TitleHit[];
    groups: SearchGroup[];
    /** Ошибки в фильтрах запроса (`statu:todo`). */
    errors: { token: string; message: string }[];
    /** Время поиска, мс. */
    elapsed: number;
}

export interface SearchOptions {
    /** Мой логин — для `@me` в фильтрах. */
    me: string;
    statuses: readonly StatusInfo[];
    prioritization?: Prioritization;
    /** Сколько совпадений по названию и по содержимому вернуть. */
    titleLimit?: number;
    contentLimit?: number;
}

const ORDER: SearchKind[] = ['task', 'doc', 'sprint', 'template'];
const SNIPPET = 60;

function commentTask(path: string): string | null {
    const target = /^comments\/([^/]+)\/[^/]+\.md$/.exec(path)?.[1];
    return target && !target.startsWith('docs') ? target : null;
}

/**
 * Локальный индекс поиска (M5): полнотекст по фрагментам (Orama, русская и английская морфология)
 * и нечёткий поиск по названиям и номерам. Строится целиком один раз, дальше — по изменённым файлам.
 */
export class SearchIndex {
    private db: Db = SearchIndex.empty();
    /** Тексты Markdown-файлов: нужны, чтобы пересобрать задачу при изменении её комментария. */
    private texts = new Map<string, string>();
    private fragmentIds = new Map<string, string[]>();
    private titles = new Map<string, { kind: SearchKind; title: string }>();
    /** Задачи по номеру — комментарии `comments/<ID>/…` относятся к ним. */
    private taskById = new Map<string, string>();

    private static empty(): Db {
        return create({ schema: SCHEMA, components: { tokenizer: oramaTokenizer() } });
    }

    get size(): number {
        return this.titles.size;
    }

    /** Полная сборка индекса по всем файлам. */
    build(files: ReadonlyMap<string, string>): void {
        this.db = SearchIndex.empty();
        this.texts = new Map([...files].filter(([path]) => path.endsWith('.md')));
        this.fragmentIds.clear();
        this.titles.clear();
        this.taskById.clear();
        const fragments: Fragment[] = [];
        for (const path of this.texts.keys()) fragments.push(...this.prepare(path));
        this.insertAll(fragments);
    }

    /**
     * Инкрементально (M5): только изменённые файлы. `null` — файл удалён. Комментарий
     * пересобирает свою задачу.
     */
    update(changes: ReadonlyMap<string, string | null>): void {
        const affected = new Set<string>();
        for (const [path, text] of changes) {
            if (!path.endsWith('.md')) continue;
            if (text === null) this.texts.delete(path);
            else this.texts.set(path, text);
            const task = commentTask(path);
            if (task) {
                const taskPath = this.taskById.get(task);
                if (taskPath) affected.add(taskPath);
            } else affected.add(path);
        }
        for (const path of affected) {
            const old = this.fragmentIds.get(path) ?? [];
            for (const id of old) void remove(this.db, id);
            this.fragmentIds.delete(path);
            this.titles.delete(path);
            for (const [id, p] of this.taskById) if (p === path) this.taskById.delete(id);
            if (this.texts.has(path)) this.insertAll(this.prepare(path));
        }
    }

    /** Вставка по одному: со стандартными компонентами Orama работает синхронно. */
    private insertAll(fragments: readonly Fragment[]): void {
        for (const fragment of fragments) void insert(this.db, fragment);
    }

    private prepare(path: string): Fragment[] {
        const text = this.texts.get(path);
        const kind = kindOf(path);
        if (text === undefined || !kind) return [];
        let comments: string[] = [];
        if (kind === 'task') {
            const id = /^tasks\/([^/]+)\.md$/.exec(path)?.[1];
            if (id) {
                this.taskById.set(id, path);
                const prefix = `comments/${id}/`;
                comments = [...this.texts]
                    .filter(([p]) => p.startsWith(prefix))
                    .map(([, t]) => t.replace(/^---\n[\s\S]*?\n---\n?/, '').trim());
            }
        }
        const fragments = fragmentFile(path, text, comments);
        this.fragmentIds.set(
            path,
            fragments.map((f) => f.id),
        );
        if (fragments[0]) this.titles.set(path, { kind, title: fragments[0].title });
        return fragments;
    }

    /** Задачи под фильтры запроса — те же, что в списке задач (M5). */
    private filtered(
        query: string,
        options: SearchOptions,
    ): {
        text: string;
        allowed: Set<string> | null;
        errors: SearchResult['errors'];
    } {
        const filter = parseTaskFilter(query);
        const text = filter.terms
            .filter((t) => t.kind === 'text' && !t.negate)
            .map((t) => (t.kind === 'text' ? t.value : ''))
            .join(' ');
        const rest = {
            ...filter,
            terms: filter.terms.filter((t) => t.kind !== 'text' || t.negate),
        };
        if (rest.terms.length === 0) return { text, allowed: null, errors: filter.errors };
        const tasks = new Map([...this.texts].filter(([p]) => kindOf(p) === 'task'));
        const rows: TaskRow[] = taskRows(tasks, {
            statuses: options.statuses,
            prioritization: options.prioritization ?? { framework: 'rice' },
        });
        const ctx: FilterContext = {
            me: options.me,
            statuses: options.statuses,
            done: new Map(rows.filter((r) => r.id !== null).map((r) => [r.id as string, r.done])),
        };
        return {
            text,
            allowed: new Set(rows.filter((r) => matchTask(r, rest, ctx)).map((r) => r.path)),
            errors: filter.errors,
        };
    }

    search(query: string, options: SearchOptions): SearchResult {
        const started = performance.now();
        const { text, allowed, errors } = this.filtered(query, options);
        const titleLimit = options.titleLimit ?? 5;
        const contentLimit = options.contentLimit ?? 20;
        const titles: TitleHit[] = [];
        if (text.trim()) {
            const queryStems = words(text).map((w) => stem(w.word));
            for (const [path, entry] of this.titles) {
                if (allowed && !allowed.has(path)) continue;
                const score = titleScore(text, queryStems, entry.title);
                if (score !== null) titles.push({ path, ...entry, score });
            }
            titles.sort((a, b) => b.score - a.score || a.title.localeCompare(b.title, 'ru'));
        } else if (allowed) {
            // Только фильтры: задачи под них — списком.
            for (const path of allowed) {
                const entry = this.titles.get(path);
                if (entry) titles.push({ path, ...entry, score: 0 });
            }
            titles.sort((a, b) => a.title.localeCompare(b.title, 'ru'));
        }

        const groups: SearchGroup[] = [];
        if (text.trim()) {
            const found = search(this.db, {
                term: text,
                properties: ['title', 'heading', 'text'],
                boost: { title: 3, heading: 2 },
                limit: contentLimit * 5,
            }) as { hits: { score: number; document: Fragment }[] };
            const stems = new Set(words(text).map((w) => stem(w.word)));
            const seen = new Set<string>();
            const byKind = new Map<SearchKind, ContentHit[]>();
            let total = 0;
            for (const hit of found.hits) {
                const doc = hit.document;
                if (allowed && !allowed.has(doc.path)) continue;
                // Один файл — один лучший фрагмент.
                if (seen.has(doc.path) || total >= contentLimit) continue;
                seen.add(doc.path);
                total += 1;
                const list = byKind.get(doc.kind) ?? [];
                list.push({
                    path: doc.path,
                    kind: doc.kind,
                    title: doc.title,
                    heading: doc.heading,
                    line: doc.line,
                    snippet: snippet(doc.text || doc.heading || doc.title, stems),
                    score: hit.score,
                });
                byKind.set(doc.kind, list);
            }
            for (const kind of ORDER) {
                const hits = byKind.get(kind);
                if (hits?.length) groups.push({ kind, label: KIND_LABELS[kind], hits });
            }
        }
        return {
            titles: titles.slice(0, titleLimit),
            groups,
            errors,
            elapsed: performance.now() - started,
        };
    }
}

/**
 * Название подходит, если похоже на запрос (нечётко) или каждое слово запроса совпадает по основе с
 * началом слова названия («выплатами» → «Выплаты»).
 */
function titleScore(query: string, queryStems: readonly string[], title: string): number | null {
    const fuzzy = fuzzyScore(query, title);
    if (queryStems.length === 0) return fuzzy;
    const titleStems = words(title).map((w) => stem(w.word));
    const byStem = queryStems.every((q) =>
        titleStems.some((t) => t.startsWith(q) || (t.length >= 3 && q.startsWith(t))),
    )
        ? 600
        : null;
    if (fuzzy === null) return byStem;
    return byStem === null ? fuzzy : Math.max(fuzzy, byStem);
}

/** Кусок текста вокруг первого слова с той же основой, что в запросе. */
export function snippet(text: string, stems: ReadonlySet<string>): ContentHit['snippet'] {
    const flat = text.replace(/\s+/g, ' ').trim();
    const match = words(flat).find((w) => stems.has(stem(w.word)));
    if (!match) {
        return {
            before: '',
            match: '',
            after: flat.slice(0, SNIPPET * 2) + (flat.length > SNIPPET * 2 ? '…' : ''),
        };
    }
    const from = Math.max(0, match.start - SNIPPET);
    const to = Math.min(flat.length, match.end + SNIPPET);
    return {
        before: (from > 0 ? '…' : '') + flat.slice(from, match.start),
        match: flat.slice(match.start, match.end),
        after: flat.slice(match.end, to) + (to < flat.length ? '…' : ''),
    };
}
