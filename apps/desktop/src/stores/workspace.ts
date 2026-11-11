import {
    buildTree,
    deleteImpact,
    DOC_FIELD_ORDER,
    findTrail,
    FOLDER_NOTE,
    linkOptions,
    LinkResolver,
    type MemberOption,
    memberOptions,
    moveTarget,
    parseMarkdown,
    parseYaml,
    planCreate,
    planRename,
    serializeMarkdown,
    taskFromSelection,
    type TreeEntry,
    type TreeNode,
} from '@pixo/core';
import { isTauri } from '@tauri-apps/api/core';
import { defineStore } from 'pinia';
import { computed, ref, shallowRef, watch } from 'vue';

import { demoWorkspace, TauriWorkspace, type WorkspacePort } from '../files/workspace-port';
import { loadWorkspaceConfig } from '../sync/workspace-config';

/** Где можно создавать, переименовывать и переносить: документы, шаблоны и разделы. */
const EDITABLE_ROOTS = ['docs', 'templates'];

export function createWorkspace(): WorkspacePort | null {
    if (!isTauri()) {
        // Веб-сборка (dev и e2e): демо-хранилище доступно тестам через window.
        const demo = demoWorkspace();
        window.__pixoWorkspace = demo;
        return demo;
    }
    const config = loadWorkspaceConfig();
    return config ? new TauriWorkspace(config.path) : null;
}

function rootOf(path: string): string {
    return path.split('/')[0] ?? '';
}

function parentOf(path: string): string {
    return path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : '';
}

