import { docTitle } from '../format/files';
import { splitMarkdown } from '../format/frontmatter';
import { parseMarkdown } from '../format/markdown';
import { detectFileKind } from '../schema/files';
import { taskLabel } from '../tasks/numbering';

/** Файл пространства для дерева: путь и начало текста (для заголовков Markdown). */
export interface TreeEntry {
    path: string;
    /** Начало файла — хватает для frontmatter и первого `#`; `null` — не Markdown. */
    head?: string | null;
}

export interface TreeNode {
    kind: 'folder' | 'file';
    path: string;
    /** Имя на диске. */
    name: string;
    /** Подпись в дереве: заголовок документа, `TASK-0142 · Название`, подпись папки из `index.md`. */
    label: string;
    children: TreeNode[];
    /** Счётчик у `tasks` и `sprints`. */
    count?: number;
    /** Обычно скрыт — виден только в режиме «Показать всё». */
    hidden: boolean;
}

export interface TreeOptions {
    /** «Показать всё»: служебные папки и файлы, артефакты, `index.md`. */
    showAll?: boolean;
    /** Пути подключённых разделов (`workspace.yml sections`). */
    sections?: readonly string[];
}

/** Порядок корневых папок по ТЗ (M2). */
export const TREE_ROOTS = ['docs', 'tasks', 'sprints', 'templates'] as const;
/** Файл с подписью папки (как folder note в Obsidian): его `title` — имя папки в дереве. */
export const FOLDER_NOTE = 'index.md';
const COUNTED = new Set(['tasks', 'sprints']);
const collator = new Intl.Collator('ru', { numeric: true, sensitivity: 'base' });

/** Поля, которые нужны дереву: заголовок и номер. */
const TREE_FIELDS = new Set(['title', 'id']);

/**
 * Быстрое чтение `title` и `id` из frontmatter построчно — дереву на 10 000 файлов полный YAML-разбор
 * каждого файла слишком дорог. `undefined` — значение сложное (блок, список, якорь), нужен полный разбор.
 */
