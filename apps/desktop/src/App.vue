<script setup lang="ts">
import {
    type AppNotification,
    type BulkAction,
    codeChip,
    formulaText,
    type Framework,
    frameworkLabel,
    moscowDate,
    plural,
    type Role,
    type SlashCommand,
    type TreeNode,
} from '@pixo/core';
import {
    ChevronLeft,
    FileCode,
    FileText,
    History,
    PanelLeftClose,
    PanelLeftOpen,
} from 'lucide-vue-next';
import { getActivePinia } from 'pinia';
import { computed, createApp, nextTick, onMounted, ref, watch } from 'vue';

import AgentConfigView from './agent/AgentConfigView.vue';
import ProposalsView from './agent/ProposalsView.vue';
import ArtifactCreateDialog from './artifacts/ArtifactCreateDialog.vue';
import ArtifactFrame from './artifacts/ArtifactFrame.vue';
import ArtifactPanel from './artifacts/ArtifactPanel.vue';
import AskPanel from './ask/AskPanel.vue';
import BacklogView from './backlog/BacklogView.vue';
import BoardView from './board/BoardView.vue';
import CalendarView from './calendar/CalendarView.vue';
import ConnectView from './connect/ConnectView.vue';
import type { ArtifactMount } from './editor/live-preview';
import CompareDialog from './files/CompareDialog.vue';
import DocPanel from './files/DocPanel.vue';
import DocumentView from './files/DocumentView.vue';
import FileDialogs from './files/FileDialogs.vue';
import FileTree from './files/FileTree.vue';
import { convertFile } from './files/import-files';
import type { FileDialog, HistoryEntry } from './files/types';
import { currentIdentity } from './identity';
import ImportWizard from './import/ImportWizard.vue';
import AppHeader from './layout/AppHeader.vue';
import AppRail from './layout/AppRail.vue';
import AppShell from './layout/AppShell.vue';
import type { SectionId, SettingsTab } from './layout/sections';
import TaskList from './list/TaskList.vue';
import NotificationsMenu from './notify/NotificationsMenu.vue';
import SearchBox from './search/SearchBox.vue';
import AccessView from './settings/AccessView.vue';
import SettingsNav from './settings/SettingsNav.vue';
import NewSprintDialog from './sprints/NewSprintDialog.vue';
import SprintView from './sprints/SprintView.vue';
import { useAccessStore } from './stores/access';
import { useAgentStore } from './stores/agent';
import { useAgentConfigStore } from './stores/agent-config';
import { type CreateDraft, useArtifactAuthorStore } from './stores/artifact-author';
import { useArtifactStore } from './stores/artifacts';
import { useAskStore } from './stores/ask';
import { useBacklogStore } from './stores/backlog';
import { useBoardStore } from './stores/board';
import { useCodeStore } from './stores/code';
import { PREVIEW_SIZE, useImportStore } from './stores/import';
import { type LaunchOutcome, useLaunchStore } from './stores/launch';
import { useListStore } from './stores/list';
import { useNotificationsStore } from './stores/notifications';
import { useSearchStore } from './stores/search';
import { useSprintStore } from './stores/sprint';
import { useSyncStore } from './stores/sync';
import { useTaskStore } from './stores/task';
import { useUpdatesStore } from './stores/updates';
import { useWorkspaceStore } from './stores/workspace';
import ConflictDialog from './sync/ConflictDialog.vue';
import type { SyncTone } from './sync/types';
import TaskView from './tasks/TaskView.vue';
import { PxBanner, PxButton, PxEmptyState } from './ui';

const section = ref<SectionId>('docs');

const sync = useSyncStore();
const workspace = useWorkspaceStore();
const task = useTaskStore();
const launch = useLaunchStore();

// Настройки пространства (M10): «Участники и доступ» (P-22), «Агенты» (P-36).
const settingsTab = ref<SettingsTab>('access');
const agentConfig = useAgentConfigStore();
watch(settingsTab, (tab) => {
    if (tab === 'agents' && agentConfig.form === null && !agentConfig.loadError)
        void agentConfig.select();
});

async function saveAgent(): Promise<void> {
    const error = await agentConfig.save();
    if (error) sync.notify(error);
    else if (agentConfig.saved)
        sync.notify(`MR !${agentConfig.saved.number} открыт: агент — на утверждении`);
}

// Личный агент (E-02): сохраняется на этом компьютере, без MR.
function savePersonalAgent(): void {
    agentConfig.savePersonal();
    sync.notify('Личный агент сохранён на этом компьютере');
}

// Кодовые репозитории (P-37): события раз в 5 минут, правило статусов для моих задач.
const code = useCodeStore();
watch(
    () => workspace.port,
    (port) => {
        if (port) code.start((text) => sync.notify(text));
        else code.stop();
    },
    { immediate: true },
);

