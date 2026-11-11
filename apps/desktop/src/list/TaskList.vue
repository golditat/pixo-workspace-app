<script setup lang="ts">
import {
    type BulkAction,
    COLUMN_LABELS,
    dayMonth,
    type MemberOption,
    plural,
    type RowGroup,
    type SavedView,
    type StatusInfo,
    statusInfo,
    TASK_TYPE_LABELS,
    type TaskRow,
    VIEW_COLUMNS,
    type ViewColumn,
} from '@pixo/core';
import { ArrowDown, ArrowUp, Columns3, Eye, Filter, Layers, Trash2 } from 'lucide-vue-next';
import { computed, ref } from 'vue';

import { PxAvatar, PxBadge, PxButton, PxInput, PxPopover } from '../ui';

// Список задач (M3): фильтр мини-языком, колонки на выбор, сортировка, группировка, массовые
// действия одним коммитом и сохранённые виды.
const {
    groups,
    total,
    columns,
    sort,
    group,
    selected,
    errors,
    views,
    activeView,
    statuses,
    members,
    sprints,
} = defineProps<{
    groups: RowGroup[];
    total: number;
    columns: ViewColumn[];
    sort: { field: ViewColumn; order: 'asc' | 'desc' };
    group: ViewColumn | null;
    selected: Set<string>;
    errors: { token: string; message: string }[];
    views: SavedView[];
    activeView: string | null;
    statuses: StatusInfo[];
    members: MemberOption[];
    sprints: string[];
}>();

const emit = defineEmits<{
    sort: [field: ViewColumn];
    column: [field: ViewColumn];
    group: [field: ViewColumn | null];
    select: [path: string, on: boolean];
    selectAll: [on: boolean];
    open: [path: string];
    bulk: [action: BulkAction];
    apply: [view: SavedView | null];
    save: [name: string, shared: boolean];
    remove: [view: SavedView];
}>();

const filter = defineModel<string>('filter', { required: true });

// Отрисовка частями: длинный список открывается быстро.
const PAGE = 200;
const limit = ref(PAGE);
const shownGroups = computed(() => {
    let left = limit.value;
    return groups.map((g) => {
        const rows = g.rows.slice(0, Math.max(left, 0));
        left -= rows.length;
        return { ...g, rows, hidden: g.rows.length - rows.length };
    });
});
const hidden = computed(() => shownGroups.value.reduce((n, g) => n + g.hidden, 0));

const allSelected = computed(() => total > 0 && selected.size === total);
const activeName = computed(() => views.find((v) => v.id === activeView)?.name ?? 'Все задачи');

const GROUPABLE = VIEW_COLUMNS.filter((c) => c !== 'id' && c !== 'title' && c !== 'updated');

function cell(row: TaskRow, column: ViewColumn): string {
    switch (column) {
        case 'id':
            return row.label;
        case 'type':
            return TASK_TYPE_LABELS[row.type] ?? row.type;
        case 'estimate':
            return row.estimate === null ? '—' : `${row.estimate} SP`;
        case 'score':
            return row.score === null ? '—' : String(Math.round(row.score));
        case 'due':
            return row.due ? dayMonth(row.due) : '—';
        case 'updated':
            return row.updated ? dayMonth(row.updated) : '—';
        case 'tags':
            return row.tags.map((t) => `#${t}`).join(' ') || '—';
        default: {
            const value = row[column];
            return typeof value === 'string' && value !== '' ? value : '—';
        }
    }
}

function ariaSort(column: ViewColumn): 'ascending' | 'descending' | 'none' {
    if (sort.field !== column) return 'none';
    return sort.order === 'asc' ? 'ascending' : 'descending';
}

// Сохранение вида.
const viewName = ref('');
const viewShared = ref(false);
function saveView(close: () => void): void {
    if (!viewName.value.trim()) return;
    emit('save', viewName.value, viewShared.value);
    viewName.value = '';
    viewShared.value = false;
    close();
}

