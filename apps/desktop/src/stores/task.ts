import {
    activityTime,
    branchCommand,
    buildActivity,
    canManageComment,
    codeChip,
    codePhrase,
    commentDir,
    commentStem,
    createComment,
    dayMonth,
    daysLeft,
    editComment,
    parseComment,
    parseMarkdown,
    setTaskDetails,
    setTaskProps,
    setTaskStatus,
    statusInfo,
    statusSteps,
    taskCard,
    type TaskChange,
    taskChanges,
    taskLabel,
    toggleCriterion,
    workspaceTransitions,
} from '@pixo/core';
import { defineStore } from 'pinia';
import { computed, ref, shallowRef, watch } from 'vue';

import { currentIdentity } from '../identity';
import type { ActivityView, TaskCodeView } from '../tasks/types';
import { useCodeStore } from './code';
import { useWorkspaceStore } from './workspace';

/** Сколько записей истории задачи читаем для ленты. */
const HISTORY_LIMIT = 50;

/** Карточка открытой задачи (экран 3): данные из файла, комментарии, история, действия. */
export const useTaskStore = defineStore('task', () => {
    const workspace = useWorkspaceStore();
    const now = ref(Date.now());

    const path = computed(() => {
        const selected = workspace.selected;
        return selected && /^tasks\/[^/]+\.md$/.test(selected) ? selected : null;
    });
    const card = computed(() =>
        path.value && workspace.openText !== null ? taskCard(workspace.openText) : null,
    );
    /** Каталог комментариев: по id, черновик без id — по имени файла. */
    const target = computed(() =>
        path.value ? (card.value?.id ?? path.value.slice('tasks/'.length, -3)) : null,
    );

    const transitions = shallowRef<Record<string, string[]>>({});
    watch(
        () => workspace.port,
        async (port) => {
            transitions.value = workspaceTransitions(
                port ? await port.read('workspace.yml') : null,
            );
        },
        { immediate: true },
    );

    const steps = computed(() =>
        card.value ? statusSteps(card.value.status, workspace.statuses, transitions.value) : [],
    );
    const status = computed(() => statusInfo(card.value?.status, workspace.statuses));

    const criteria = computed(() => {
        const list = card.value?.criteria ?? [];
        return { done: list.filter((c) => c.done).length, total: list.length };
    });

    /** Конец спринта задачи из `sprints/<имя>.md`. */
    const sprintDaysLeft = computed(() => {
        const sprint = card.value?.sprint;
        if (!sprint) return null;
        const parsed = parseMarkdown(workspace.texts.get(`sprints/${sprint}.md`) ?? '');
        const end = parsed.success ? parsed.file.data.end : undefined;
        return typeof end === 'string' ? daysLeft(end, now.value) : null;
    });

    const due = computed(() => (card.value?.due ? `до ${dayMonth(card.value.due)}` : null));

    /** Документы задачи: ссылки `[[…]]`, у которых есть файл. */
    const documents = computed(() =>
        (card.value?.links ?? []).flatMap((link) => {
            const file = workspace.graph.resolver.resolve(link);
            return file ? [{ target: link, path: file, label: workspace.labelOf(file) }] : [];
        }),
    );

    /** Подпись цели ссылки в описании: название документа или сама цель. */
    function linkLabel(link: string): string {
        const file = workspace.graph.resolver.resolve(link);
        return file ? workspace.labelOf(file) : link;
    }

    function taskInfo(id: string) {
        const file = workspace.graph.resolver.resolve(id);
        const parsed = parseMarkdown(file ? (workspace.texts.get(file) ?? '') : '');
        const data = parsed.success ? parsed.file.data : {};
        return {
            id,
            path: file,
            title: typeof data.title === 'string' ? data.title : '',
            status: statusInfo(data.status, workspace.statuses),
        };
    }

    const blockers = computed(() => (card.value?.blockedBy ?? []).map(taskInfo));
    /** Эпик — задача с таким id или просто `EPIC-…`. */
    const epic = computed(() => {
        const id = card.value?.epic;
        if (!id) return null;
        const info = taskInfo(id);
        return info.title ? `${id} · ${info.title}` : id;
    });

    const comments = computed(() => {
        const prefix = target.value ? `${commentDir(target.value)}/` : null;
        if (!prefix) return [];
        return [...workspace.texts]
            .filter(([file]) => file.startsWith(prefix) && file.endsWith('.md'))
            .map(([file, text]) => parseComment(file, text));
    });

    const changes = shallowRef<TaskChange[]>([]);
    watch(
        () => workspace.history,
        async (history) => {
            const port = workspace.port;
            const file = path.value;
            if (!port || !file) {
                changes.value = [];
                return;
            }
            const versions = await Promise.all(
                history.map(async (entry) => ({
                    commit: entry.commit,
                    time: entry.time * 1000,
                    author: workspace.historyAuthor(entry),
                    agent: entry.agent,
                    text: await port.readAtCommit(entry.commit, entry.path),
                })),
            );
            // История обрезана — у самой старой записи нет предыдущей, «создал задачу» неверно.
            const list = taskChanges(versions, workspace.statuses);
            changes.value = history.length >= HISTORY_LIMIT ? list.slice(0, -1) : list;
        },
        { immediate: true },
    );

    function authorName(author: string): { name: string; agent: boolean } {
        if (author.startsWith('agent:')) {
            const agent = author.slice('agent:'.length);
            return { name: workspace.agentNames[agent] ?? `Агент ${agent}`, agent: true };
        }
        return { name: author || 'Без автора', agent: false };
    }

    const me = currentIdentity();
    const role = computed(() => workspace.roleOf(me.login));

    const codeStore = useCodeStore();
    /** События кода задачи (P-37), новые сверху. */
    const codeEvents = computed(() => codeStore.forTask(card.value?.id ?? null));
    const code = computed<TaskCodeView | null>(() =>
        card.value?.id
            ? {
                  chip: codeChip(codeEvents.value),
                  branch: branchCommand(card.value.id, card.value.title),
              }
            : null,
    );

    const activity = computed<ActivityView[]>(() => {
        const fromCode = codeEvents.value.map((event) => ({
            time: event.time,
            view: {
                key: `code:${event.repo}:${event.kind}:${event.ref}`,
                kind: 'code' as const,
                name: event.author || event.repo,
                agent: false,
                when: activityTime(event.time, now.value),
                text: codePhrase(event),
                url: event.url,
            },
        }));
        const base = buildActivity(comments.value, changes.value).map((item) => ({
            time: item.time,
            view: toView(item),
        }));
        return [...base, ...fromCode].sort((a, b) => a.time - b.time).map((x) => x.view);
    });

    function toView(item: ReturnType<typeof buildActivity>[number]): ActivityView {
        const byStem = new Map(comments.value.map((c) => [commentStem(c.path), c]));
        const when = activityTime(item.time, now.value);
        if (item.kind === 'comment') {
            const { comment } = item;
            const parent = comment.replyTo ? byStem.get(comment.replyTo) : undefined;
            return {
                key: comment.path,
                kind: 'comment',
                ...authorName(comment.author),
                when,
                text: comment.body,
                comment: {
                    path: comment.path,
                    stem: commentStem(comment.path),
                    body: comment.body,
                    replyTo: comment.replyTo
                        ? parent
                            ? authorName(parent.author).name
                            : 'удалённый комментарий'
                        : null,
                    edited: comment.edited !== null,
                    canManage: canManageComment(comment.author, me.login, role.value),
                },
            };
        }
        return {
            key: item.change.commit,
            kind: 'change',
            name: item.change.author,
            agent: item.change.agent !== null,
            when,
            text: item.change.phrases.join('; '),
        };
    }

    async function setStatus(next: string): Promise<void> {
        const file = path.value;
        const text = workspace.openText;
        if (!file || text === null) return;
        const updated = setTaskStatus(text, next);
        if (updated !== text) await workspace.save(file, updated);
    }

    /** Правка названия и описания задачи (этап 2, по итогам пилота). */
    async function editTask(title: string, description: string): Promise<void> {
        const file = path.value;
        const text = workspace.openText;
        if (!file || text === null) return;
        const updated = setTaskDetails(
            text,
            { title: title.trim(), description: description.trim() },
            Date.now(),
        );
        if (updated !== text) await workspace.save(file, updated);
    }

    async function toggle(index: number): Promise<void> {
        const file = path.value;
        const text = workspace.openText;
        if (!file || text === null) return;
        await workspace.save(file, toggleCriterion(text, index));
    }

    /**
     * Правка свойств: исполнитель, эпик, родитель (подзадача), спринт, оценка, срок, теги,
     * блокеры. payload — как TaskProps из @pixo/core.
     */
    async function editProps(props: {
        type?: string;
        assignee?: string | null;
        epic?: string | null;
        parent?: string | null;
        sprint?: string | null;
        estimate?: number | null;
        due?: string | null;
        blockedBy?: string[] | null;
        tags?: string[] | null;
    }): Promise<void> {
        const file = path.value;
        const text = workspace.openText;
        if (!file || text === null) return;
        const updated = setTaskProps(text, props, Date.now());
        if (updated !== text) await workspace.save(file, updated);
    }

    /** Все задачи пространства для селектов правки: id → «id · название». Без текущей. */
    const taskOptions = computed(() =>
        [...workspace.texts]
            .filter(([file]) => /^tasks\/[^/]+\.md$/.test(file))
            .map(([file, text]) => {
                const id = /^id:\s*(.+)$/m.exec(text)?.[1]?.trim() ?? '';
                const title = /^title:\s*(.+)$/m.exec(text)?.[1]?.trim() ?? '';
                return { id, path: file, label: title ? `${id} · ${title}` : id };
            })
            .filter((option) => option.id !== '' && option.path !== path.value)
            .sort((a, b) => a.label.localeCompare(b.label)),
    );

    /** Существующие эпики пространства — для селекта правки. */
    const epics = computed(() => {
        const found = new Set<string>();
        for (const [, text] of workspace.texts) {
            const epic = /^epic:\s*(.+)$/m.exec(text)?.[1]?.trim();
            if (epic) found.add(epic);
        }
        return [...found].sort();
    });

    /** Спринты пространства: id из пути файла + название из текста. */
    const sprints = computed(() =>
        [...workspace.texts]
            .filter(([file]) => /^sprints\/[^/]+\.md$/.test(file))
            .map(([file, text]) => {
                const id = file.slice('sprints/'.length, -'.md'.length);
                const title = /^title:\s*(.+)$/m.exec(text)?.[1]?.trim();
                return { id, label: title ? `${id} · ${title}` : id };
            })
            .sort((a, b) => a.id.localeCompare(b.id)),
    );

    /** Комментарий или ответ — новый файл в `comments/<ID>/`, никогда не правка чужого (M3). */
    async function comment(body: string, replyTo?: string): Promise<void> {
        if (!target.value || !body.trim()) return;
        const created = createComment(
            { target: target.value, author: me.login, body, replyTo },
            Date.now(),
            new Set(workspace.texts.keys()),
        );
        await workspace.save(created.path, created.text);
    }

    function manageable(path: string): string | null {
        const text = workspace.texts.get(path);
        const item = comments.value.find((c) => c.path === path);
        if (text === undefined || !item) return null;
        return canManageComment(item.author, me.login, role.value) ? text : null;
    }

    /** Правка — только автор или администратор. */
    async function editOwn(path: string, body: string): Promise<void> {
        const text = manageable(path);
        if (text === null || !body.trim()) return;
        const next = editComment(text, body);
        if (next !== text) await workspace.save(path, next);
    }

    /** Удаление — только автор или администратор; файл удаляется, ответы остаются. */
    async function removeOwn(path: string): Promise<void> {
        if (manageable(path) === null) return;
        await workspace.save(path, null);
    }

    return {
        path,
        card,
        label: computed(() => taskLabel(card.value?.id)),
        status,
        steps,
        criteria,
        sprintDaysLeft,
        due,
        documents,
        linkLabel,
        blockers,
        epic,
        activity,
        code,
        now,
        setStatus,
        editTask,
        editProps,
        taskOptions,
        epics,
        sprints,
        toggle,
        comment,
        editOwn,
        removeOwn,
        members: computed(() => workspace.members),
        links: computed(() => workspace.links),
    };
});
