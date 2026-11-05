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

import type { Embedder } from './embedder';
import { type Fragment, fragmentFile, KIND_LABELS, kindOf, type SearchKind } from './fragments';
import { fuzzyScore } from './fuzzy';
import { oramaTokenizer, stem, words } from './tokenize';
import { reciprocalRankFusion, VectorIndex, vectorKey } from './vectors';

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
    /** Файлы по содержимому в порядке релевантности (группы — по типам, здесь — общий порядок). */
    ranked: string[];
    /** `hybrid` — полнотекст и смысловой поиск вместе; `fulltext` — только слова. */
    mode: 'fulltext' | 'hybrid';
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

/** Сколько фрагментов уходит в вопрос к ИИ (M5: «8 лучших фрагментов»). */
export const ASK_FRAGMENTS = 8;
/** Сколько фрагментов брать из каждого списка перед слиянием рангов. */
const FUSION_DEPTH = 50;
/** Сколько символов фрагмента отдавать модели (e5 читает до 512 токенов). */
const PASSAGE_CHARS = 1500;

/** Кэш векторов между запусками (в приложении — IndexedDB): ключ — модель + текст. */
export interface VectorCache {
    get(key: string): Promise<Float32Array | undefined>;
    set(key: string, vector: Float32Array): Promise<void>;
}

/**
 * Шаблоны `.aiignore` по правилам .gitignore: `/` в начале — от корня, без `/` — на любой глубине,
 * `/` в конце — папка целиком. Отрицания `!` не поддерживаются (пропускаются).
 */
export function parseAiIgnore(text: string): string[] {
    return text
        .split(/\r?\n/)
        .map((line) => line.trim())
        .filter((line) => line !== '' && !line.startsWith('#') && !line.startsWith('!'))
        .map((line) => {
            let glob = line.endsWith('/') ? `${line}**` : line;
            if (glob.startsWith('/')) return glob.slice(1);
            if (!glob.slice(0, -1).includes('/')) glob = `**/${glob}`;
            return glob;
        });
}

/** Glob: `**` — любые папки, `*` — в пределах папки, `?` — один символ. */
export function matchesGlob(path: string, glob: string): boolean {
    let source = '';
    for (let i = 0; i < glob.length; i += 1) {
        const ch = glob[i] ?? '';
        if (ch === '*' && glob[i + 1] === '*') {
            if (glob[i + 2] === '/') {
                source += '(?:.*/)?';
                i += 2;
            } else {
                source += '.*';
                i += 1;
            }
        } else if (ch === '*') source += '[^/]*';
        else if (ch === '?') source += '[^/]';
        else source += ch.replace(/[.+^${}()|[\]\\]/g, '\\$&');
    }
    return new RegExp(`^${source}$`).test(path);
}