// Массовые действия.
const tag = ref('');
function bulk(action: BulkAction, close?: () => void): void {
    emit('bulk', action);
    close?.();
}
</script>

<template>
    <div class="task-list">
        <div class="task-list__bar">
            <PxPopover :label="activeName">
                <template #icon>
                    <Eye
                        :size="16"
                        :stroke-width="2"
                        aria-hidden="true"
                    />
                </template>
                <template #default="{ close }">
                    <span class="task-list__menu-title">Виды</span>
                    <button
                        type="button"
                        class="task-list__menu-item"
                        :aria-pressed="activeView === null"
                        @click="
                            emit('apply', null);
                            close();
                        "
                    >
                        Все задачи
                    </button>
                    <div
                        v-for="view in views"
                        :key="view.id"
                        class="task-list__view"
                    >
                        <button
                            type="button"
                            class="task-list__menu-item"
                            :aria-pressed="activeView === view.id"
                            @click="
                                emit('apply', view);
                                close();
                            "
                        >
                            {{ view.name }}
                            <span class="task-list__view-kind">
                                {{ view.shared ? 'общий' : 'личный' }}
                            </span>
                        </button>
                        <button
                            type="button"
                            class="task-list__icon"
                            :aria-label="`Удалить вид «${view.name}»`"
                            :title="`Удалить вид «${view.name}»`"
                            @click="emit('remove', view)"
                        >
                            <Trash2
                                :size="16"
                                :stroke-width="1.8"
                                aria-hidden="true"
                            />
                        </button>
                    </div>
                    <form
                        class="task-list__save"
                        @submit.prevent="saveView(close)"
                    >
                        <PxInput
                            v-model="viewName"
                            size="sm"
                            label="Сохранить текущий вид"
                            placeholder="Название вида"
                        />
                        <label class="task-list__check">
                            <input
                                v-model="viewShared"
                                type="checkbox"
                            />
                            Общий — файл в репозитории для всей команды
                        </label>
                        <PxButton
                            type="submit"
                            size="sm"
                            :disabled="!viewName.trim()"
                        >
                            Сохранить вид
                        </PxButton>
                    </form>
                </template>
            </PxPopover>

            <PxInput
                v-model="filter"
                class="task-list__filter"
                size="sm"
                label="Фильтр"
                hide-label
                placeholder="status:in-progress assignee:@me tag:сбп"
                :error="errors.length > 0 ? errors.map((e) => e.message).join('; ') : undefined"
            >
                <template #prefix>
                    <Filter
                        :size="16"
                        :stroke-width="2"
                        aria-hidden="true"
                    />
                </template>
            </PxInput>

            <PxPopover
                label="Колонки"
                align="end"
            >
                <template #icon>
                    <Columns3
                        :size="16"
                        :stroke-width="2"
                        aria-hidden="true"
                    />
                </template>
                <label
                    v-for="column in VIEW_COLUMNS"
                    :key="column"
                    class="task-list__check"
                >
                    <input
                        type="checkbox"
                        :checked="columns.includes(column)"
                        :disabled="columns.length === 1 && columns.includes(column)"
                        @change="emit('column', column)"
                    />
                    {{ COLUMN_LABELS[column] }}
                </label>
            </PxPopover>

            <PxPopover
                :label="group ? `Группы: ${COLUMN_LABELS[group]}` : 'Без групп'"
                align="end"
            >
                <template #icon>
                    <Layers
                        :size="16"
                        :stroke-width="2"
                        aria-hidden="true"
                    />
                </template>
                <template #default="{ close }">
                    <button
                        v-for="option in [null, ...GROUPABLE]"
                        :key="option ?? 'none'"
                        type="button"
                        class="task-list__menu-item"
                        :aria-pressed="group === option"
                        @click="
                            emit('group', option);
                            close();
                        "
                    >
                        {{ option ? COLUMN_LABELS[option] : 'Без групп' }}
                    </button>
                </template>
            </PxPopover>
        </div>

        <div
            v-if="selected.size > 0"
            class="task-list__bulk"
            role="toolbar"
            aria-label="Действия с выбранными"
        >
            <strong class="task-list__bulk-count">
                Выбрано {{ selected.size }} {{ plural(selected.size, 'задача', 'задачи', 'задач') }}
            </strong>
            <PxPopover label="Статус">
                <template #default="{ close }">
                    <button
                        v-for="status in statuses"
                        :key="status.id"
                        type="button"
                        class="task-list__menu-item"
                        @click="bulk({ kind: 'set', field: 'status', value: status.id }, close)"
                    >
                        {{ status.label }}
                    </button>
                </template>
            </PxPopover>
            <PxPopover label="Исполнитель">
                <template #default="{ close }">
                    <button
                        v-for="member in members"
                        :key="member.login"
                        type="button"
                        class="task-list__menu-item"
                        @click="
                            bulk({ kind: 'set', field: 'assignee', value: member.login }, close)
                        "
                    >
                        {{ member.login }}
                    </button>
                    <button
                        type="button"
                        class="task-list__menu-item"
                        @click="bulk({ kind: 'set', field: 'assignee', value: null }, close)"
                    >
                        Снять исполнителя
                    </button>
                </template>
            </PxPopover>
            <PxPopover label="Спринт">
                <template #default="{ close }">
                    <button
                        v-for="sprint in sprints"
                        :key="sprint"
                        type="button"
                        class="task-list__menu-item"
                        @click="bulk({ kind: 'set', field: 'sprint', value: sprint }, close)"
                    >
                        {{ sprint }}
                    </button>
                    <button
                        type="button"
                        class="task-list__menu-item"
                        @click="bulk({ kind: 'set', field: 'sprint', value: null }, close)"
                    >
                        Убрать из спринта
                    </button>
                </template>
            </PxPopover>
            <PxPopover label="Тег">
                <template #default="{ close }">
                    <PxInput
                        v-model="tag"
                        size="sm"
                        label="Тег"
                        placeholder="сбп"
                    />
                    <div class="task-list__tag-actions">
                        <PxButton
                            size="sm"
                            :disabled="!tag.trim()"
                            @click="bulk({ kind: 'add-tag', tag: tag.trim().toLowerCase() }, close)"
                        >
                            Добавить
                        </PxButton>
                        <PxButton
                            size="sm"
                            variant="ghost"
                            :disabled="!tag.trim()"
                            @click="
                                bulk({ kind: 'remove-tag', tag: tag.trim().toLowerCase() }, close)
                            "
                        >
                            Убрать
                        </PxButton>
                    </div>
                </template>
            </PxPopover>
            <PxButton
                variant="ghost"
                size="sm"
                @click="emit('selectAll', false)"
            >
                Снять выбор
            </PxButton>
        </div>

        <div class="task-list__scroll">
            <table class="task-list__table">
                <caption class="task-list__caption">
                    Задачи:
                    {{
                        total
                    }}
                </caption>
                <thead>
                    <tr>
                        <th
                            class="task-list__select"
                            scope="col"
                        >
                            <input
                                type="checkbox"
                                aria-label="Выбрать все"
                                :checked="allSelected"
                                :indeterminate="selected.size > 0 && !allSelected"
                                @change="emit('selectAll', !allSelected)"
                            />
                        </th>
                        <th
                            v-for="column in columns"
                            :key="column"
                            scope="col"
                            :aria-sort="ariaSort(column)"
                        >
                            <button
                                type="button"
                                class="task-list__sort"
                                @click="emit('sort', column)"
                            >
                                {{ COLUMN_LABELS[column] }}
                                <ArrowUp
                                    v-if="sort.field === column && sort.order === 'asc'"
                                    :size="14"
                                    :stroke-width="2"
                                    aria-hidden="true"
                                />
                                <ArrowDown
                                    v-else-if="sort.field === column"
                                    :size="14"
                                    :stroke-width="2"
                                    aria-hidden="true"
                                />
                            </button>
                        </th>
                    </tr>
                </thead>
                <tbody
                    v-for="item in shownGroups"
                    :key="item.key"
                >
                    <tr
                        v-if="group"
                        class="task-list__group"
                    >
                        <th
                            :colspan="columns.length + 1"
                            scope="rowgroup"
                        >
                            {{ item.label }}
                            <span class="task-list__group-count">
                                {{ item.rows.length + item.hidden }}
                            </span>
                        </th>
                    </tr>
                    <tr
                        v-for="row in item.rows"
                        :key="`${item.key}:${row.path}`"
                        class="task-list__row"
                        :class="{ 'task-list__row--selected': selected.has(row.path) }"
                    >
                        <td class="task-list__select">
                            <input
                                type="checkbox"
                                :aria-label="`Выбрать ${row.label}`"
                                :checked="selected.has(row.path)"
                                @change="emit('select', row.path, !selected.has(row.path))"
                            />
                        </td>
                        <td
                            v-for="column in columns"
                            :key="column"
                            :class="`task-list__cell task-list__cell--${column}`"
                        >
                            <button
                                v-if="column === 'title'"
                                type="button"
                                class="task-list__title"
                                @click="emit('open', row.path)"
                            >
                                {{ row.title || 'Без названия' }}
                            </button>
                            <PxBadge
                                v-else-if="column === 'status'"
                                :tone="statusInfo(row.status, statuses).tone"
                            >
                                {{ statusInfo(row.status, statuses).label }}
                            </PxBadge>
                            <span
                                v-else-if="column === 'assignee' && row.assignee"
                                class="task-list__person"
                            >
                                <PxAvatar
                                    :name="row.assignee"
                                    size="sm"
                                />
                                {{ row.assignee }}
                            </span>
                            <template v-else>{{ cell(row, column) }}</template>
                        </td>
                    </tr>
                </tbody>
            </table>
            <p
                v-if="total === 0"
                class="task-list__empty"
            >
                Под фильтр ничего не подошло.
            </p>
        </div>
        <button
            v-if="hidden > 0"
            type="button"
            class="task-list__more"
            @click="limit += PAGE * 5"
        >
            Показать ещё {{ hidden }}
        </button>
    </div>
