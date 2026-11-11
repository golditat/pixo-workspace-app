import { createMarkdown, parseMarkdown, serializeMarkdown } from '../format/markdown';
import { countInboundLinks } from '../links/links';
import { DOC_FIELD_ORDER } from '../schema/doc';

const TRANSLIT: Record<string, string> = {
    а: 'a',
    б: 'b',
    в: 'v',
    г: 'g',
    д: 'd',
    е: 'e',
    ё: 'e',
    ж: 'zh',
    з: 'z',
    и: 'i',
    й: 'i',
    к: 'k',
    л: 'l',
    м: 'm',
    н: 'n',
    о: 'o',
    п: 'p',
    р: 'r',
    с: 's',
    т: 't',
    у: 'u',
    ф: 'f',
    х: 'h',
    ц: 'ts',
    ч: 'ch',
    ш: 'sh',
    щ: 'sch',
    ъ: '',
    ы: 'y',
    ь: '',
    э: 'e',
    ю: 'yu',
    я: 'ya',
};

/**
 * Имя файла из названия: латиница в нижнем регистре через дефис, как `sbp-spec` в демо.
 * Название остаётся в `title` документа — в дереве видно оно.
 */
export function slugify(title: string): string {
    const slug = [...title.toLowerCase()]
        .map((ch) => TRANSLIT[ch] ?? ch)
        .join('')
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '')
        .slice(0, 80)
        .replace(/-+$/, '');
    return slug || 'document';
}

/** Свободный путь в папке: `dir/name.md`, при занятости — `name-2.md`, `name-3.md`… */
export function uniquePath(
    dir: string,
    name: string,
    existing: ReadonlySet<string>,
    ext = '.md',
): string {
    const base = dir ? `${dir}/${name}` : name;
    if (!existing.has(`${base}${ext}`)) return `${base}${ext}`;
    for (let i = 2; ; i += 1) {
        if (!existing.has(`${base}-${i}${ext}`)) return `${base}-${i}${ext}`;
    }
}

/**
 * Новый документ: пустой или из шаблона `templates/*.md` — тело и поля шаблона, `title` — название,
 * пустые поля шаблона убираются.
 */
export function planCreate(
    dir: string,
    title: string,
    existing: ReadonlySet<string>,
    template: string | null = null,
): { path: string; text: string } {
    const clean = title.trim() || 'Новый документ';
    const path = uniquePath(dir, slugify(clean), existing);
    let data: Record<string, unknown> = {};
    let body = `# ${clean}\n`;
    if (template !== null) {
        const parsed = parseMarkdown(template);
        if (parsed.success) {
            data = Object.fromEntries(
                Object.entries(parsed.file.data).filter(
                    ([, value]) => value !== null && value !== '',
                ),
            );
            body = parsed.file.body.replace(/^# .*$/m, `# ${clean}`);
        }
    }
    data = { ...data, title: clean };
    return { path, text: serializeMarkdown(createMarkdown(data, body), DOC_FIELD_ORDER) };
}

/** Новый путь после переименования файла или папки: имя из названия, папка та же. */
export function planRename(
    path: string,
    title: string,
    existing: ReadonlySet<string>,
    isFolder: boolean,
): string {
    const dir = path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : '';
    const others = new Set([...existing].filter((p) => p !== path && !p.startsWith(`${path}/`)));
    if (isFolder) {
        const base = dir ? `${dir}/${slugify(title)}` : slugify(title);
        let candidate = base;
        for (
            let i = 2;
            [...others].some((p) => p === candidate || p.startsWith(`${candidate}/`));
            i += 1
        ) {
            candidate = `${base}-${i}`;
        }
        return candidate;
    }
    const ext = path.endsWith('.artifact.html')
        ? '.artifact.html'
        : path.slice(path.lastIndexOf('.'));
    return uniquePath(dir, slugify(title), others, ext);
}

/** Пары «старый → новый путь» для файла или всей папки при переносе или переименовании. */
export function planMove(from: string, to: string, paths: Iterable<string>): [string, string][] {
    const moves: [string, string][] = [];
    for (const path of paths) {
        if (path === from) moves.push([path, to]);
        else if (path.startsWith(`${from}/`)) moves.push([path, `${to}${path.slice(from.length)}`]);
    }
    return moves.sort(([a], [b]) => (a < b ? -1 : 1));
}

/** Куда переносить: папка не переносится в саму себя и в свои подпапки, в ту же папку — нет смысла. */
export function moveTarget(from: string, folder: string): string | null {
    if (folder === from || folder.startsWith(`${from}/`)) return null;
    const name = from.slice(from.lastIndexOf('/') + 1);
    const to = folder ? `${folder}/${name}` : name;
    return to === from ? null : to;
}

/** Что станет битым после удаления файла или папки. */
export function deleteImpact(
    path: string,
    markdown: ReadonlyMap<string, string>,
    allPaths: readonly string[],
): { files: string[]; links: number; sources: string[] } {
    const files = allPaths.filter((p) => p === path || p.startsWith(`${path}/`)).sort();
    const { links, sources } = countInboundLinks(new Set(files), markdown, allPaths);
    return { files, links, sources };
}
