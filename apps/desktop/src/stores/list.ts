import {
    type BulkAction,
    DEFAULT_COLUMNS,
    describeBulk,
    filterRows,
    groupRows,
    parseView,
    planBulk,
    type SavedView,
    serializeView,
    sortRows,
    taskRows,
    type View,
    VIEW_COLUMNS,
    type ViewColumn,
    viewPath,
    workspacePrioritization,
    workspaceTransitions,
} from '@pixo/core';
import { defineStore } from 'pinia';
import { computed, ref, shallowRef, watch } from 'vue';

import { currentIdentity } from '../identity';
import { useWorkspaceStore } from './workspace';

export const PERSONAL_VIEWS_KEY = 'pixo.views';

type Sort = NonNullable<View['sort']>;

/**
 * Список задач (M3): фильтр мини-языком, колонки, сортировка, группировка, выбор и массовые
 * действия одним коммитом, сохранённые виды — личные (кэш) и общие (`views/*.yml`).
 */
export const useListStore = defineStore('list', () => {
    const workspace = useWorkspaceStore();
    const me = currentIdentity();

    const yml = shallowRef<string | null>(null);
    const shared = shallowRef<SavedView[]>([]);
    watch(
        () => [workspace.port, workspace.entries] as const,
        async ([port, entries]) => {
            yml.value = port ? await port.read('workspace.yml') : null;
            const paths = entries
                .filter((e) => /^views\/[^/]+\.yml$/.test(e.path))
                .map((e) => e.path);
            const texts = port ? await port.readMany(paths) : new Map<string, string>();
            shared.value = [...texts]
                .map(([path, text]) => parseView(path, text))
                .filter((v): v is SavedView => v !== null)
                .sort((a, b) => a.name.localeCompare(b.name, 'ru'));
        },
        { immediate: true },
    );

    const storageKey = computed(() => `${PERSONAL_VIEWS_KEY}:${workspace.name}`);
    const personal = ref<SavedView[]>([]);
    watch(
        storageKey,
        (key) => {
            try {
                const raw = window.localStorage.getItem(key);
                personal.value = raw ? (JSON.parse(raw) as SavedView[]) : [];
            } catch {
                personal.value = [];
            }
        },
        { immediate: true },
    );
    function savePersonal(): void {
        window.localStorage.setItem(storageKey.value, JSON.stringify(personal.value));
    }

    // Текущее состояние таблицы.
    const filterText = ref('');
    const columns = ref<ViewColumn[]>([...DEFAULT_COLUMNS]);
    const sort = ref<Sort>({ field: 'id', order: 'asc' });
    const group = ref<ViewColumn | null>(null);
    const activeView = ref<string | null>(null);
    const selected = ref<Set<string>>(new Set());

    const rows = computed(() =>
        taskRows(workspace.texts, {
            statuses: workspace.statuses,
            prioritization: workspacePrioritization(yml.value),
        }),
    );
    const filtered = computed(() =>
        filterRows(rows.value, filterText.value, { me: me.login, statuses: workspace.statuses }),
    );
    const sorted = computed(() => sortRows(filtered.value.rows, sort.value, workspace.statuses));
    const groups = computed(() =>
        group.value
            ? groupRows(sorted.value, group.value, workspace.statuses)
            : [{ key: '', label: '', rows: sorted.value }],
    );
    const views = computed(() => [...shared.value, ...personal.value]);

    // Выбор держим только среди видимых строк.
    watch(filtered, (next) => {
        const visible = new Set(next.rows.map((r) => r.path));
        const kept = [...selected.value].filter((p) => visible.has(p));
        if (kept.length !== selected.value.size) selected.value = new Set(kept);
    });

    function toggleSort(field: ViewColumn): void {
        sort.value =
            sort.value.field === field
                ? { field, order: sort.value.order === 'asc' ? 'desc' : 'asc' }
                : { field, order: field === 'score' || field === 'updated' ? 'desc' : 'asc' };
    }

    function toggleColumn(column: ViewColumn): void {
        const set = new Set(columns.value);
        if (set.has(column)) {
            if (set.size > 1) set.delete(column);
        } else set.add(column);
        // Порядок колонок — как в списке всех колонок.
        columns.value = VIEW_COLUMNS.filter((c) => set.has(c));
    }

    function apply(view: SavedView | null): void {
        activeView.value = view?.id ?? null;
        filterText.value = view?.filter ?? '';
        columns.value = [...(view?.columns ?? DEFAULT_COLUMNS)];
        sort.value = view?.sort ?? { field: 'id', order: 'asc' };
        group.value = view?.group ?? null;
    }

    function current(name: string): View {
        const view: View = {
            version: 1,
            name: name.trim(),
            columns: [...columns.value],
            sort: { ...sort.value },
        };
        if (filterText.value.trim()) view.filter = filterText.value.trim();
        if (group.value) view.group = group.value;
        return view;
    }

    /** Сохранить текущую таблицу видом: общий — файл в репозитории (коммит), личный — в кэше. */
    async function saveView(name: string, isShared: boolean): Promise<void> {
        const view = current(name);
        if (!view.name) return;
        if (isShared) {
            const taken = new Set(workspace.entries.map((e) => e.path));
            const path = viewPath(view.name, taken);
            await workspace.save(path, serializeView(view));
            shared.value = [...shared.value, { ...view, id: path, shared: true }];
            activeView.value = path;
            return;
        }
        const id = `personal:${Date.now()}`;
        personal.value = [...personal.value, { ...view, id, shared: false }];
        savePersonal();
        activeView.value = id;
    }

    async function removeView(view: SavedView): Promise<void> {
        if (view.shared) {
            await workspace.save(view.id, null);
            shared.value = shared.value.filter((v) => v.id !== view.id);
        } else {
            personal.value = personal.value.filter((v) => v.id !== view.id);
            savePersonal();
        }
        if (activeView.value === view.id) activeView.value = null;
    }

    function toggleRow(path: string, on: boolean): void {
        const next = new Set(selected.value);
        if (on) next.add(path);
        else next.delete(path);
        selected.value = next;
    }

    function selectAll(on: boolean): void {
        selected.value = on ? new Set(filtered.value.rows.map((r) => r.path)) : new Set();
    }

    /** Массовое действие: все изменённые файлы — один коммит (критерий P-17). */
    async function bulk(action: BulkAction): Promise<{ changed: number; skipped: string[] }> {
        const plan = planBulk(workspace.texts, [...selected.value], action, {
            statuses: workspace.statuses,
            transitions: workspaceTransitions(yml.value),
        });
        await workspace.saveGroup(plan.texts, describeBulk(action, plan.texts.size));
        return {
            changed: plan.texts.size,
            skipped: plan.skipped.map((s) => `${s.label}: ${s.reason}`),
        };
    }

    return {
        filterText,
        errors: computed(() => filtered.value.errors),
        columns,
        sort,
        group,
        activeView,
        selected,
        groups,
        total: computed(() => filtered.value.rows.length),
        views,
        toggleSort,
        toggleColumn,
        apply,
        saveView,
        removeView,
        toggleRow,
        selectAll,
        bulk,
    };
});