</template>

<style scoped>
.task-list {
    display: flex;
    flex-direction: column;
    gap: var(--space-16);
}

.task-list__bar {
    display: flex;
    flex-wrap: wrap;
    gap: var(--space-12);
    align-items: flex-start;
}

.task-list__filter {
    flex: 1 1 var(--search-w);
}

.task-list__menu-title {
    padding: var(--space-4) var(--space-10);
    font: var(--text-overline);
    color: var(--text-muted);
    letter-spacing: var(--tracking-overline);
    text-transform: uppercase;
}

.task-list__menu-item {
    display: flex;
    flex: 1;
    gap: var(--space-8);
    align-items: center;
    justify-content: space-between;
    padding: var(--space-8) var(--space-10);
    font: var(--text-small);
    font-weight: 600;
    color: var(--text-strong);
    text-align: left;
    cursor: pointer;
    background: transparent;
    border: 0;
    border-radius: var(--radius-8);
}

.task-list__menu-item:hover,
.task-list__menu-item:focus-visible {
    background: var(--surface-subtle);
}

.task-list__menu-item[aria-pressed='true'] {
    color: var(--primary-hover);
    background: var(--primary-tint);
}

.task-list__view {
    display: flex;
    gap: var(--space-4);
    align-items: center;
}

.task-list__view-kind {
    font: var(--text-caption);
    color: var(--text-muted);
}

