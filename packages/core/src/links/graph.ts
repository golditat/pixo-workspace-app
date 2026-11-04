import { detectFileKind } from '../schema/files';
import { linkName, LinkResolver } from './links';

/** Ссылка в тексте с позицией: `![[цель#заголовок|подпись]]`. */
export interface LinkSpan {
    start: number;
    end: number;
    embed: boolean;
    target: string;
    /** `#заголовок` вместе с решёткой или пустая строка. */
    heading: string;
    /** `|подпись` вместе с чертой или пустая строка. */
    alias: string;
}

const LINK = /(!?)\[\[([^\]|#\n]+)((?:#[^\]|\n]*)?)((?:\|[^\]\n]*)?)\]\]/g;

/** Ссылки с позициями — вне блоков кода и `инлайн-кода`. */
export function findLinkSpans(text: string): LinkSpan[] {
    const spans: LinkSpan[] = [];
    let fence: string | null = null;
    let offset = 0;
    for (const line of text.split('\n')) {
        const marker = /^\s*(`{3,}|~{3,})/.exec(line)?.[1];
        if (marker) {
            if (fence === null) fence = marker;
            else if (marker[0] === fence[0] && marker.length >= fence.length) fence = null;
        } else if (fence === null) {
            // Инлайн-код заменяем пробелами той же длины: позиции остаются верными.
            const visible = line.replace(/`[^`]*`/g, (code) => ' '.repeat(code.length));
            for (const match of visible.matchAll(LINK)) {
                const start = offset + (match.index ?? 0);
                spans.push({
                    start,
                    end: start + match[0].length,
                    embed: match[1] === '!',
                    target: (match[2] ?? '').trim(),
                    heading: match[3] ?? '',
                    alias: match[4] ?? '',
                });
            }
        }
        offset += line.length + 1;
    }
    return spans;
}

export interface OutgoingLink {
    target: string;
    /** Куда ведёт; `null` — битая или неоднозначная. */
    path: string | null;
    embed: boolean;
}

/** Граф ссылок пространства: исходящие, обратные, битые (M2, раздел «Ссылки»). */
export class LinkGraph {
    readonly resolver: LinkResolver;
    private readonly out = new Map<string, OutgoingLink[]>();
    private readonly incoming = new Map<string, Map<string, number>>();

    /** `files` — Markdown: путь → полный текст; `allPaths` — все файлы (цели бывают и не Markdown). */
    constructor(files: ReadonlyMap<string, string>, allPaths: Iterable<string> = files.keys()) {
        this.resolver = new LinkResolver(new Set([...allPaths, ...files.keys()]));
        for (const [path, text] of files) {
            const links = findLinkSpans(text).map((span) => ({
                target: span.target,
                path: this.resolver.resolve(span.target),
                embed: span.embed,
            }));
            this.out.set(path, links);
            for (const link of links) {
                if (link.path === null || link.path === path) continue;
                const sources = this.incoming.get(link.path) ?? new Map<string, number>();
                sources.set(path, (sources.get(path) ?? 0) + 1);
                this.incoming.set(link.path, sources);
            }
        }
    }

    outgoing(path: string): OutgoingLink[] {
        return this.out.get(path) ?? [];
    }

    /** Файлы, которые ссылаются на `path`, с числом ссылок — по алфавиту. */
    backlinks(path: string): { source: string; count: number }[] {
        return [...(this.incoming.get(path) ?? [])]
            .map(([source, count]) => ({ source, count }))
            .sort((a, b) => (a.source < b.source ? -1 : 1));
    }

    /** Связанные задачи для панели документа: на которые он ссылается и которые ссылаются на него. */
    linkedTasks(path: string): string[] {
        const isTask = (p: string) =>
            detectFileKind(p) === 'task' || detectFileKind(p) === 'task-draft';
        const tasks = new Set<string>();
        for (const link of this.outgoing(path))
            if (link.path && isTask(link.path)) tasks.add(link.path);
        for (const { source } of this.backlinks(path)) if (isTask(source)) tasks.add(source);
        tasks.delete(path);
        return [...tasks].sort();
    }

    /** Битые ссылки: файл → цели. */
    broken(): { source: string; target: string }[] {
        const result: { source: string; target: string }[] = [];
        for (const [source, links] of this.out) {
            for (const link of links)
                if (link.path === null) result.push({ source, target: link.target });
        }
        return result;
    }
}

/** Самая короткая цель, которая однозначно ведёт в `path`: id задачи, короткое имя или путь. */
export function bestTarget(path: string, resolver: LinkResolver, preferPath = false): string {
    const kind = detectFileKind(path);
    if (kind === 'task') return linkName(path);
    if (kind === 'task-draft') return `draft:${linkName(path)}`;
    const short = linkName(path);
    const withoutExt = path.replace(/\.md$/, '').replace(/\.html$/, '');
    const fromDocs = withoutExt.startsWith('docs/') ? withoutExt.slice('docs/'.length) : withoutExt;
    const candidates = preferPath ? [fromDocs, withoutExt] : [short, fromDocs, withoutExt];
    for (const candidate of candidates) if (resolver.resolve(candidate) === path) return candidate;
    return withoutExt;
}

export interface LinkRewrite {
    /** Новые тексты: путь (уже после переноса) → текст. */
    texts: Map<string, string>;
    /** Сколько ссылок переписано. */
    links: number;
}

/**
 * Перепись ссылок после переноса или переименования (M2): каждая ссылка, которая вела в файл,
 * после операции ведёт туда же — в его новый путь. Стиль сохраняется: короткое имя остаётся коротким,
 * если оно уникально; путь — путём. `#заголовок`, `|подпись` и `!` встраивания не трогаются.
 * Ссылки, которые и так были битыми, не меняются.
 */
export function planLinkRewrite(
    moves: readonly (readonly [string, string])[],
    files: ReadonlyMap<string, string>,
    allPaths: Iterable<string> = files.keys(),
): LinkRewrite {
    const moved = new Map(moves.map(([from, to]) => [from, to]));
    const before = [...new Set([...allPaths, ...files.keys()])];
    const after = before.map((path) => moved.get(path) ?? path);
    const oldResolver = new LinkResolver(before);
    const newResolver = new LinkResolver(after);

    const texts = new Map<string, string>();
    let count = 0;
    for (const [path, text] of files) {
        const spans = findLinkSpans(text);
        let result = '';
        let last = 0;
        let changed = false;
        for (const span of spans) {
            const old = oldResolver.resolve(span.target);
            if (old === null) continue;
            const destination = moved.get(old) ?? old;
            if (newResolver.resolve(span.target) === destination) continue;
            const target = bestTarget(destination, newResolver, span.target.includes('/'));
            result += `${text.slice(last, span.start)}${span.embed ? '!' : ''}[[${target}${span.heading}${span.alias}]]`;
            last = span.end;
            changed = true;
            count += 1;
        }
        if (changed) texts.set(moved.get(path) ?? path, result + text.slice(last));
    }
    return { texts, links: count };
}
