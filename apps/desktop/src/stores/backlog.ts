import {
    buildBacklog,
    type Framework,
    planningSprint,
    prioritizationConfig,
    setScoreValue,
    setTaskPin,
    switchFramework,
} from '@pixo/core';
import { defineStore } from 'pinia';
import { computed, ref, shallowRef, watch } from 'vue';

import { currentIdentity } from '../identity';
import { useWorkspaceStore } from './workspace';

/**
 * Бэклог (M6, экран 5): очередь по формуле из workspace.yml, граница спринта, правка критериев
 * прямо в таблице, закрепление и смена фреймворка. Менять `score` и `pin` — роль lead и выше.
 */
export const useBacklogStore = defineStore('backlog', () => {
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

    const config = computed(() => prioritizationConfig(yml.value));
    const sprints = computed(
        () => new Map([...workspace.texts].filter(([path]) => /^sprints\/[^/]+\.md$/.test(path))),
    );
    const backlog = computed(() =>
        buildBacklog(workspace.texts, {
            statuses: workspace.statuses,
            config: config.value,
            sprint: planningSprint(sprints.value, config.value.capacity),
        }),
    );

    /** Фильтр по эпику; место в очереди и граница спринта — по всему бэклогу. */
    const epic = ref<string | null>(null);
    const epics = computed(() =>
        [...new Set(backlog.value.rows.map((r) => r.epic).filter((e): e is string => e !== null))]
            .sort()
            .map((id) => {
                const path = workspace.graph.resolver.resolve(id);
                const label = path ? workspace.labelOf(path) : id;
                return {
                    id,
                    label: label.includes(' · ') ? label.split(' · ').slice(1).join(' · ') : label,
                };
            }),
    );

    const role = computed(() => workspace.members.find((m) => m.login === me.login)?.role ?? null);
    const canEdit = computed(() => role.value === 'lead' || role.value === 'admin');

    async function edit(path: string, change: (text: string) => string): Promise<void> {
        const text = workspace.texts.get(path) ?? (await workspace.port?.read(path)) ?? null;
        if (text === null || !canEdit.value) return;
        const next = change(text);
        if (next !== text) await workspace.save(path, next);
    }

    /** Критерий из ячейки; `null` — очистить. */
    function setValue(path: string, field: string, value: number | null): Promise<void> {
        return edit(path, (text) => setScoreValue(text, field, value));
    }

    /** Закрепить последней среди закреплённых. */
    function pin(path: string, reason: string): Promise<void> {
        const ranks = backlog.value.rows.map((r) => r.pin?.rank ?? 0);
        const rank = Math.max(0, ...ranks) + 1;
        return edit(path, (text) => setTaskPin(text, { rank, reason }));
    }

    function unpin(path: string): Promise<void> {
        return edit(path, (text) => setTaskPin(text, null));
    }

    /** Смена фреймворка — правка workspace.yml; уходит на утверждение при синхронизации. */
    async function setFramework(framework: Exclude<Framework, 'custom'>): Promise<boolean> {
        if (!canEdit.value || yml.value === null) return false;
        const next = switchFramework(yml.value, framework);
        if (next === null || next === yml.value) return false;
        await workspace.save('workspace.yml', next);
        yml.value = next;
        return true;
    }

    return {
        config,
        backlog,
        epic,
        epics,
        canEdit,
        setValue,
        pin,
        unpin,
        setFramework,
    };
});