.task-list__icon {
    display: flex;
    align-items: center;
    justify-content: center;
    width: var(--control-sm);
    height: var(--control-sm);
    color: var(--text-muted);
    cursor: pointer;
    background: transparent;
    border: 0;
    border-radius: var(--radius-8);
}

.task-list__icon:hover {
    color: var(--danger-text);
}

.task-list__save {
    display: flex;
    flex-direction: column;
    gap: var(--space-8);
    padding: var(--space-8) var(--space-4) var(--space-4);
    border-top: var(--line) solid var(--divider);
}

.task-list__check {
    display: flex;
    gap: var(--space-8);
    align-items: center;
    padding: var(--space-6) var(--space-10);
    font: var(--text-small);
    color: var(--text-strong);
    cursor: pointer;
}

.task-list__check input,
.task-list__select input {
    width: var(--checkbox);
    height: var(--checkbox);
    accent-color: var(--primary);
}

.task-list__bulk {
    display: flex;
    flex-wrap: wrap;
    gap: var(--space-12);
    align-items: center;
    padding: var(--space-12) var(--space-16);
    background: var(--primary-tint);
    border: var(--line) solid var(--primary-soft);
    border-radius: var(--radius-16);
}

.task-list__bulk-count {
    font: var(--text-small);
    font-weight: 800;
    color: var(--primary-hover);
}