/**
 * Песочница артефакта в «Просмотре» документа (P-38): `![[x.artifact]]` → рамка ArtifactFrame,
 * смонтированная своим приложением Vue с общим Pinia (виджет CodeMirror живёт вне дерева App).
 */
const artifacts = useArtifactStore();
const pinia = getActivePinia();
let artifactApps = 0;
const mountArtifact: ArtifactMount = (target, el) => {
    const path = artifacts.pathOf(target);
    if (!path || !pinia) {
        el.textContent = `Артефакт «${target}» не найден`;
        el.classList.add('cm-embed');
        return () => {};
    }
    const app = createApp(ArtifactFrame, { path });
    // Своё пространство id (useId): иначе совпадут с основным приложением и подписи окон спутаются.
    artifactApps += 1;
    app.config.idPrefix = `artifact-${artifactApps}`;
    app.use(pinia);
    app.mount(el);
    return () => app.unmount();
};

/** «Создать ветку»: команда — в буфер обмена. */
async function copyBranch(command: string): Promise<void> {
    try {
        await navigator.clipboard.writeText(command);
        sync.notify(`Скопировано: ${command}`);
    } catch {
        sync.notify(`Выполните в репозитории: ${command}`);
    }
}

/** Итог запуска агента — уведомлением; предложения ждут в разделе «Агенты» (P-35). */
function reportLaunch(label: string, outcome: LaunchOutcome): void {
    if (outcome.error) sync.notify(outcome.error);
    else if (!outcome.record) sync.notify(`${label}: менять нечего`);
    else if (outcome.record.changes.length === 0)
        sync.notify(`${label}: правила отклонили все действия — подробности в разделе «Агенты»`);
    else {
        const n = outcome.record.changes.length;
        sync.notify(
            `${label}: ${n} ${plural(n, 'файл', 'файла', 'файлов')} на решение — в разделе «Агенты»`,
        );
    }
}

/** Запуск агента на открытой задаче (P-33). */
async function launchOnTask(name: string): Promise<void> {
    const agent = launch.forTask.find((a) => a.name === name);
    const path = task.path;
    if (!agent || !path || !task.card) return;
    const id = task.card.id ?? path.slice('tasks/'.length, -'.md'.length);
    reportLaunch(
        agent.label,
        await launch.start(agent, { kind: 'task', id, title: task.card.title, path }),
    );
}

/** Запуск агента на всём пространстве с доски (P-34): сводки, разбор новых задач. */
async function launchOnWorkspace(name: string): Promise<void> {
    const agent = launch.forWorkspace.find((a) => a.name === name);
    if (!agent) return;
    reportLaunch(agent.label, await launch.start(agent, { kind: 'workspace', date: moscowDate() }));
}

/** «Принять» / «Поправить» предложение: коммит с Agent:; при правке — открыть файл исходником. */
async function acceptProposal(id: string, edit = false): Promise<void> {
    const label = launch.proposals.find((p) => p.id === id)?.agentLabel ?? 'Агент';
    const result = await launch.accept(id, edit);
    if (result.error) {
        sync.notify(result.error);
        return;
    }
    if (result.count > 0)
        sync.notify(
            `${label}: изменения записаны (${result.count} ${plural(result.count, 'файл', 'файла', 'файлов')})`,
        );
    if (result.open) {
        section.value = 'docs';
        workspace.select(result.open);
        await nextTick();
        taskSource.value = true;
    }
}

const notifications = useNotificationsStore();
const board = useBoardStore();
const backlog = useBacklogStore();
const agent = useAgentStore();
// Агенты ищутся при первом открытии бэклога.
watch(section, (next) => {
    if (next === 'backlog' && !agent.detected) void agent.detect();
});
const sprints = useSprintStore();
const list = useListStore();
const importer = useImportStore();
const search = useSearchStore();
const ask = useAskStore();
const searchTab = ref<'find' | 'ask'>('find');
// Ключ проверяется при первом открытии вкладки «Спросить».
watch(searchTab, (tab) => {
    if (tab === 'ask') void ask.ensureAgent();
});
async function askQuestion(text: string): Promise<void> {
    await ask.ask(text);
}
const access = useAccessStore();
const updates = useUpdatesStore();

/** Пространство подключено — перезапуск интерфейса с новыми настройками. */
function reload(): void {
    window.location.reload();
}
watch(section, (next) => {
    if (next === 'settings') void access.load();
});

async function proposeRole(login: string, role: Role | null): Promise<void> {
    try {
        const url = await access.changeRole(login, role);
        if (url) sync.notify(`Смена роли отправлена на утверждение: ${url}`);
    } catch (error) {
        sync.notify(
            `Не удалось предложить смену роли: ${error instanceof Error ? error.message : String(error)}`,
        );
    }
}

async function inviteMember(login: string, role: Role): Promise<void> {
    try {
        const url = await access.invite(login, role);
        if (url) sync.notify(`${login} приглашён, роль — на утверждении: ${url}`);
    } catch (error) {
        sync.notify(error instanceof Error ? error.message : String(error));
    }
}