function quickScalar(raw: string): string | null | undefined {
    const value = raw.trim();
    if (value === '' || value === 'null' || value === '~') return null;
    if (value.startsWith('"')) {
        try {
            const parsed: unknown = JSON.parse(value);
            return typeof parsed === 'string' ? parsed : undefined;
        } catch {
            return undefined;
        }
    }
    if (value.startsWith("'")) {
        return value.endsWith("'") && value.length > 1
            ? value.slice(1, -1).replace(/''/g, "'")
            : undefined;
    }
    if (/^[|>[{&*!%@`]/.test(value)) return undefined;
    return value.replace(/\s+#.*$/, '');
}

function parse(
    head: string | null | undefined,
): { data: Record<string, unknown>; body: string } | null {
    if (!head) return null;
    const parts = splitMarkdown(head);
    if (parts.yaml === null) return { data: {}, body: parts.body };
    const data: Record<string, unknown> = {};
    for (const line of parts.yaml.split(/\r?\n/)) {
        const match = /^([A-Za-z_][\w-]*):(.*)$/.exec(line);
        if (!match || !TREE_FIELDS.has(match[1] ?? '')) continue;
        const value = quickScalar(match[2] ?? '');
        if (value === undefined) {
            // Сложное значение — полный разбор, как раньше.
            const parsed = parseMarkdown(head);
            return parsed.success ? { data: parsed.file.data, body: parsed.file.body } : null;
        }
        data[match[1] ?? ''] = value;
    }
    return { data, body: parts.body };
}

function fileLabel(path: string, head: string | null | undefined): string {
    const name = path.slice(path.lastIndexOf('/') + 1);
    const kind = detectFileKind(path);
    if (!name.endsWith('.md')) return name;
    const file = parse(head) ?? { data: {}, body: '' };
    if (kind === 'task' || kind === 'task-draft') {
        const title = typeof file.data.title === 'string' ? file.data.title : name.slice(0, -3);
        return `${taskLabel(file.data.id)} · ${title}`;
    }
    if (kind === 'sprint' || path.startsWith('templates/')) return name.slice(0, -3);
    return docTitle(path, file);
}

/** Скрыт ли путь в обычном режиме. */
function isHidden(path: string, visibleRoots: ReadonlySet<string>): boolean {
    const root = path.split('/')[0] ?? '';
    if (!visibleRoots.has(root)) return true;
    const name = path.slice(path.lastIndexOf('/') + 1);
    if (path.includes('/') && name === FOLDER_NOTE) return true;
    if (name.startsWith('.')) return true;
    return !name.endsWith('.md');
}

/**
 * Дерево файлов пространства (M2): `docs`, `tasks` и `sprints` со счётчиком, `templates`, разделы;
 * папки раньше файлов, по алфавиту подписей. Служебное скрыто, кроме режима «Показать всё».
 */
export function buildTree(entries: readonly TreeEntry[], options: TreeOptions = {}): TreeNode[] {
    const visibleRoots = new Set<string>([...TREE_ROOTS, ...(options.sections ?? [])]);
    const heads = new Map(entries.map((entry) => [entry.path, entry.head ?? null]));
    const folders = new Map<string, TreeNode>();
    const roots: TreeNode[] = [];

    const folder = (path: string): TreeNode => {
        const existing = folders.get(path);
        if (existing) return existing;
        const name = path.slice(path.lastIndexOf('/') + 1);
        const note = parse(heads.get(`${path}/${FOLDER_NOTE}`));
        const title =
            typeof note?.data.title === 'string' && note.data.title.trim()
                ? note.data.title.trim()
                : name;
        const node: TreeNode = {
            kind: 'folder',
            path,
            name,
            label: path === 'tasks/_drafts' ? 'Черновики' : title,
            children: [],
            hidden: !visibleRoots.has(path.split('/')[0] ?? '') || name.startsWith('.'),
        };
        folders.set(path, node);
        const parent = path.includes('/') ? folder(path.slice(0, path.lastIndexOf('/'))) : null;
        (parent ? parent.children : roots).push(node);
        return node;
    };

    // Корневые папки ТЗ видны, даже если пусты.
    // Корневые папки ТЗ — всегда; раздел — когда в нём есть файлы (не склонированный пока не показываем).
    for (const root of TREE_ROOTS) folder(root);

    for (const { path, head } of entries) {
        const hidden = isHidden(path, visibleRoots);
        if (hidden && !options.showAll) {
            // Папка, в которой пока только подпись (`index.md`), всё равно видна.
            const inVisibleRoot = visibleRoots.has(path.split('/')[0] ?? '');
            if (inVisibleRoot && path.endsWith(`/${FOLDER_NOTE}`))
                folder(path.slice(0, -FOLDER_NOTE.length - 1));
            continue;
        }
        const node: TreeNode = {
            kind: 'file',
            path,
            name: path.slice(path.lastIndexOf('/') + 1),
            label: fileLabel(path, head),
            children: [],
            hidden,
        };
        const dir = path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : null;
        (dir ? folder(dir).children : roots).push(node);
    }

    const countFiles = (node: TreeNode): number =>
        node.children.reduce(
            (sum, child) =>
                sum +
                (child.kind === 'file' ? (child.name.endsWith('.md') ? 1 : 0) : countFiles(child)),
            0,
        );
    const sort = (nodes: TreeNode[]) => {
        nodes.sort((a, b) => {
            if (a.kind !== b.kind) return a.kind === 'folder' ? -1 : 1;
            return collator.compare(a.label, b.label);
        });
        for (const node of nodes) sort(node.children);
    };
    sort(roots);
    const order = [...visibleRoots];
    roots.sort((a, b) => {
        const ia = order.indexOf(a.path);
        const ib = order.indexOf(b.path);
        if (ia !== -1 || ib !== -1)
            return (ia === -1 ? order.length : ia) - (ib === -1 ? order.length : ib);
        if (a.kind !== b.kind) return a.kind === 'folder' ? -1 : 1;
        return collator.compare(a.label, b.label);
    });
    for (const root of roots) if (COUNTED.has(root.path)) root.count = countFiles(root);

    // Пустые служебные папки в обычном режиме не показываем.
    return options.showAll ? roots : roots.filter((node) => !node.hidden);
}

/** Узел по пути и цепочка папок до него — для хлебных крошек. */
export function findTrail(nodes: readonly TreeNode[], path: string): TreeNode[] {
    for (const node of nodes) {
        if (node.path === path) return [node];
        if (node.kind === 'folder' && path.startsWith(`${node.path}/`)) {
            const rest = findTrail(node.children, path);
            if (rest.length > 0) return [node, ...rest];
        }
    }
    return [];
}