.task-list__tag-actions {
    display: flex;
    gap: var(--space-8);
    padding-top: var(--space-8);
}

.task-list__scroll {
    overflow-x: auto;
    background: var(--surface);
    border: var(--line) solid var(--border);
    border-radius: var(--radius-20);
}

.task-list__table {
    width: 100%;
    border-collapse: collapse;
}

.task-list__caption {
    position: absolute;
    width: var(--line);
    height: var(--line);
    overflow: hidden;
    clip-path: inset(50%);
}

.task-list__table th,
.task-list__table td {
    padding: var(--space-10) var(--space-12);
    font: var(--text-small);
    color: var(--text-strong);
    text-align: left;
    white-space: nowrap;
    border-bottom: var(--line) solid var(--divider);
}

.task-list__table thead th {
    font-weight: 700;
    color: var(--text-muted);
    background: var(--surface-subtle);
}

.task-list__select {
    width: var(--control-sm);
}

.task-list__sort {
    display: inline-flex;
    gap: var(--space-4);
    align-items: center;
    padding: 0;
    font: inherit;
    font-weight: 700;
    color: inherit;
    cursor: pointer;
    background: transparent;
    border: 0;
}

.task-list__sort:hover {
    color: var(--primary);
}

.task-list__table .task-list__group th {
    font-weight: 800;
    color: var(--ink);
    background: var(--bg-page);
}

.task-list__group-count {
    margin-left: var(--space-6);
    font-weight: 700;
    color: var(--text-muted);
}

.task-list__row:hover td {
    background: var(--surface-subtle);
}

.task-list__row.task-list__row--selected td {
    background: var(--primary-tint);
}

.task-list__cell--id {
    font-weight: 800;
    color: var(--text-muted);
}

.task-list__cell--title {
    width: 100%;
    white-space: normal;
}

.task-list__cell--estimate,
.task-list__cell--score {
    font-variant-numeric: tabular-nums;
}

.task-list__title {
    padding: 0;
    font: var(--text-small);
    font-weight: 700;
    color: var(--ink);
    text-align: left;
    cursor: pointer;
    background: transparent;
    border: 0;
}

.task-list__title:hover {
    color: var(--primary);
}

.task-list__person {
    display: inline-flex;
    gap: var(--space-8);
    align-items: center;
}

.task-list__empty {
    padding: var(--space-24);
    margin: 0;
    font: var(--text-small);
    color: var(--text-muted);
    text-align: center;
}

.task-list__more {
    align-self: center;
    padding: var(--space-10) var(--space-16);
    font: var(--text-small);
    font-weight: 700;
    color: var(--primary);
    cursor: pointer;
    background: transparent;
    border: 0;
    border-radius: var(--radius-12);
}
</style>