/** «Изменить» правила ролей — access.yml в редакторе (уйдёт на утверждение при синхронизации). */
function editRoles(): void {
    section.value = 'docs';
    workspace.showAll = true;
    workspace.select('access.yml');
}

/** Результат поиска: задача — карточка, документ — в разделе документов. */
function openSearchHit(path: string, line: number | null = null): void {
    section.value = 'docs';
    workspace.select(path, line);
}
const importOpen = ref(false);
async function startImport(): Promise<void> {
    await importer.open();
    importOpen.value = true;
}
const sprintIds = computed(() =>
    [...workspace.texts.keys()]
        .filter((p) => /^sprints\/[^/]+\.md$/.test(p))
        .map((p) => p.slice('sprints/'.length, -3))
        .sort(),
);

async function runBulk(action: BulkAction): Promise<void> {
    const result = await list.bulk(action);
    // Превышение ёмкости разрешено — с предупреждением (M4 п. 2).
    if (action.kind === 'set' && action.field === 'sprint' && action.value) {
        const warning = sprints.capacityWarning(action.value);
        if (warning) sync.notify(warning);
    }
    if (result.changed > 0)
        sync.notify(
            `Изменено ${result.changed} ${plural(result.changed, 'задача', 'задачи', 'задач')} одним коммитом`,
        );
    if (result.skipped.length > 0) sync.notify(`Пропущены: ${result.skipped.join('; ')}`);
}
/** На доске или в бэклоге открыли карточку задачи — показываем её со ссылкой назад. */
const boardTask = ref(false);
const taskSections = new Set<SectionId>(['board', 'backlog']);
watch(section, () => (boardTask.value = false));

function openFromBoard(path: string): void {
    workspace.select(path);
    boardTask.value = true;
}

/** Переход из карточки: задача на доске остаётся на доске, документ — в разделе документов. */
function openPath(path: string): void {
    if (taskSections.has(section.value) && path.startsWith('tasks/')) openFromBoard(path);
    else {
        section.value = 'docs';
        workspace.select(path);
    }
}

// Спринты (M4).
const newSprintOpen = ref(false);
async function createSprint(goal: string, capacity: number | null): Promise<void> {
    const path = await sprints.create(goal, capacity);
    if (path) {
        section.value = 'docs';
        workspace.select(path);
    }
}
function openSprint(id: string): void {
    const info = sprints.list.find((s) => s.id === id);
    if (info) openFromBoard(info.path);
}
async function startSprint(): Promise<void> {
    const id = sprints.sprint?.id;
    const error = id ? await sprints.start(id) : null;
    if (error) sync.notify(error);
}
async function closeSprint(moveTo: string | null, startNext: boolean): Promise<void> {
    const id = sprints.sprint?.id;
    if (!id) return;
    const error = await sprints.close(id, moveTo, startNext);
    sync.notify(error ?? `Спринт ${id} закрыт, итоги — в файле спринта`);
}
async function assembleSprint(id: string, paths: string[]): Promise<void> {
    const warning = await sprints.assemble(id, paths);
    sync.notify(warning ?? `В спринт ${id} добавлено задач: ${paths.length}`);
}

async function applyWhatIf(): Promise<void> {
    const files = await backlog.applyWhatIf();
    if (files > 0)
        sync.notify(
            `Черновик применён: ${files} ${plural(files, 'файл', 'файла', 'файлов')} одним коммитом`,
        );
}

async function suggestEstimates(): Promise<void> {
    const message = await backlog.suggest();
    if (message) sync.notify(message);
}
async function confirmEstimates(): Promise<void> {
    const count = await backlog.confirmAll();
    if (count > 0)
        sync.notify(
            `Оценки ИИ подтверждены в ${count} ${plural(count, 'задаче', 'задачах', 'задачах')}`,
        );
}

async function switchFramework(next: Exclude<Framework, 'custom'>): Promise<void> {
    if (await backlog.setFramework(next))
        sync.notify(
            `Формула — ${next.toUpperCase()}. Правка workspace.yml уйдёт на утверждение администратору при синхронизации`,
        );
}

async function createFromBoard(title: string, status: string | undefined): Promise<void> {
    const path = await board.create(title, status);
    if (path && status === undefined) sync.notify(`Задача «${title.trim()}» создана в бэклоге`);
}

/** Автор уведомления: агент — по имени из конфига. */
function actorName(actor: string): string {
    if (!actor.startsWith('agent:')) return actor;
    const name = actor.slice('agent:'.length);
    return workspace.agentNames[name] ?? `Агент ${name}`;
}

function openNotification(item: AppNotification): void {
    notifications.markRead(item.id);
    section.value = 'docs';
    workspace.select(item.open);
}

