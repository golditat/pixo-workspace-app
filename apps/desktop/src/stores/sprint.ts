import {
    assembleSprint,
    buildBurndown,
    type Burndown,
    closeSprint,
    createSprint,
    dayMonth,
    localDate,
    readFrontmatter,
    sprintList,
    sprintLoad,
    sprintSettings,
    sprintTasks,
    startSprint,
} from '@pixo/core';
import { defineStore } from 'pinia';
import { computed, shallowRef, watch } from 'vue';

import { currentIdentity } from '../identity';
import { useWorkspaceStore } from './workspace';

/** Сколько версий файла задачи читаем для burndown. */
const HISTORY_LIMIT = 100;

/**
 * Спринты (M4): карточка открытого `sprints/*.md`, создание, старт, сборка из бэклога и закрытие.
 * Менять спринты — роль lead и выше; правки нескольких файлов — одним коммитом.
 */
export const useSprintStore = defineStore('sprint', () => {
    const workspace = useWorkspaceStore();
    const me = currentIdentity();

    const yml = shallowRef<string | null>(null);
    watch(
        () => [workspace.port, workspace.texts] as const,
        async ([port]) => {
            yml.value = port ? await port.read('workspace.yml') : null;
        },
        { immediate: true },
    );
    const settings = computed(() => sprintSettings(yml.value));

    const list = computed(() => sprintList(workspace.texts));
    const active = computed(() => list.value.find((s) => s.status === 'active') ?? null);
    const planned = computed(() => list.value.filter((s) => s.status === 'planned'));

    const role = computed(() => workspace.members.find((m) => m.login === me.login)?.role ?? null);
    const canEdit = computed(() => role.value === 'lead' || role.value === 'admin');

    /** Открытый в дереве спринт. */
    const sprint = computed(() => {
        const path = workspace.selected;
        return path && /^sprints\/[^/]+\.md$/.test(path)
            ? (list.value.find((s) => s.path === path) ?? null)
            : null;
    });
    const capacity = computed(() => sprint.value?.capacity ?? settings.value.capacity);
    const tasks = computed(() =>
        sprint.value ? sprintTasks(workspace.texts, sprint.value.id, workspace.statuses) : [],
    );
    const load = computed(() =>
        sprint.value
            ? sprintLoad(workspace.texts, sprint.value.id, workspace.statuses, capacity.value)
            : null,
    );
    const dates = computed(() => {
        const s = sprint.value;
        if (!s?.start || !s.end) return null;
        return `${dayMonth(s.start)} — ${dayMonth(s.end)}`;
    });

    // Burndown — по версиям файлов задач спринта из git.
    const burndown = shallowRef<Burndown | null>(null);
    let ticket = 0;
    watch(
        () => [sprint.value, tasks.value, workspace.port] as const,
        async ([info, list, port]) => {
            ticket += 1;
            const current = ticket;
            if (!info?.start || !info.end || !port) {
                burndown.value = null;
                return;
            }
            const finals = new Set(workspace.statuses.filter((s) => s.final).map((s) => s.id));
            const input = await Promise.all(
                list.map(async (task) => {
                    const versions = await port.history(task.path, HISTORY_LIMIT);
                    const history = await Promise.all(
                        versions.map(async (v) => {
                            const text = await port.readAtCommit(v.commit, v.path);
                            const status = text ? readFrontmatter(text)?.data.status : undefined;
                            return {
                                at: v.time * 1000,
                                status: typeof status === 'string' ? status : task.status,
                            };
                        }),
                    );
                    return { estimate: task.estimate, current: task.status, history };
                }),
            );
            if (current !== ticket) return;
            burndown.value = buildBurndown({ start: info.start, end: info.end }, input, {
                finals,
                today: localDate(),
                dayEnd: (date) => new Date(`${date}T23:59:59.999`).getTime(),
            });
        },
        { immediate: true },
    );

    /** Новый спринт; вернёт путь файла. */
    async function create(goal: string, ownCapacity: number | null): Promise<string | null> {
        if (!canEdit.value) return null;
        const next = createSprint(workspace.texts, {
            lengthDays: settings.value.lengthDays,
            capacity: ownCapacity ?? settings.value.capacity,
            goal,
            today: localDate(),
        });
        await workspace.save(next.path, next.text);
        return next.path;
    }

    async function start(id: string): Promise<string | null> {
        if (!canEdit.value) return null;
        const result = startSprint(workspace.texts, id);
        if ('error' in result) return result.error;
        await workspace.saveGroup(result.changes, `sprints: start ${id}`);
        return null;
    }

    /**
     * Закрыть: незавершённые — в `moveTo` или бэклог; `startNext` — сразу начать спринт, куда
     * перенесли. Всё — одним коммитом. Вернёт ошибку или `null`.
     */
    async function close(
        id: string,
        moveTo: string | null,
        startNext: boolean,
    ): Promise<string | null> {
        if (!canEdit.value) return null;
        const result = closeSprint(workspace.texts, id, {
            statuses: workspace.statuses,
            moveTo,
            capacity: settings.value.capacity,
        });
        if ('error' in result) return result.error;
        const changes = new Map(result.changes);
        if (startNext && moveTo) {
            const after = new Map([...workspace.texts, ...changes]);
            const started = startSprint(after, moveTo);
            if ('error' in started) return started.error;
            for (const [path, text] of started.changes) changes.set(path, text);
        }
        await workspace.saveGroup(changes, `sprints: close ${id}`);
        return null;
    }

    /** «Собрать спринт» из бэклога: задачам ставится `sprint`. Вернёт предупреждение о ёмкости. */
    async function assemble(id: string, paths: readonly string[]): Promise<string | null> {
        if (!canEdit.value) return null;
        const changes = assembleSprint(workspace.texts, paths, id);
        if (changes.size > 0) await workspace.saveGroup(changes, `sprints: assemble ${id}`);
        const info = list.value.find((s) => s.id === id);
        return sprintLoad(
            workspace.texts,
            id,
            workspace.statuses,
            info?.capacity ?? settings.value.capacity,
        ).warning;
    }

    /** Предупреждение о ёмкости после того, как задачи поставили в спринт вручную. */
    function capacityWarning(id: string): string | null {
        const info = list.value.find((s) => s.id === id);
        return sprintLoad(
            workspace.texts,
            id,
            workspace.statuses,
            info?.capacity ?? settings.value.capacity,
        ).warning;
    }

    return {
        list,
        active,
        planned,
        settings,
        canEdit,
        sprint,
        capacity,
        tasks,
        load,
        dates,
        burndown,
        create,
        start,
        close,
        assemble,
        capacityWarning,
    };
});
