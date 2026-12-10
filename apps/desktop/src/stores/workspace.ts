import {
    type AiSettings,
    buildTree,
    type CommitGroup,
    DEFAULT_AI,
    deleteImpact,
    describeMove,
    describeRemove,
    describeRevert,
    DOC_FIELD_ORDER,
    docTemplate,
    findTrail,
    FOLDER_NOTE,
    LinkGraph,
    linkOptions,
    localDate,
    type MemberOption,
    memberOptions,
    type MessageExtra,
    moveTarget,
    parseMarkdown,
    parseYaml,
    planCreate,
    planCreateFromTemplate,
    planLinkRewrite,
    planMove,
    planRename,
    serializeMarkdown,
    type StatusInfo,
    statusInfo,
    taskFromSelection,
    taskLabel,
    type TreeEntry,
    type TreeNode,
    type WorkspaceAgent,
    workspaceAgents,
    workspaceAi,
    workspaceStatuses,
} from '@pixo/core';
import { isTauri } from '@tauri-apps/api/core';
import { defineStore } from 'pinia';
import { computed, ref, shallowRef, watch } from 'vue';

import type { HistoryEntry } from '../files/types';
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
    /** Операция из нескольких файлов — подписчик (синхронизация) коммитит её одним коммитом. */
    const onGroup = shallowRef<(group: CommitGroup) => void>(() => {});
    /** Полные тексты Markdown — для графа ссылок и их переписи. */
    const texts = shallowRef<Map<string, string>>(new Map());
    /** Сколько ссылок переписала последняя операция. */
    const lastRewrite = ref<{ links: number; files: number } | null>(null);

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
        texts.value = next
            ? await next.readMany(
                  entries.value.filter((e) => e.path.endsWith('.md')).map((e) => e.path),
              )
            : new Map<string, string>();
        await loadSections();
        members.value = memberOptions(next ? await next.read('access.yml') : null);
        const yml = next ? await next.read('workspace.yml') : null;
        statuses.value = workspaceStatuses(yml);
        ai.value = workspaceAi(yml);
        aiIgnore.value = next ? await next.read('.aiignore') : null;
        const configs = await loadAgentFiles(next);
        agentFiles.value = configs;
        agents.value = workspaceAgents(configs, yml);
        agentNames.value = agentLabels(configs);
        if (selected.value) await loadHistory(selected.value);
        if (selected.value && !paths.value.has(selected.value)) selected.value = null;
    }

    /** Участники для `@` из `access.yml`. */
    const members = ref<MemberOption[]>([]);
    /** Подсказки для `[[`: документы и задачи. */
    const links = computed(() => linkOptions(entries.value));
    /** Граф ссылок по полным текстам: обратные ссылки и связанные задачи (панель документа — P-13). */
    const graph = computed(() => new LinkGraph(texts.value, paths.value));
    const resolver = computed(() => graph.value.resolver);
    /** Есть ли файл по цели ссылки. */
    const resolve = (target: string): boolean => resolver.value.resolve(target) !== null;

    /** Полный текст открытого файла (снимок хранит только начало). */
    const openText = ref<string | null>(null);
    watch(selected, async (path) => {
        openText.value = path && port.value ? await port.value.read(path) : null;
        await loadHistory(path);
    });

    /** Статусы задач из workspace.yml — подписи и тона бейджей. */
    const statuses = ref<StatusInfo[]>([]);
    /** Раздел `ai` из workspace.yml: модель ответов, смысловой поиск. */
    const ai = ref<AiSettings>(DEFAULT_AI);
    /** Текст `.aiignore`: эти пути не попадают в смысловой поиск и к агентам. */
    const aiIgnore = ref<string | null>(null);
    /** Агент → имя из его конфига: «Агент сводок». */
    const agentNames = ref<Record<string, string>>({});
    /** История открытого файла, новые сверху. */
    const history = ref<HistoryEntry[]>([]);

    /** Включённые агенты пространства (`agents/*.yml`) — для запуска из приложения (P-33). */
    const agents = shallowRef<WorkspaceAgent[]>([]);
    /** Тексты всех `agents/*.yml`, включая выключенных и битых, — экран настройки агента (P-36). */
    const agentFiles = shallowRef<Map<string, string>>(new Map());

    async function loadAgentFiles(source: WorkspacePort | null): Promise<Map<string, string>> {
        if (!source) return new Map();
        const files = entries.value
            .filter((e) => /^agents\/[^/]+\.yml$/.test(e.path))
            .map((e) => e.path);
        return source.readMany(files);
    }

    /** Агент → имя из конфига, включая выключенных: их правки остаются в истории. */
    function agentLabels(files: ReadonlyMap<string, string>): Record<string, string> {
        const names: Record<string, string> = {};
        for (const [path, text] of files) {
            const parsed = parseYaml(text);
            const name = parsed.success ? parsed.file.data.name : undefined;
            if (typeof name === 'string')
                names[path.slice('agents/'.length, -'.yml'.length)] = name;
        }
        return names;
    }

    async function loadHistory(path: string | null): Promise<void> {
        history.value = path && port.value ? await port.value.history(path, 50) : [];
    }

    /** Правая панель (M2): связанные задачи — карточки со статусом. */
    const linkedTasks = computed(() => {
        if (!selected.value) return [];
        return graph.value.linkedTasks(selected.value).map((path) => {
            const parsed = parseMarkdown(texts.value.get(path) ?? '');
            const data = parsed.success ? parsed.file.data : {};
            return {
                path,
                id: taskLabel(data.id),
                title: typeof data.title === 'string' ? data.title : path,
                status: statusInfo(data.status, statuses.value),
            };
        });
    });

    /** Правая панель: обратные ссылки из документов и спринтов (задачи — в «Связанных задачах»). */
    const backlinkItems = computed(() => {
        if (!selected.value) return [];
        return graph.value
            .backlinks(selected.value)
            .filter(({ source }) => !source.startsWith('tasks/'))
            .map(({ source }) => ({
                path: source,
                label: source.startsWith('sprints/')
                    ? `Спринт ${source.slice('sprints/'.length, -3)}`
                    : labelOf(source),
            }));
    });

    /** Кто сделал запись истории: агент — по имени из конфига, человек — по имени в git. */
    function historyAuthor(entry: HistoryEntry): string {
        if (entry.agent) return agentNames.value[entry.agent] ?? `Агент ${entry.agent}`;
        return entry.author;
    }

    /** «Сравнить»: версия из истории и текущий текст. */
    async function compareWith(entry: HistoryEntry): Promise<{ before: string; after: string }> {
        const before = (await port.value?.readAtCommit(entry.commit, entry.path)) ?? '';
        return { before, after: openText.value ?? '' };
    }

    /** «Вернуть эту версию»: текст из истории — в файл, отдельным коммитом. */
    async function revert(entry: HistoryEntry): Promise<void> {
        const path = selected.value;
        if (!port.value || !path) return;
        const text = (await port.value.readAtCommit(entry.commit, entry.path)) ?? '';
        await port.value.write(path, text);
        openText.value = text;
        onGroup.value({ paths: [path], summary: describeRevert(path, entry.commit) });
        await changed();
    }

    /** Переход по ссылке `[[…]]`. `false` — цели нет. */
    function openLink(target: string): boolean {
        const path = resolver.value.resolve(target);
        if (path === null) return false;
        select(path);
        return true;
    }

    /**
     * Автосохранение из редактора и правки карточек: на диск, затем коммит по бездействию
     * (через onChange). `null` — удалить файл.
     */
    async function save(path: string, text: string | null): Promise<void> {
        if (!port.value) return;
        await port.value.write(path, text);
        const next = new Map(texts.value);
        if (text === null) next.delete(path);
        else next.set(path, text);
        texts.value = next;
        if (selected.value === path) openText.value = text;
        await changed();
    }

    /** Несколько файлов одной операцией — один коммит (массовые действия в списке задач). */
    async function saveGroup(
        changes: ReadonlyMap<string, string>,
        summary: string,
        extra?: MessageExtra,
    ): Promise<void> {
        if (!port.value || changes.size === 0) return;
        const next = new Map(texts.value);
        for (const [path, text] of changes) {
            await port.value.write(path, text);
            next.set(path, text);
        }
        texts.value = next;
        if (selected.value && changes.has(selected.value))
            openText.value = changes.get(selected.value) ?? null;
        onGroup.value({ paths: [...changes.keys()], summary, ...(extra ? { extra } : {}) });
        await changed();
    }

    /** Роль участника из `access.yml`; нет в списке — `null`. */
    function roleOf(login: string): string | null {
        return members.value.find((m) => m.login === login)?.role ?? null;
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

    /** Открыть файл на строке (сноски «Спросить», M5): `nonce` — чтобы повторный переход сработал. */
    const reveal = ref<{ path: string; line: number; nonce: number } | null>(null);

    function select(path: string, line?: number | null): void {
        if (line) reveal.value = { path, line, nonce: (reveal.value?.nonce ?? 0) + 1 };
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

    /** Документ из загруженного файла (E-06): готовый Markdown — в репозиторий, файл открыт. */
    async function importDocument(dir: string, title: string, markdown: string): Promise<string> {
        if (!port.value) throw new Error('Пространство не подключено');
        const plan = planCreate(dir, title, paths.value, null);
        // planCreate даёт канонический frontmatter с названием; тело — конвертация без «# Название».
        const body = markdown.replace(/^# .*\n/, '').trimStart();
        const text = plan.text.replace(/\n$/, `\n${body}\n`);
        await port.value.write(plan.path, text);
        await changed();
        select(plan.path);
        return plan.path;
    }

    /** Новый документ из формы шаблона (E-03): поля → заготовка → канонический файл. */
    async function createFromTemplate(
        dir: string,
        title: string,
        formId: string,
        values: Record<string, string>,
    ): Promise<string | null> {
        const template = docTemplate(formId);
        if (!template || !port.value) return null;
        const plan = planCreateFromTemplate(dir, title, paths.value, template, values, localDate());
        if ('error' in plan) return plan.error;
        await port.value.write(plan.path, plan.text);
        await changed();
        select(plan.path);
        return null;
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
    /**
     * Перенос или переименование файла или папки (M2): ссылки на всё перенесённое переписываются,
     * операция — один коммит вместе с переписанными файлами.
     */
    async function relocate(from: string, to: string): Promise<void> {
        if (!port.value) return;
        const moves = planMove(from, to, paths.value);
        const rewrite = planLinkRewrite(moves, texts.value, paths.value);
        if (to !== from) await port.value.move(from, to);
        for (const [path, text] of rewrite.texts) await port.value.write(path, text);
        lastRewrite.value = { links: rewrite.links, files: rewrite.texts.size };
        onGroup.value({
            paths: [...new Set([...moves.flat(), ...rewrite.texts.keys()])],
            summary: describeMove(from, to),
        });
        const wasSelected = selected.value;
        await changed();
        if (wasSelected === from || wasSelected?.startsWith(`${from}/`)) {
            select(to + wasSelected.slice(from.length));
        }
    }

    /**
     * Переименование: новое имя на диске из названия и новая подпись — `title` документа или
     * `index.md` папки. Ссылки на старое имя переписываются.
     */
    async function rename(node: TreeNode, title: string): Promise<string> {
        if (!port.value) throw new Error('Пространство не подключено');
        const clean = title.trim();
        const notePath = node.kind === 'folder' ? `${node.path}/${FOLDER_NOTE}` : node.path;
        if (notePath.endsWith('.md')) {
            const current = (await port.value.read(notePath)) ?? '';
            const parsed = parseMarkdown(current);
            const file = parsed.success ? parsed.file : { data: {}, body: current, source: null };
            const text = serializeMarkdown(
                { ...file, data: { ...file.data, title: clean } },
                DOC_FIELD_ORDER,
            );
            await port.value.write(notePath, text);
            texts.value = new Map(texts.value).set(notePath, text);
        }
        const to = planRename(node.path, clean, paths.value, node.kind === 'folder');
        await relocate(node.path, to);
        return to;
    }

    /** Перенос в папку (drag-and-drop). `null` — сюда нельзя. */
    async function move(path: string, folder: string): Promise<string | null> {
        if (!port.value) return null;
        if (rootOf(folder) !== rootOf(path)) return null;
        const to = moveTarget(path, folder);
        if (to === null || paths.value.has(to)) return null;
        await relocate(path, to);
        toggle(folder, true);
        return to;
    }

    /** Что станет битым после удаления — для подтверждения. */
    function impactOf(path: string): Promise<ReturnType<typeof deleteImpact>> {
        return Promise.resolve(deleteImpact(path, texts.value, [...paths.value]));
    }

    /** Удаление файла или папки целиком — один коммит. */
    async function remove(path: string): Promise<void> {
        if (!port.value) return;
        const removed = [...paths.value].filter((p) => p === path || p.startsWith(`${path}/`));
        await port.value.remove(path);
        if (selected.value === path || selected.value?.startsWith(`${path}/`))
            selected.value = null;
        onGroup.value({ paths: removed, summary: describeRemove(path) });
        await changed();
    }

    return {
        onGroup,
        reveal,
        ai,
        aiIgnore,
        agents,
        agentFiles,
        texts,
        graph,
        lastRewrite,
        members,
        statuses,
        agentNames,
        history,
        linkedTasks,
        backlinkItems,
        historyAuthor,
        compareWith,
        revert,
        links,
        resolve,
        openText,
        openLink,
        save,
        saveGroup,
        roleOf,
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
        createFromTemplate,
        importDocument,
        createFolder,
        rename,
        move,
        impactOf,
        remove,
    };
});