function passage(fragment: Fragment): string {
    return [fragment.title, fragment.heading, fragment.text]
        .filter(Boolean)
        .join('\n')
        .slice(0, PASSAGE_CHARS);
}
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
    private fragments = new Map<string, Fragment>();
    private vectors = new VectorIndex();
    /** Шаблоны `.aiignore`: эти пути в векторы не попадают, только в полнотекст (M5). */
    private aiIgnore: string[] = [];

    private static empty(): Db {
        return create({ schema: SCHEMA, components: { tokenizer: oramaTokenizer() } });
    }

    get size(): number {
        return this.titles.size;
    }

    /** Шаблоны `.aiignore`; уже посчитанные векторы закрытых путей удаляются. */
    setAiIgnore(globs: readonly string[]): void {
        this.aiIgnore = [...globs];
        for (const [id, fragment] of this.fragments)
            if (this.ignored(fragment.path)) this.vectors.delete(id);
    }

    private ignored(path: string): boolean {
        return this.aiIgnore.some((glob) => matchesGlob(path, glob));
    }

    /** Сколько фрагментов уже с векторами и сколько всего может их иметь. */
    vectorStatus(): { done: number; total: number } {
        let total = 0;
        for (const fragment of this.fragments.values())
            if (!this.ignored(fragment.path)) total += 1;
        return { done: this.vectors.size, total };
    }

    /**
     * Векторы для фрагментов, у которых их ещё нет, — пачками, с кэшем. `shouldStop` — прервать
     * (пришли изменения или новый поиск). Возвращает, сколько посчитано.
     */
    async embedPending(
        embedder: Embedder,
        options: {
            batch?: number;
            cache?: VectorCache;
            onProgress?: (done: number, total: number) => void;
            shouldStop?: () => boolean;
        } = {},
    ): Promise<number> {
        const batch = options.batch ?? 16;
        const pending = [...this.fragments.values()].filter(
            (f) => !this.ignored(f.path) && !this.vectors.has(f.id),
        );
        let count = 0;
        for (let i = 0; i < pending.length; i += batch) {
            if (options.shouldStop?.()) break;
            const chunk = pending.slice(i, i + batch).filter((f) => this.fragments.get(f.id) === f);
            const keys = chunk.map((f) => vectorKey(embedder.model, passage(f)));
            const cached = await Promise.all(
                keys.map((key) => options.cache?.get(key) ?? Promise.resolve(undefined)),
            );
            const missing = chunk.filter((_, j) => cached[j] === undefined);
            const computed = await embedder.embed(missing.map(passage), 'passage');
            let m = 0;
            for (let j = 0; j < chunk.length; j += 1) {
                const fragment = chunk[j] as Fragment;
                let vector = cached[j];
                if (vector === undefined) {
                    vector = computed[m++];
                    if (!vector) continue;
                    await options.cache?.set(keys[j] ?? '', vector);
                }
                // Файл могли изменить, пока считали, — тогда вектор уже не нужен.
                if (this.fragments.get(fragment.id) === fragment)
                    this.vectors.set(fragment.id, fragment.path, vector);
            }
            count += chunk.length;
            const status = this.vectorStatus();
            options.onProgress?.(status.done, status.total);
        }
        return count;
    }

    /** Полная сборка индекса по всем файлам. */
    build(files: ReadonlyMap<string, string>): void {
        this.db = SearchIndex.empty();
        this.texts = new Map([...files].filter(([path]) => path.endsWith('.md')));
        this.fragmentIds.clear();
        this.titles.clear();
        this.taskById.clear();
        this.fragments.clear();
        this.vectors = new VectorIndex();
        const aiIgnore = files.get('.aiignore');
        if (aiIgnore !== undefined) this.aiIgnore = parseAiIgnore(aiIgnore);
        const fragments: Fragment[] = [];
        for (const path of this.texts.keys()) fragments.push(...this.prepare(path));
        this.insertAll(fragments);
    }

    /**
     * Инкрементально (M5): только изменённые файлы. `null` — файл удалён. Комментарий
     * пересобирает свою задачу.
     */
    update(changes: ReadonlyMap<string, string | null>): void {
        const aiIgnore = changes.get('.aiignore');
        if (aiIgnore !== undefined)
            this.setAiIgnore(aiIgnore === null ? [] : parseAiIgnore(aiIgnore));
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
            for (const id of old) {
                void remove(this.db, id);
                this.fragments.delete(id);
                this.vectors.delete(id);
            }
            this.fragmentIds.delete(path);
            this.titles.delete(path);
            for (const [id, p] of this.taskById) if (p === path) this.taskById.delete(id);
            if (this.texts.has(path)) this.insertAll(this.prepare(path));
        }
    }

    /** Вставка по одному: со стандартными компонентами Orama работает синхронно. */
    private insertAll(fragments: readonly Fragment[]): void {
        for (const fragment of fragments) {
            void insert(this.db, fragment);
            this.fragments.set(fragment.id, fragment);
        }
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

    private titleHits(text: string, allowed: Set<string> | null, limit: number): TitleHit[] {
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
        return titles.slice(0, limit);
    }

    /** Полнотекст: фрагменты по убыванию веса BM25 (Orama, морфология). */
    private fulltext(text: string, limit: number): { fragment: Fragment; score: number }[] {
        const found = search(this.db, {
            term: text,
            properties: ['title', 'heading', 'text'],
            boost: { title: 3, heading: 2 },
            limit,
        }) as { hits: { score: number; document: Fragment }[] };
        return found.hits.map((hit) => ({ fragment: hit.document, score: hit.score }));
    }

    /** Группы результатов: один лучший фрагмент на файл, не больше `limit` файлов. */
    private grouped(
        ranked: readonly { fragment: Fragment; score: number }[],
        text: string,
        allowed: Set<string> | null,
        limit: number,
    ): { groups: SearchGroup[]; ranked: string[] } {
        const stems = new Set(words(text).map((w) => stem(w.word)));
        const seen = new Set<string>();
        const byKind = new Map<SearchKind, ContentHit[]>();
        for (const { fragment: doc, score } of ranked) {
            if (allowed && !allowed.has(doc.path)) continue;
            if (seen.has(doc.path) || seen.size >= limit) continue;
            seen.add(doc.path);
            const list = byKind.get(doc.kind) ?? [];
            list.push({
                path: doc.path,
                kind: doc.kind,
                title: doc.title,
                heading: doc.heading,
                line: doc.line,
                snippet: snippet(doc.text || doc.heading || doc.title, stems),
                score,
            });
            byKind.set(doc.kind, list);
        }
        const groups: SearchGroup[] = [];
        for (const kind of ORDER) {
            const hits = byKind.get(kind);
            if (hits?.length) groups.push({ kind, label: KIND_LABELS[kind], hits });
        }
        return { groups, ranked: [...seen] };
    }

    /** Поиск Ctrl K по полнотексту — синхронно, без модели. */
    search(query: string, options: SearchOptions): SearchResult {
        const started = performance.now();
        const { text, allowed, errors } = this.filtered(query, options);
        const contentLimit = options.contentLimit ?? 20;
        const content = text.trim()
            ? this.grouped(this.fulltext(text, contentLimit * 5), text, allowed, contentLimit)
            : { groups: [], ranked: [] };
        return {
            titles: this.titleHits(text, allowed, options.titleLimit ?? 5),
            ...content,
            errors,
            elapsed: performance.now() - started,
            mode: 'fulltext',
        };
    }

    /**
     * Гибридный поиск (M5): полнотекст и близость векторов, слияние рангов (RRF). Векторов ещё нет
     * или модели нет — как обычный поиск. Файлы из `.aiignore` находятся только полнотекстом.
     */
    /**
     * Фрагменты для вопроса к ИИ («Спросить», M5): лучшие по слиянию полнотекста и векторов, без
     * путей из `.aiignore` и пустых. Фильтры запроса сужают выборку, как в поиске.
     */
    async retrieve(
        query: string,
        options: SearchOptions,
        embedder: Embedder | null,
        limit = ASK_FRAGMENTS,
    ): Promise<Fragment[]> {
        const { text, allowed } = this.filtered(query, options);
        if (!text.trim()) return [];
        const lexical = this.fulltext(text, FUSION_DEPTH).map((h) => h.fragment.id);
        let semantic: string[] = [];
        if (embedder && this.vectors.size > 0) {
            const [vector] = await embedder.embed([text], 'query');
            if (vector)
                semantic = this.vectors.search(vector, FUSION_DEPTH, allowed).map((h) => h.id);
        }
        const fused = semantic.length > 0 ? reciprocalRankFusion([lexical, semantic]) : lexical;
        const result: Fragment[] = [];
        for (const id of fused) {
            const fragment = this.fragments.get(id);
            if (!fragment || !fragment.text.trim() || this.ignored(fragment.path)) continue;
            if (allowed && !allowed.has(fragment.path)) continue;
            result.push(fragment);
            if (result.length >= limit) break;
        }
        return result;
    }

    async searchHybrid(
        query: string,
        options: SearchOptions,
        embedder: Embedder | null,
    ): Promise<SearchResult> {
        const started = performance.now();
        const { text, allowed, errors } = this.filtered(query, options);
        if (!embedder || this.vectors.size === 0 || !text.trim())
            return this.search(query, options);
        const contentLimit = options.contentLimit ?? 20;
        const [vector] = await embedder.embed([text], 'query');
        const lexical = this.fulltext(text, FUSION_DEPTH);
        const semantic = vector ? this.vectors.search(vector, FUSION_DEPTH, allowed) : [];
        const fused = reciprocalRankFusion([
            lexical.map((h) => h.fragment.id),
            semantic.map((h) => h.id),
        ]);
        const ranked = fused.flatMap((id, i) => {
            const fragment = this.fragments.get(id);
            return fragment ? [{ fragment, score: fused.length - i }] : [];
        });
        return {
            titles: this.titleHits(text, allowed, options.titleLimit ?? 5),
            ...this.grouped(ranked, text, allowed, contentLimit),
            errors,
            elapsed: performance.now() - started,
            mode: 'hybrid',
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