// После каждого pull — пространство перечитывается (пришли чужие файлы: слитый MR, импорт) и
// разбираются новые коммиты (M9).
watch(
    () => sync.state?.lastSyncedAt,
    async () => {
        await workspace.load();
        await notifications.refresh();
    },
);
/** Задача или спринт открыты исходником в редакторе вместо карточки; сбрасывается при смене файла. */
const taskSource = ref(false);

// Сворачивание колонок (по итогам пилота: дерево и история версий не сворачивались).
const treeCollapsed = ref(false);
const panelCollapsed = ref(false);
watch(
    () => workspace.selected,
    () => (taskSource.value = false),
);
onMounted(async () => {
    updates.start();
    sync.start();
    // Правка файлов из дерева — коммит по бездействию и счётчик на кнопке синхронизации.
    workspace.onChange = () => {
        sync.noteEdit();
        void sync.refresh();
    };
    // Переименование со ссылками, удаление папки — одним коммитом.
    workspace.onGroup = (group) => sync.group(group);
    await workspace.load();
    await notifications.refresh();
});

const breadcrumbs = computed(() => {
    if (section.value === 'settings')
        return ['Настройки', settingsTab.value === 'agents' ? 'Агенты' : 'Участники и доступ'];
    if (section.value === 'backlog' && !boardTask.value) return ['Бэклог'];
    if (section.value === 'board' && !boardTask.value) {
        const sprint = board.board.sprint;
        return ['tasks', sprint ? `Спринт ${sprint.id}` : 'Доска'];
    }
    return workspace.trail.length > 0
        ? workspace.trail.map((node) => node.label)
        : ['Pixo Workspace'];
});
const openFile = computed(() => {
    const node = workspace.trail.at(-1);
    return node?.kind === 'file' ? node : null;
});

// Диалоги операций с файлами.
const fileDialog = ref<FileDialog | null>(null);
function askCreate(kind: 'create' | 'folder'): void {
    const folder = workspace.targetFolder();
    fileDialog.value = { kind, folder, folderLabel: workspace.labelOf(folder) };
}

async function askRemove(node: TreeNode): Promise<void> {
    const impact = await workspace.impactOf(node.path);
    fileDialog.value = {
        kind: 'delete',
        node,
        files: impact.files.length,
        links: impact.links,
        sources: impact.sources,
    };
}

async function submitFile(value: {
    title: string;
    template: string | null;
    folder: boolean;
    form: { id: string; values: Record<string, string> } | null;
    file: { name: string; bytes: Uint8Array } | null;
}): Promise<void> {
    const dialog = fileDialog.value;
    fileDialog.value = null;
    if (!dialog) return;
    if (dialog.kind === 'create' || dialog.kind === 'folder') {
        if (value.folder) await workspace.createFolder(dialog.folder, value.title);
        else if (value.file) {
            // Импорт (E-06): Word/Excel → Markdown → обычный документ в текущей папке.
            try {
                const converted = await convertFile(value.file);
                await workspace.importDocument(dialog.folder, value.title, converted.markdown);
                sync.notify(
                    converted.warning
                        ? `${value.file.name}: ${converted.warning}`
                        : `${value.file.name} импортирован`,
                );
            } catch (e) {
                sync.notify(e instanceof Error ? e.message : String(e));
            }
        } else if (value.form) {
            const error = await workspace.createFromTemplate(
                dialog.folder,
                value.title,
                value.form.id,
                value.form.values,
            );
            if (error) sync.notify(error);
        } else await workspace.create(dialog.folder, value.title, value.template);
    }
    if (dialog.kind === 'rename') await workspace.rename(dialog.node, value.title);
    if (dialog.kind === 'delete') await workspace.remove(dialog.node.path);
}

// «Сравнить» из истории: версия и текущий текст.
const comparison = ref<{
    title: string;
    before: string;
    after: string;
    entry: HistoryEntry;
} | null>(null);

async function compare(entry: HistoryEntry): Promise<void> {
    const { before, after } = await workspace.compareWith(entry);
    comparison.value = { title: `Сравнение с версией «${entry.summary}»`, before, after, entry };
}

async function revertCompared(): Promise<void> {
    const entry = comparison.value?.entry;
    comparison.value = null;
    if (entry) await workspace.revert(entry);
}

function openLink(target: string): void {
    if (!workspace.openLink(target)) sync.notify(`Нет файла «${target}»`);
    else if (taskSections.has(section.value) && !workspace.selected?.startsWith('tasks/'))
        section.value = 'docs';
}

/** Команды `/` без готовой вставки. */
async function runCommand(
    command: SlashCommand,
    selection: string,
    replace: (insert: string) => void,
): Promise<void> {
    if (command.id === 'task-from-selection') {
        const link = await workspace.createTaskFromSelection(selection, currentIdentity().login);
        if (link) replace(link);
        else sync.notify('Выделите текст будущей задачи — хотя бы три символа');
    } else if (command.id === 'artifact') {
        const path = workspace.selected;
        if (!path) return;
        artifactCreate.value = { documentPath: path, replace, draft: null };
    }
}

