import {
    allowedStatuses,
    boardEpics,
    type BoardFilter,
    buildBoard,
    createDraftTask,
    filterBoard,
    setTaskStatus,
    type StatusInfo,
    statusInfo,
    transitionHint,
    workspacePrioritization,
    workspaceTransitions,
} from '@pixo/core';
import { defineStore } from 'pinia';
import { computed, ref, shallowRef, watch } from 'vue';

import { currentIdentity } from '../identity';
import { useWorkspaceStore } from './workspace';

/** Доска (экран 2): колонки из статусов, перетаскивание с правилами переходов, быстрые фильтры. */
export const useBoardStore = defineStore('board', () => {
    const workspace = useWorkspaceStore();
    const me = currentIdentity();

    const config = shallowRef<{
        transitions: Record<string, string[]>;
        prioritization: ReturnType<typeof workspacePrioritization>;
    }>({ transitions: {}, prioritization: workspacePrioritization(null) });
    watch(
        () => [workspace.port, workspace.texts] as const,
        async ([port]) => {
            const yml = port ? await port.read('workspace.yml') : null;
            config.value = {
                transitions: workspaceTransitions(yml),
                prioritization: workspacePrioritization(yml),
            };
        },
        { immediate: true },
    );

    const sprints = computed(
        () => new Map([...workspace.texts].filter(([path]) => /^sprints\/[^/]+\.md$/.test(path))),
    );
    const full = computed(() =>
        buildBoard(workspace.texts, {
            statuses: workspace.statuses,
            prioritization: config.value.prioritization,
            sprints: sprints.value,
        }),
    );

    /** «Доска» — все, «Список» — таблица (P-17), «Мои задачи» — доска, где я исполнитель. */
    const scope = ref<'board' | 'list' | 'mine'>('board');
    const filter = ref<BoardFilter>({ epic: null, types: [], unassigned: false });
    const board = computed(() =>
        filterBoard(full.value, {
            ...filter.value,
            assignee: scope.value === 'mine' ? me.login : null,
        }),
    );
    const epics = computed(() =>
        boardEpics(full.value).map((id) => {
            const path = workspace.graph.resolver.resolve(id);
            const label = path ? workspace.labelOf(path) : id;
            return {
                id,
                label: label.includes(' · ') ? label.split(' · ').slice(1).join(' · ') : label,
            };
        }),
    );

    /** Куда можно перенести задачу из статуса; остальные колонки — недоступны с подсказкой. */
    function targets(from: string): { allowed: Set<string>; hint: string } {
        const allowed = allowedStatuses(from, workspace.statuses, config.value.transitions);
        const list: StatusInfo[] = workspace.statuses.filter((s) => allowed.has(s.id));
        return { allowed, hint: transitionHint(statusInfo(from, workspace.statuses), list) };
    }

    /** Перенос карточки: ровно `status:` и `updated:` в файле (M3). `false` — переход запрещён. */
    async function move(path: string, to: string): Promise<boolean> {
        const text = workspace.texts.get(path);
        const from = full.value.columns
            .flatMap((c) => c.cards)
            .find((c) => c.path === path)?.status;
        if (text === undefined || from === undefined || from === to) return false;
        if (!targets(from).allowed.has(to)) return false;
        await workspace.save(path, setTaskStatus(text, to));
        return true;
    }

    /** Новая задача: только заголовок обязателен, тип — feature, статус — колонки или backlog. */
    async function create(title: string, status = 'backlog'): Promise<string | null> {
        const clean = title.trim();
        if (!clean) return null;
        const draft = createDraftTask({
            title: clean,
            type: 'feature',
            status,
            createdBy: me.login,
        });
        await workspace.save(draft.path, draft.text);
        return draft.path;
    }

    return {
        board,
        epics,
        scope,
        filter,
        targets,
        move,
        create,
        prioritization: computed(() => config.value.prioritization),
    };
});
