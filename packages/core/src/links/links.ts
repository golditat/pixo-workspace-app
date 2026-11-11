const LINK = /(!?)\[\[([^\]|#\n]+)(?:#[^\]|\n]*)?(?:\|[^\]\n]*)?\]\]/g;
const TASK_ID = /^[A-Z][A-Z0-9]*-\d{4,}$/;

/** Цели ссылок `[[…]]` и `![[…]]` в Markdown вне блоков кода и `инлайн-кода`. */
export function extractLinks(body: string): string[] {
    const links: string[] = [];
    let fence: string | null = null;
    for (const line of body.split('\n')) {
        const marker = /^\s*(`{3,}|~{3,})/.exec(line)?.[1];
        if (marker) {
            if (fence === null) fence = marker;
            else if (marker[0] === fence[0] && marker.length >= fence.length) fence = null;
            continue;
        }
        if (fence !== null) continue;
        for (const match of line.replace(/`[^`]*`/g, '').matchAll(LINK)) {
            links.push((match[2] ?? '').trim());
        }
    }
    return links;
}

function basename(path: string): string {
    return path.slice(path.lastIndexOf('/') + 1);
}

/** Короткое имя файла для ссылок: `docs/payouts/sbp-spec.md` → `sbp-spec`, артефакт — `x.artifact`. */
export function linkName(path: string): string {
    return basename(path).replace(/\.(md|html)$/, '');
}

/**
 * Разрешение ссылок по правилам ТЗ: `[[TASK-0142]]` — задача, `[[draft:<ulid>]]` — черновик,
 * `[[docs/payouts/sbp-spec]]` или `[[payouts/sbp-spec]]` — путь, `[[sbp-spec]]` — короткое имя,
 * если оно уникально.
 */
export class LinkResolver {
    private readonly paths: Set<string>;
    private readonly byName = new Map<string, string[]>();

    constructor(paths: Iterable<string>) {
        this.paths = new Set(paths);
        for (const path of this.paths) {
            const name = linkName(path);
            this.byName.set(name, [...(this.byName.get(name) ?? []), path]);
        }
    }

    /** Путь файла или `null` — ссылка битая или неоднозначная. */
    resolve(target: string): string | null {
        if (TASK_ID.test(target)) {
            const path = `tasks/${target}.md`;
            return this.paths.has(path) ? path : null;
        }
        if (target.startsWith('draft:')) {
            const path = `tasks/_drafts/${target.slice(6)}.md`;
            return this.paths.has(path) ? path : null;
        }
        if (target.includes('/')) {
            for (const path of [
                `${target}.md`,
                `docs/${target}.md`,
                `${target}.html`,
                `docs/${target}.html`,
            ]) {
                if (this.paths.has(path)) return path;
            }
            return null;
        }
        const found = this.byName.get(target) ?? [];
        return found.length === 1 ? (found[0] ?? null) : null;
    }
}

/**
 * Сколько ссылок из других файлов ведут в `targets` (файл или все файлы папки) — столько станет
 * битыми после удаления. `files` — Markdown-файлы: путь → текст.
 */
export function countInboundLinks(
    targets: ReadonlySet<string>,
    files: ReadonlyMap<string, string>,
    allPaths: Iterable<string>,
): { links: number; sources: string[] } {
    const resolver = new LinkResolver(allPaths);
    let links = 0;
    const sources: string[] = [];
    for (const [path, text] of files) {
        if (targets.has(path)) continue;
        const hits = extractLinks(text).filter((target) => {
            const resolved = resolver.resolve(target);
            return resolved !== null && targets.has(resolved);
        }).length;
        if (hits > 0) {
            links += hits;
            sources.push(path);
        }
    }
    return { links, sources: sources.sort() };
}
