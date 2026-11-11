import {
    aiIgnoreDeny,
    aiValueCount,
    applyEstimates,
    buildBacklog,
    buildEstimatePrompt,
    confirmAiValues,
    type Draft,
    draftChanges,
    draftSize,
    draftTexts,
    draftValue,
    draftWorkspace,
    EMPTY_DRAFT,
    ESTIMATE_PROMPT_PATH,
    estimateCandidates,
    estimateSchema,
    type Framework,
    matrixAxes,
    matrixPoints,
    planningSprint,
    positionShifts,
    prioritizationConfig,
    setScoreValue,
    setTaskPin,
    similarClosed,
    sprintList,
    switchFramework,
} from '@pixo/core';
import { defineStore } from 'pinia';
import { computed, ref, shallowRef, watch } from 'vue';

import { currentIdentity } from '../identity';
import { useAgentStore } from './agent';
import { useWorkspaceStore } from './workspace';

/** Объяснение оценки агента — для «Почему так»; хранится на этом компьютере. */
export interface EstimateReason {
    task: string;
    reason: string;
    similar: string[];
}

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

    /** «Таблица» или «Ценность × усилия» (BL-6). */
    const view = ref<'table' | 'matrix'>('table');

    // «Что если» (BL-7): черновик только в памяти; «Сбросить» ничего не пишет.
    const whatIf = ref(false);
    const draft = shallowRef<Draft>(EMPTY_DRAFT);
    const changes = computed(() => draftSize(draft.value));

    const sprints = computed(
        () => new Map([...workspace.texts].filter(([path]) => /^sprints\/[^/]+\.md$/.test(path))),
    );
    function compute(
        texts: ReadonlyMap<string, string>,
        ymlText: string | null,
        capacity: number | null,
    ) {
        const conf = prioritizationConfig(ymlText);
        const sprint = planningSprint(sprints.value, conf.capacity);
        return {
            config: conf,
            backlog: buildBacklog(texts, {
                statuses: workspace.statuses,
                config: conf,
                sprint: sprint && { ...sprint, capacity: capacity ?? sprint.capacity },
            }),
        };
    }
    const base = computed(() => compute(workspace.texts, yml.value, null));
    const current = computed(() =>
        whatIf.value
            ? compute(
                  draftTexts(workspace.texts, draft.value),
                  draftWorkspace(yml.value, draft.value),
                  draft.value.capacity,
              )
            : base.value,
    );
    const config = computed(() => current.value.config);
    const backlog = computed(() => current.value.backlog);
    /** Сдвиг мест относительно очереди без черновика: путь → +вверх / −вниз. */
    const shifts = computed(() =>
        whatIf.value
            ? positionShifts(base.value.backlog, backlog.value)
            : new Map<string, number>(),
    );

    const axes = computed(() => matrixAxes(config.value));
    const points = computed(() => (axes.value ? matrixPoints(backlog.value.rows, axes.value) : []));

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

    /** Критерий из ячейки; `null` — очистить. В «Что если» — только в черновик. */
    function setValue(path: string, field: string, value: number | null): Promise<void> {
        if (whatIf.value) {
            if (canEdit.value) draft.value = draftValue(draft.value, path, field, value);
            return Promise.resolve();
        }
        return edit(path, (text) => setScoreValue(text, field, value));
    }

    /** Перетаскивание в матрице: несколько критериев одной правкой. */
    function setValues(path: string, values: Record<string, number>): Promise<void> {
        if (whatIf.value) {
            if (!canEdit.value) return Promise.resolve();
            let next = draft.value;
            for (const [field, value] of Object.entries(values))
                next = draftValue(next, path, field, value);
            draft.value = next;
            return Promise.resolve();
        }
        return edit(path, (text) =>
            Object.entries(values).reduce(
                (t, [field, value]) => setScoreValue(t, field, value),
                text,
            ),
        );
    }

    function startWhatIf(): void {
        draft.value = EMPTY_DRAFT;
        whatIf.value = true;
    }

    function setDraftCapacity(capacity: number | null): void {
        draft.value = {
            ...draft.value,
            capacity: capacity !== null && capacity > 0 ? capacity : null,
        };
    }

    /** «Сбросить»: черновик забыт, на диск ничего не пишется. */
    function resetWhatIf(): void {
        draft.value = EMPTY_DRAFT;
        whatIf.value = false;
    }

    /** «Применить»: все правки черновика — одним коммитом. Вернёт число изменённых файлов. */
    async function applyWhatIf(): Promise<number> {
        if (!canEdit.value) return 0;
        const sprintId = backlog.value.sprint?.id;
        const sprintPath = sprintList(sprints.value).find((s) => s.id === sprintId)?.path ?? null;
        const files = draftChanges(workspace.texts, draft.value, {
            workspaceYml: yml.value,
            sprintPath,
        });
        if (files.size > 0) await workspace.saveGroup(files, `backlog: what-if (${files.size})`);
        if (files.has('workspace.yml')) yml.value = files.get('workspace.yml') ?? yml.value;
        resetWhatIf();
        return files.size;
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
        if (whatIf.value) {
            draft.value = { ...draft.value, framework };
            return false;
        }
        const next = switchFramework(yml.value, framework);
        if (next === null || next === yml.value) return false;
        await workspace.save('workspace.yml', next);
        yml.value = next;
        return true;
    }

    // Оценки от ИИ (M6, BL-3) — через локального агента человека.
    const agent = useAgentStore();
    const aiCount = computed(() => aiValueCount(workspace.texts));
    const candidates = computed(() =>
        estimateCandidates(workspace.texts, { statuses: workspace.statuses, config: config.value }),
    );
    const estimating = ref(false);
    const reasonsKey = computed(() => `pixo.estimates:${workspace.name}`);
    const reasons = ref<Record<string, EstimateReason>>({});
    watch(
        reasonsKey,
        (key) => {
            try {
                reasons.value = JSON.parse(window.localStorage.getItem(key) ?? '{}') as Record<
                    string,
                    EstimateReason
                >;
            } catch {
                reasons.value = {};
            }
        },
        { immediate: true },
    );

    /** Попросить агента оценить задачи без оценок. Вернёт текст для уведомления. */
    async function suggest(): Promise<string> {
        const kind = agent.kind;
        const list = candidates.value;
        if (!canEdit.value || !kind || list.length === 0 || estimating.value) return '';
        estimating.value = true;
        try {
            const template = (await workspace.port?.read(ESTIMATE_PROMPT_PATH)) ?? null;
            const prompt = buildEstimatePrompt(template, {
                config: config.value,
                candidates: list,
                similar: similarClosed(workspace.texts, list, {
                    statuses: workspace.statuses,
                    config: config.value,
                }),
            });
            const answer = await agent.runner.run(kind, {
                purpose: 'estimate',
                prompt,
                schema: estimateSchema(config.value),
                deny: aiIgnoreDeny(workspace.aiIgnore),
            });
            const result = applyEstimates(workspace.texts, answer, {
                config: config.value,
                candidates: list,
            });
            if ('error' in result) return result.error;
            if (result.changes.size > 0) {
                await workspace.saveGroup(
                    result.changes,
                    `tasks: ai estimates (${result.changes.size})`,
                );
            }
            const next = { ...reasons.value };
            for (const item of result.applied) {
                next[item.task] = { task: item.task, reason: item.reason, similar: item.similar };
            }
            reasons.value = next;
            try {
                window.localStorage.setItem(reasonsKey.value, JSON.stringify(next));
            } catch {
                // без объяснений — не страшно
            }
            const count = result.applied.reduce((n, a) => n + Object.keys(a.values).length, 0);
            const skipped =
                result.rejected.length > 0 ? `; не записано: ${result.rejected.join('; ')}` : '';
            return `Агент предложил оценок: ${count} — проверьте и подтвердите${skipped}`;
        } catch (error) {
            return `Агент не ответил: ${error instanceof Error ? error.message : String(error)}`;
        } finally {
            estimating.value = false;
        }
    }

    /** «Подтвердить все» — снимает `source: ai`; только человек с правом менять оценки. */
    async function confirmAll(): Promise<number> {
        if (!canEdit.value) return 0;
        const changes = confirmAiValues(workspace.texts);
        if (changes.size > 0) await workspace.saveGroup(changes, 'tasks: confirm ai estimates');
        return changes.size;
    }

    /** Объяснения к задачам, у которых ещё есть значения от ИИ. */
    const aiReasons = computed(() => {
        const pending = new Set(
            backlog.value.rows
                .filter((r) => Object.values(r.values).some((v) => v?.ai))
                .map((r) => r.id),
        );
        return Object.values(reasons.value).filter((r) => pending.has(r.task));
    });

    return {
        view,
        whatIf,
        changes,
        shifts,
        axes,
        points,
        setValues,
        startWhatIf,
        setDraftCapacity,
        resetWhatIf,
        applyWhatIf,
        aiCount,
        candidates,
        estimating,
        aiReasons,
        suggest,
        confirmAll,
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