// Артефакты словами (P-39): «/артефакт» — диалог создания; «Изменить словами» — панель справа.
const author = useArtifactAuthorStore();
const artifactCreate = ref<{
    documentPath: string;
    replace: (insert: string) => void;
    draft: CreateDraft | null;
} | null>(null);
const artifactCreateOpen = computed({
    get: () => artifactCreate.value !== null,
    set: (value) => {
        if (!value) artifactCreate.value = null;
    },
});

async function createArtifact(request: string): Promise<void> {
    const current = artifactCreate.value;
    if (!current || !request.trim() || author.running) return;
    const draft = await author.create(request, current.documentPath);
    if (draft && artifactCreate.value === current) current.draft = draft;
}

async function insertArtifact(): Promise<void> {
    const current = artifactCreate.value;
    if (!current?.draft) return;
    const embed = await author.insert(current.draft);
    // Отдельной строкой под курсором — так встраивание рисуется песочницей.
    current.replace(`\n${embed}\n`);
    sync.notify(`Артефакт вставлен: ${current.draft.path}`);
    artifactCreate.value = null;
}

// Сменили файл — панель артефакта закрывается (кроме открытого файла самого артефакта).
watch(
    () => workspace.selected,
    (path) => {
        if (author.editing && path !== author.editing) author.close();
    },
);

watch(
    () => workspace.lastRewrite,
    (rewrite) => {
        if (rewrite && rewrite.links > 0) {
            sync.notify(
                `Ссылки обновлены: ${rewrite.links} в ${rewrite.files} ${plural(rewrite.files, 'файле', 'файлах', 'файлах')}`,
            );
        }
    },
);

// Конфликт после синхронизации — сразу диалог; «Отложить» закрывает, «Решить» в шапке открывает снова.
const conflictOpen = ref(false);
watch(
    () => sync.conflicts,
    (conflicts) => (conflictOpen.value = conflicts.length > 0),
);

const syncTone = computed<SyncTone>(() => {
    const phase = sync.state?.phase;
    if (phase === 'offline') return 'offline';
    if (phase === 'conflict' || phase === 'rejected' || phase === 'error') return 'problem';
    return sync.state?.lastSyncedAt ? 'ok' : 'none';
});
</script>