/** Пространство в интерфейсе: дерево файлов, открытый документ, операции с файлами (M2). */
export const useWorkspaceStore = defineStore('workspace', () => {
    const port = shallowRef<WorkspacePort | null>(null);
    const entries = ref<TreeEntry[]>([]);
    const showAll = ref(false);
    const expanded = ref<Set<string>>(new Set(['docs']));
    const selected = ref<string | null>(null);
    /** Последняя папка, с которой работал человек: раскрыл её или открыл файл в ней. */
    const context = ref('docs');
    /** Что поменяли последней операцией — подписчик (синхронизация) коммитит по бездействию. */
    const onChange = shallowRef<() => void>(() => {});

    /** Подключённые разделы из `workspace.yml sections`. */
    const sectionPaths = ref<string[]>([]);
    const tree = computed(() =>
        buildTree(entries.value, { showAll: showAll.value, sections: sectionPaths.value }),
    );
    const name = computed(() => port.value?.name ?? '');
    const paths = computed(() => new Set(entries.value.map((e) => e.path)));
    const trail = computed(() => (selected.value ? findTrail(tree.value, selected.value) : []));
    const templates = computed(() =>
        entries.value
            .filter((e) => e.path.startsWith('templates/') && e.path.endsWith('.md'))
            .map((e) => e.path),
    );

    async function load(
        next: WorkspacePort | null = port.value ?? createWorkspace(),
    ): Promise<void> {
        port.value = next;
        entries.value = next ? await next.snapshot() : [];
        await loadSections();
        members.value = memberOptions(next ? await next.read('access.yml') : null);
        if (selected.value && !paths.value.has(selected.value)) selected.value = null;
    }

    /** Участники для `@` из `access.yml`. */
    const members = ref<MemberOption[]>([]);
    /** Подсказки для `[[`: документы и задачи. */
    const links = computed(() => linkOptions(entries.value));
    const resolver = computed(() => new LinkResolver(paths.value));
    /** Есть ли файл по цели ссылки. */
    const resolve = (target: string): boolean => resolver.value.resolve(target) !== null;

    /** Полный текст открытого файла (снимок хранит только начало). */
    const openText = ref<string | null>(null);
    watch(selected, async (path) => {
        openText.value = path && port.value ? await port.value.read(path) : null;
    });

    /** Переход по ссылке `[[…]]`. `false` — цели нет. */
    function openLink(target: string): boolean {
        const path = resolver.value.resolve(target);
        if (path === null) return false;
        select(path);
        return true;
    }

    /** Автосохранение из редактора: на диск, затем коммит по бездействию (через onChange). */
    async function save(path: string, text: string): Promise<void> {
        if (!port.value) return;
        await port.value.write(path, text);
        if (selected.value === path) openText.value = text;
        await changed();
    }

    /** Задача из выделения: черновик рядом с остальными задачами; вернёт ссылку для текста. */
    async function createTaskFromSelection(
        selection: string,
        login: string,
    ): Promise<string | null> {
        if (!port.value) return null;
        const draft = taskFromSelection(selection, login);
        if (!draft) return null;
        await port.value.write(draft.path, draft.text);
        await changed();
        return draft.link;
    }

    async function loadSections(): Promise<void> {
        const text = port.value ? await port.value.read('workspace.yml') : null;
        const parsed = text ? parseYaml(text) : null;
        const list = parsed?.success ? parsed.file.data.sections : undefined;
        sectionPaths.value = Array.isArray(list)
            ? list
                  .map((s) => (s as { path?: unknown }).path)
                  .filter((p): p is string => typeof p === 'string')
            : [];
    }

    async function changed(): Promise<void> {
        await load();
        onChange.value();
    }

    function select(path: string): void {
        selected.value = path;
        context.value = parentOf(path);
        // Папки по пути к открытому файлу раскрыты.
        const next = new Set(expanded.value);
        for (let dir = parentOf(path); dir; dir = parentOf(dir)) next.add(dir);
        expanded.value = next;
    }

    function toggle(path: string, open?: boolean): void {
        const next = new Set(expanded.value);
        const willOpen = open ?? !next.has(path);
        context.value = willOpen ? path : parentOf(path) || path;
        if (willOpen) next.add(path);
        else next.delete(path);
        expanded.value = next;
    }

    /** Можно ли менять узел: документы и шаблоны, кроме корневых папок. */
    function editable(node: TreeNode): boolean {
        return (
            node.path.includes('/') &&
            [...EDITABLE_ROOTS, ...sectionPaths.value].includes(rootOf(node.path))
        );
    }

    /** Папка для нового документа: выбранная папка, папка выбранного файла или `docs`. */
    /** Подпись узла из дерева: `Выплаты` для `docs/payouts`. */
    function labelOf(path: string): string {
        return findTrail(tree.value, path).at(-1)?.label ?? path.split('/').at(-1) ?? path;
    }

    function targetFolder(): string {
        const folder = context.value;
        return [...EDITABLE_ROOTS, ...sectionPaths.value].includes(rootOf(folder))
            ? folder
            : 'docs';
    }

    async function create(dir: string, title: string, template: string | null): Promise<string> {
        if (!port.value) throw new Error('Пространство не подключено');
        const text = template ? await port.value.read(template) : null;
        const plan = planCreate(dir, title, paths.value, text);
        await port.value.write(plan.path, plan.text);
        await changed();
        select(plan.path);
        return plan.path;
    }

    /** Новая папка — это её `index.md` с подписью: папка без файлов в git не живёт. */
    async function createFolder(dir: string, title: string): Promise<string> {
        if (!port.value) throw new Error('Пространство не подключено');
        // Имя новой папки — как при переименовании воображаемой папки внутри `dir`.
        const folder = planRename(`${dir}/_`, title, paths.value, true);
        const text = serializeMarkdown(
            { data: { title: title.trim() }, body: '', source: null },
            DOC_FIELD_ORDER,
        );
        await port.value.write(`${folder}/${FOLDER_NOTE}`, text);
        await changed();
        toggle(folder, true);
        return folder;
    }

    /**
     * Переименование: новое имя на диске из названия и новая подпись — `title` документа или
     * `index.md` папки. Ссылки на старое имя перепишет P-12.
     */
    async function rename(node: TreeNode, title: string): Promise<string> {
        if (!port.value) throw new Error('Пространство не подключено');
        const clean = title.trim();
        const notePath = node.kind === 'folder' ? `${node.path}/${FOLDER_NOTE}` : node.path;
        if (notePath.endsWith('.md')) {
            const current = (await port.value.read(notePath)) ?? '';
            const parsed = parseMarkdown(current);
            const file = parsed.success ? parsed.file : { data: {}, body: current, source: null };
            await port.value.write(
                notePath,
                serializeMarkdown(
                    { ...file, data: { ...file.data, title: clean } },
                    DOC_FIELD_ORDER,
                ),
            );
        }
        const to = planRename(node.path, clean, paths.value, node.kind === 'folder');
        if (to !== node.path) await port.value.move(node.path, to);
        const wasSelected = selected.value;
        await changed();
        if (wasSelected === node.path || wasSelected?.startsWith(`${node.path}/`)) {
            select(to + wasSelected.slice(node.path.length));
        }
        return to;
    }

    /** Перенос в папку (drag-and-drop). `null` — сюда нельзя. */
    async function move(path: string, folder: string): Promise<string | null> {
        if (!port.value) return null;
        if (rootOf(folder) !== rootOf(path)) return null;
        const to = moveTarget(path, folder);
        if (to === null || paths.value.has(to)) return null;
        await port.value.move(path, to);
        const wasSelected = selected.value;
        await changed();
        if (wasSelected === path || wasSelected?.startsWith(`${path}/`)) {
            select(to + wasSelected.slice(path.length));
        }
        toggle(folder, true);
        return to;
    }

    /** Что станет битым после удаления — для подтверждения. Читает полные тексты Markdown. */
    async function impactOf(path: string): Promise<ReturnType<typeof deleteImpact>> {
        const all = entries.value.map((e) => e.path);
        const markdown = new Map<string, string>();
        await Promise.all(
            all
                .filter((p) => p.endsWith('.md'))
                .map(async (p) => markdown.set(p, (await port.value?.read(p)) ?? '')),
        );
        return deleteImpact(path, markdown, all);
    }

    async function remove(path: string): Promise<void> {
        if (!port.value) return;
        await port.value.remove(path);
        if (selected.value === path || selected.value?.startsWith(`${path}/`))
            selected.value = null;
        await changed();
    }

    return {
        members,
        links,
        resolve,
        openText,
        openLink,
        save,
        createTaskFromSelection,
        port,
        entries,
        showAll,
        expanded,
        selected,
        onChange,
        tree,
        name,
        trail,
        templates,
        sectionPaths,
        load,
        select,
        toggle,
        editable,
        targetFolder,
        labelOf,
        create,
        createFolder,
        rename,
        move,
        impactOf,
        remove,
    };
});