<template>
    <AppShell :narrow="treeCollapsed">
        <template #rail>
            <AppRail
                v-model:active="section"
                user-name="Гость"
                :counts="{ agents: launch.pending.length }"
            />
        </template>
        <template
            v-if="workspace.port && section === 'settings'"
            #sidebar
        >
            <SettingsNav v-model:active="settingsTab" />
        </template>
        <template
            v-else-if="workspace.port && section === 'docs'"
            #sidebar
        >
            <button
                type="button"
                class="app__collapse"
                :title="treeCollapsed ? 'Развернуть дерево файлов' : 'Свернуть дерево файлов'"
                :aria-label="treeCollapsed ? 'Развернуть дерево файлов' : 'Свернуть дерево файлов'"
                @click="treeCollapsed = !treeCollapsed"
            >
                <PanelLeftOpen
                    v-if="treeCollapsed"
                    :size="16"
                    :stroke-width="1.8"
                    aria-hidden="true"
                />
                <PanelLeftClose
                    v-else
                    :size="16"
                    :stroke-width="1.8"
                    aria-hidden="true"
                />
            </button>
            <FileTree
                v-if="!treeCollapsed"
                v-model:show-all="workspace.showAll"
                :name="workspace.name"
                :tree="workspace.tree"
                :selected="workspace.selected"
                :expanded="workspace.expanded"
                :can-edit="workspace.editable"
                :sync-status="sync.text"
                :sync-tone="syncTone"
                @select="workspace.select"
                @toggle="workspace.toggle"
                @move="workspace.move"
                @create="askCreate('create')"
                @rename="(node) => (fileDialog = { kind: 'rename', node })"
                @remove="askRemove"
            />
        </template>
        <template #header>
            <AppHeader
                :breadcrumbs="breadcrumbs"
                :pending-changes="sync.pending"
                :syncing="sync.syncing"
                :sync-disabled="!sync.connected"
                :conflict="sync.conflicts.length > 0"
                @sync="sync.sync()"
                @resolve="conflictOpen = true"
            >
                <template #search>
                    <SearchBox
                        v-model="search.query"
                        v-model:tab="searchTab"
                        :result="search.result"
                        :semantic="search.semantic"
                        @open="openSearchHit"
                        @ask="askQuestion"
                    >
                        <template #ask="{ close }">
                            <AskPanel
                                :availability="ask.availability"
                                :agent-label="ask.agentLabel"
                                :state="ask.state"
                                :answer="ask.answer"
                                :error="ask.error"
                                @ask="askQuestion(search.query)"
                                @open="
                                    (path, line) => {
                                        close();
                                        openSearchHit(path, line);
                                    }
                                "
                            />
                        </template>
                    </SearchBox>
                </template>
                <template #actions>
                    <NotificationsMenu
                        :items="notifications.items"
                        :unread="notifications.unread"
                        :actor-name="actorName"
                        @open="openNotification"
                        @read-all="notifications.markAllRead"
                    />
                </template>
            </AppHeader>
        </template>
        <div
            v-if="sync.notices.length > 0 || updates.available || updates.error"
            class="app__notices"
        >
            <PxBanner
                v-if="updates.available"
                tone="info"
                closable
                @close="updates.dismiss"
            >
                <span class="app__update">
                    Доступна версия {{ updates.available.version }}.
                    <template v-if="updates.progress !== null">
                        Скачиваем{{ updates.progress > 0 ? ` — ${updates.progress} %` : '' }}…
                    </template>
                    <PxButton
                        v-else
                        size="sm"
                        @click="updates.install"
                    >
                        Обновить и перезапустить
                    </PxButton>
                </span>
            </PxBanner>
            <PxBanner
                v-if="updates.error"
                tone="danger"
            >
                {{ updates.error }}
            </PxBanner>
            <PxBanner
                v-for="notice in sync.notices"
                :key="notice.id"
                :tone="notice.text.startsWith('Номер') ? 'warning' : 'info'"
                closable
                @close="sync.dismissNotice(notice.id)"
            >
                {{ notice.text }}
            </PxBanner>
        </div>
        <AgentConfigView
            v-if="workspace.port && section === 'settings' && settingsTab === 'agents'"
            v-model:form="agentConfig.form"
            :list="agentConfig.list"
            :selected="agentConfig.selected"
            :original-yaml="agentConfig.originalYaml"
            :yaml="agentConfig.yaml"
            :problems="agentConfig.problems"
            :dirty="agentConfig.dirty"
            :is-new="agentConfig.isNew"
            :can-propose="agentConfig.canPropose"
            :members="workspace.members"
            :load-error="agentConfig.loadError"
            :saving="agentConfig.saving"
            :saved="agentConfig.saved"
            :trial-running="agentConfig.trialRunning"
            :trial-result="agentConfig.trialResult"
            :trial-error="agentConfig.trialError"
            :personal-mode="agentConfig.personalMode"
            :personal-list="agentConfig.personalList"
            @select="agentConfig.select"
            @select-personal="agentConfig.selectPersonal"
            @create="agentConfig.create"
            @create-form="agentConfig.createFromForm"
            @create-personal-form="agentConfig.createPersonal"
            @create-personal-scratch="agentConfig.createPersonalLabel"
            @save-personal="savePersonalAgent"
            @remove-personal="agentConfig.removePersonal"
            @trial="agentConfig.trial"
            @save="saveAgent"
        />
        <AccessView
            v-else-if="workspace.port && section === 'settings'"
            :rows="access.rows"
            :matrix="access.matrix"
            :checks="access.overview?.checks ?? null"
            :has-code-owners="access.hasCodeOwners"
            :has-policy-ci="access.hasPolicyCi"
            :workspace-name="workspace.name"
            :sections="access.sections"
            :section-members="(repo) => access.overview?.sections.get(repo)?.size ?? 0"
            :members-url="access.overview?.membersUrl ?? null"
            :can-propose="access.canPropose"
            :can-approve="access.canApprove"
            :me="access.me"
            :error="access.error"
            @role="proposeRole"
            @approve="access.approve"
            @invite="inviteMember"
            @edit-roles="editRoles"
        />
        <BoardView
            v-else-if="workspace.port && section === 'board' && !boardTask"
            v-model:scope="board.scope"
            v-model:filter="board.filter"
            :board="board.board"
            :epics="board.epics"
            :targets="board.targets"
            :score-label="`Балл приоритета ${frameworkLabel(board.prioritization)}`"
            :can-plan="sprints.canEdit"
            :agents="launch.forWorkspace"
            :mr-of="(id: string | null) => codeChip(code.forTask(id))?.text ?? null"
            :agent-running="launch.running?.label ?? null"
            @sprint="openSprint"
            @agent="launchOnWorkspace"
            @new-sprint="newSprintOpen = true"
            @move="board.move"
            @open="openFromBoard"
            @create="createFromBoard"
            @import="startImport"
        >
            <template #list>
                <TaskList
                    v-model:filter="list.filterText"
                    :groups="list.groups"
                    :total="list.total"
                    :columns="list.columns"
                    :sort="list.sort"
                    :group="list.group"
                    :selected="list.selected"
                    :errors="list.errors"
                    :views="list.views"
                    :active-view="list.activeView"
                    :statuses="workspace.statuses"
                    :members="workspace.members"
                    :sprints="sprintIds"
                    @sort="list.toggleSort"
                    @column="list.toggleColumn"
                    @group="(field) => (list.group = field)"
                    @select="list.toggleRow"
                    @select-all="list.selectAll"
                    @open="openFromBoard"
                    @bulk="runBulk"
                    @apply="list.apply"
                    @save="list.saveView"
                    @remove="list.removeView"
                />
            </template>
        </BoardView>
        <CalendarView
            v-else-if="workspace.port && section === 'calendar'"
        />
        <ProposalsView
            v-else-if="workspace.port && section === 'agents'"
            :proposals="launch.proposals"
            :agents="workspace.agents"
            :team="launch.team"
            :deciding="launch.deciding"
            @accept="acceptProposal"
            @edit="(id: string) => acceptProposal(id, true)"
            @reject="launch.reject"
            @restore="launch.restore"
            @journal="launch.loadTeam"
        />
        <BacklogView
            v-else-if="workspace.port && section === 'backlog' && !boardTask"
            v-model:epic="backlog.epic"
            v-model:view="backlog.view"
            :backlog="backlog.backlog"
            :columns="backlog.config.columns"
            :framework="backlog.config.framework"
            :formula="formulaText(backlog.config)"
            :epics="backlog.epics"
            :can-edit="backlog.canEdit"
            :what-if="backlog.whatIf"
            :changes="backlog.changes"
            :shifts="backlog.shifts"
            :axes="backlog.axes"
            :points="backlog.points"
            :ai="{
                count: backlog.aiCount,
                candidates: backlog.candidates.length,
                agents: agent.installed,
                agent: agent.kind,
                busy: backlog.estimating,
                reasons: backlog.aiReasons,
            }"
            @open="openFromBoard"
            @value="backlog.setValue"
            @pin="backlog.pin"
            @unpin="backlog.unpin"
            @framework="switchFramework"
            @assemble="assembleSprint"
            @suggest="suggestEstimates"
            @confirm-all="confirmEstimates"
            @agent="agent.choose"
            @values="backlog.setValues"
            @start-what-if="backlog.startWhatIf"
            @apply-what-if="applyWhatIf"
            @reset-what-if="backlog.resetWhatIf"
            @capacity="backlog.setDraftCapacity"
        />
        <SprintView
            v-else-if="openFile && sprints.sprint && !taskSource"
            :sprint="sprints.sprint"
            :dates="sprints.dates"
            :tasks="sprints.tasks"
            :load="sprints.load"
            :burndown="sprints.burndown"
            :statuses="workspace.statuses"
            :can-edit="sprints.canEdit"
            :active="sprints.active"
            :planned="sprints.planned"
            :back="section === 'board' ? 'Доска' : null"
            @start="startSprint"
            @close="closeSprint"
            @open="openPath"
            @source="taskSource = true"
            @back="boardTask = false"
        />
        <TaskView
            v-else-if="openFile && task.card && !taskSource"
            :card="task.card"
            :label="task.label"
            :status="task.status"
            :steps="task.steps"
            :criteria="task.criteria"
            :sprint-days-left="task.sprintDaysLeft"
            :due="task.due"
            :epic="task.epic"
            :documents="task.documents"
            :blockers="task.blockers"
            :activity="task.activity"
            :link-label="task.linkLabel"
            :members="task.members"
            :links="task.links"
            :back="section === 'board' ? 'Доска' : section === 'backlog' ? 'Бэклог' : null"
            :agents="launch.forTask"
            :agent-running="launch.running?.label ?? null"
            :code="task.code"
            :task-options="task.taskOptions"
            :epics="task.epics"
            :sprints="task.sprints"
            @branch="copyBranch"
            @status="task.setStatus"
            @toggle="task.toggle"
            @edit-task="task.editTask"
            @edit-props="task.editProps"
            @comment="task.comment"
            @edit="task.editOwn"
            @remove="task.removeOwn"
            @open="openPath"
            @open-link="openLink"
            @source="taskSource = true"
            @back="boardTask = false"
            @agent="launchOnTask"
        />
        <div
            v-else-if="openFile && openFile.path.endsWith('.artifact.html') && !taskSource"
            class="app__artifact"
        >
            <div class="app__back">
                <PxButton
                    variant="ghost"
                    size="sm"
                    @click="taskSource = true"
                >
                    <template #icon>
                        <FileCode
                            :size="16"
                            :stroke-width="1.8"
                            aria-hidden="true"
                        />
                    </template>
                    Исходник
                </PxButton>
            </div>
            <div class="app__artifact-row">
                <ArtifactFrame
                    :key="openFile.path"
                    class="app__artifact-frame"
                    :path="openFile.path"
                />
                <ArtifactPanel
                    v-if="author.editing === openFile.path"
                    :path="openFile.path"
                    @notify="sync.notify"
                />
            </div>
        </div>
        <div
            v-else-if="openFile && workspace.openText !== null"
            class="app__document"
        >
            <div
                v-if="task.card || sprints.sprint || openFile.path.endsWith('.artifact.html')"
                class="app__back"
            >
                <PxButton
                    variant="ghost"
                    size="sm"
                    @click="taskSource = false"
                >
                    <template #icon>
                        <ChevronLeft
                            :size="16"
                            :stroke-width="1.8"
                            aria-hidden="true"
                        />
                    </template>
                    {{
                        task.card
                            ? 'Карточка задачи'
                            : sprints.sprint
                              ? 'Карточка спринта'
                              : 'Артефакт'
                    }}
                </PxButton>
            </div>
            <DocumentView
                :path="openFile.path"
                :text="workspace.openText"
                :links="workspace.links"
                :members="workspace.members"
                :resolve="workspace.resolve"
                :reveal="workspace.reveal?.path === openFile.path ? workspace.reveal : null"
                :mount-artifact="mountArtifact"
                @save="workspace.save"
                @open-link="openLink"
                @command="runCommand"
                @notice="sync.notify"
            />
            <ArtifactPanel
                v-if="author.editing"
                :key="author.editing"
                :path="author.editing"
                @notify="sync.notify"
            />
            <button
                v-if="panelCollapsed"
                type="button"
                class="app__collapse"
                title="Развернуть историю и связи"
                aria-label="Развернуть историю и связи"
                @click="panelCollapsed = false"
            >
                <History
                    :size="16"
                    :stroke-width="1.8"
                    aria-hidden="true"
                />
            </button>
            <DocPanel
                v-else
                :tasks="workspace.linkedTasks"
                :backlinks="workspace.backlinkItems"
                :history="workspace.history"
                :author="workspace.historyAuthor"
                collapsible
                @collapse="panelCollapsed = true"
                @open="workspace.select"
                @compare="compare"
                @revert="workspace.revert"
            />
        </div>
        <PxEmptyState
            v-else-if="workspace.port"
            title="Выберите документ"
            text="Документы, задачи и спринты — в дереве слева."
        >
            <template #icon>
                <FileText
                    :size="24"
                    :stroke-width="2"
                    aria-hidden="true"
                />
            </template>
        </PxEmptyState>
        <ConnectView
            v-else
            @connected="reload"
        />
        <ArtifactCreateDialog
            v-if="artifactCreate"
            v-model:open="artifactCreateOpen"
            :document-path="artifactCreate.documentPath"
            :running="author.running"
            :error="author.error"
            :draft="artifactCreate.draft"
            @create="createArtifact"
            @insert="insertArtifact"
        />
        <CompareDialog
            :comparison="comparison"
            @close="comparison = null"
            @revert="revertCompared"
        />
        <FileDialogs
            :dialog="fileDialog"
            :templates="workspace.templates"
            @close="fileDialog = null"
            @submit="submitFile"
        />
        <ImportWizard
            v-model:open="importOpen"
            v-model:mapping="importer.mapping"
            :step="importer.step"
            :headers="importer.table?.headers ?? []"
            :plan="importer.plan"
            :statuses="workspace.statuses"
            :types="importer.types"
            :members="workspace.members"
            :sprints="importer.sprints"
            :busy="importer.busy"
            :error="importer.error"
            :result="importer.result"
            :file-name="importer.fileName"
            :preview-size="PREVIEW_SIZE"
            @file="importer.loadFile"
            @step="(step) => (importer.step = step)"
            @submit="importer.submit"
        />
        <NewSprintDialog
            v-model:open="newSprintOpen"
            :length-days="sprints.settings.lengthDays"
            :capacity="sprints.settings.capacity"
            @create="createSprint"
        />
        <ConflictDialog
            v-model:open="conflictOpen"
            :conflicts="sync.conflicts"
            @resolve="sync.resolve"
        />
    </AppShell>
</template>

<style scoped>
.app__artifact {
    display: flex;
    flex-direction: column;
    gap: var(--space-12);
}

.app__artifact-row {
    display: flex;
    flex-wrap: wrap;
    gap: var(--space-24);
    align-items: flex-start;
}

.app__artifact-frame {
    flex: 1 1 var(--proposals-main);
    max-width: var(--content-max);
}

.app__document {
    display: flex;
    flex-wrap: wrap;
    gap: var(--space-24);
    align-items: flex-start;
}

.app__back {
    flex: 0 0 100%;
}

.app__document > .document-view {
    flex: 1 1 0;
    min-width: 0;
}

.app__update {
    display: flex;
    flex-wrap: wrap;
    gap: var(--space-12);
    align-items: center;
}

.app__notices {
    display: flex;
    flex-direction: column;
    gap: var(--space-12);
    margin-bottom: var(--space-24);
}

.app__collapse {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: var(--control-sm);
    height: var(--control-sm);
    margin-bottom: var(--space-8);
    color: var(--text-muted);
    cursor: pointer;
    background: transparent;
    border: 0;
    border-radius: var(--radius-8);
}

.app__collapse:hover,
.app__collapse:focus-visible {
    color: var(--primary);
    background: var(--surface-subtle);
}
</style>
