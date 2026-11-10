<script setup lang="ts">
import { type Board, type BoardCard as Card, type BoardFilter, dayMonth } from '@pixo/core';
import { Bot, CalendarPlus, FileUp, Plus } from 'lucide-vue-next';
import { computed, ref } from 'vue';

import { PxButton, PxChip, PxInput, PxModal, PxPopover, PxSegmented, PxSpinner } from '../ui';
import BoardCard from './BoardCard.vue';

// Доска (экран 2): колонки — статусы без бэклога; перетаскивание меняет статус, запрещённый
// переход подсвечивает колонку недоступной с подсказкой. Без мыши — Alt + ← / →.
const {
    board,
    epics,
    targets,
    scoreLabel,
    canPlan = false,
    agents = [],
    agentRunning = null,
    mrOf = () => null,
} = defineProps<{
    board: Board;
    epics: { id: string; label: string }[];
    targets: (from: string) => { allowed: Set<string>; hint: string };
    scoreLabel: string;
    // Создавать спринты — lead и выше.
    canPlan?: boolean;
    // Агенты для запуска на всём пространстве (с расписанием, P-34) и тот, что сейчас работает.
    agents?: readonly { name: string; label: string }[];
    agentRunning?: string | null;
    // Последний MR задачи (P-37) — значок на карточке.
    mrOf?: (id: string | null) => string | null;
}>();

const emit = defineEmits<{
    move: [path: string, status: string];
    open: [path: string];
    create: [title: string, status: string | undefined];
    import: [];
    sprint: [id: string];
    newSprint: [];
    agent: [name: string];
}>();

const scope = defineModel<'board' | 'list' | 'mine'>('scope', { required: true });

defineSlots<{ list?: () => unknown }>();
const filter = defineModel<BoardFilter>('filter', { required: true });

const subtitle = computed(() => {
    const sprint = board.sprint;
    if (!sprint) return 'Активного спринта нет — на доске все задачи вне бэклога';
    const parts = [`Спринт ${sprint.id}`];
    if (sprint.end) parts.push(`до ${dayMonth(sprint.end)}`);
    parts.push(
        sprint.capacity === null
            ? `${sprint.planned} SP`
            : `${sprint.planned} из ${sprint.capacity} SP`,
    );
    return parts.join(' · ');
});

// Быстрые фильтры: эпик — один, типы — несколько, «без исполнителя» — флаг.
const TYPES = [
    { id: 'feature', label: 'Фичи' },
    { id: 'bug', label: 'Баги' },
    { id: 'chore', label: 'Техдолг' },
];
function setEpic(id: string, on: boolean): void {
    filter.value = { ...filter.value, epic: on ? id : null };
}
function setType(id: string, on: boolean): void {
    const types = new Set(filter.value.types ?? []);
    if (on) types.add(id);
    else types.delete(id);
    filter.value = { ...filter.value, types: [...types] };
}
function setUnassigned(on: boolean): void {
    filter.value = { ...filter.value, unassigned: on };
}

// Длинная колонка рисуется частями: доска на 1 000 задач открывается быстро (НФТ < 300 мс).
const PAGE = 50;
const shown = ref<Record<string, number>>({});
function limit(status: string): number {
    return shown.value[status] ?? PAGE;
}
function showMore(status: string): void {
    shown.value = { ...shown.value, [status]: limit(status) + PAGE * 4 };
}

// Перетаскивание.
const dragging = ref<Card | null>(null);
const over = ref<string | null>(null);
const rules = computed(() => (dragging.value ? targets(dragging.value.status) : null));

function columnState(status: string): 'source' | 'allowed' | 'blocked' | null {
    if (!dragging.value || !rules.value) return null;
    if (status === dragging.value.status) return 'source';
    return rules.value.allowed.has(status) ? 'allowed' : 'blocked';
}

function onDragStart(event: DragEvent, card: Card): void {
    dragging.value = card;
    event.dataTransfer?.setData('text/plain', card.path);
    if (event.dataTransfer) event.dataTransfer.effectAllowed = 'move';
}

function onDragEnd(): void {
    dragging.value = null;
    over.value = null;
}

function onDragOver(event: DragEvent, status: string): void {
    const state = columnState(status);
    over.value = status;
    if (state === 'allowed') {
        event.preventDefault();
        if (event.dataTransfer) event.dataTransfer.dropEffect = 'move';
    }
}

function onDrop(event: DragEvent, status: string): void {
    event.preventDefault();
    const card = dragging.value;
    if (card && columnState(status) === 'allowed') emit('move', card.path, status);
    onDragEnd();
}

// Клавиатура: Alt + стрелка — в соседнюю колонку, если переход разрешён.
const announce = ref('');
function onCardKey(event: KeyboardEvent, card: Card): void {
    if (!event.altKey || (event.key !== 'ArrowRight' && event.key !== 'ArrowLeft')) return;
    event.preventDefault();
    const index = board.columns.findIndex((c) => c.status.id === card.status);
    const next = board.columns[index + (event.key === 'ArrowRight' ? 1 : -1)];
    if (!next) return;
    const rule = targets(card.status);
    if (rule.allowed.has(next.status.id)) {
        emit('move', card.path, next.status.id);
        announce.value = `${card.label} — в «${next.status.label}»`;
    } else {
        announce.value = rule.hint;
    }
}

// Создание задачи: кнопка — в бэклог, «+» колонки — со статусом колонки.
const creating = ref<{ status: string | undefined; label: string } | null>(null);
const title = ref('');
const createOpen = computed({
    get: () => creating.value !== null,
    set: (open: boolean) => {
        if (!open) creating.value = null;
    },
});
function startCreate(status?: string, label = 'Бэклог'): void {
    creating.value = { status, label };
    title.value = '';
}
function submitCreate(): void {
    if (!creating.value || !title.value.trim()) return;
    emit('create', title.value, creating.value.status);
    creating.value = null;
}
</script>

<template>
    <div class="board">
        <div class="board__head">
            <div class="board__heading">
                <h1 class="board__title">Задачи</h1>
                <span class="board__subtitle">
                    <button
                        v-if="board.sprint"
                        type="button"
                        class="board__sprint"
                        :aria-label="`Открыть спринт ${board.sprint.id}`"
                        @click="emit('sprint', board.sprint.id)"
                    >
                        {{ subtitle }}
                    </button>
                    <template v-else>{{ subtitle }}</template>
                </span>
            </div>
            <div class="board__actions">
                <span
                    v-if="agentRunning"
                    class="board__agent-running"
                    role="status"
                >
                    <PxSpinner />
                    {{ agentRunning }} работает…
                </span>
                <PxPopover
                    v-else-if="agents.length > 0"
                    label="Запустить агента"
                    align="end"
                >
                    <template #icon>
                        <Bot
                            :size="16"
                            :stroke-width="1.8"
                            aria-hidden="true"
                        />
                    </template>
                    <template #default="{ close }">
                        <span class="board__menu-title">На всём пространстве</span>
                        <button
                            v-for="agent in agents"
                            :key="agent.name"
                            type="button"
                            class="board__menu-item"
                            @click="
                                emit('agent', agent.name);
                                close();
                            "
                        >
                            {{ agent.label }}
                        </button>
                    </template>
                </PxPopover>
                <PxButton
                    v-if="canPlan"
                    variant="secondary"
                    @click="emit('newSprint')"
                >
                    <template #icon>
                        <CalendarPlus
                            :size="18"
                            :stroke-width="2"
                            aria-hidden="true"
                        />
                    </template>
                    Новый спринт
                </PxButton>
                <PxButton
                    variant="secondary"
                    @click="emit('import')"
                >
                    <template #icon>
                        <FileUp
                            :size="18"
                            :stroke-width="2"
                            aria-hidden="true"
                        />
                    </template>
                    Импорт из Jira
                </PxButton>
                <PxButton @click="startCreate()">
                    <template #icon>
                        <Plus
                            :size="18"
                            :stroke-width="2"
                            aria-hidden="true"
                        />
                    </template>
                    Создать задачу
                </PxButton>
            </div>
        </div>

        <div class="board__filters">
            <PxSegmented
                v-model="scope"
                label="Какие задачи показать"
                :options="[
                    { value: 'board', label: 'Доска' },
                    { value: 'list', label: 'Список' },
                    { value: 'mine', label: 'Мои задачи' },
                ]"
            />
            <template v-if="scope !== 'list'">
                <span
                    class="board__divider"
                    aria-hidden="true"
                />
                <PxChip
                    v-for="epic in epics"
                    :key="epic.id"
                    selectable
                    :selected="filter.epic === epic.id"
                    @update:selected="(on) => setEpic(epic.id, on)"
                >
                    Эпик: {{ epic.label }}
                </PxChip>
                <PxChip
                    v-for="type in TYPES"
                    :key="type.id"
                    selectable
                    :selected="(filter.types ?? []).includes(type.id)"
                    @update:selected="(on) => setType(type.id, on)"
                >
                    {{ type.label }}
                </PxChip>
                <PxChip
                    selectable
                    :selected="filter.unassigned ?? false"
                    @update:selected="setUnassigned"
                >
                    Без исполнителя
                </PxChip>
            </template>
        </div>

        <slot
            v-if="scope === 'list'"
            name="list"
        />
        <div
            v-else
            class="board__columns"
        >
            <section
                v-for="column in board.columns"
                :key="column.status.id"
                class="board__column"
                :class="{
                    [`board__column--${columnState(column.status.id)}`]: columnState(
                        column.status.id,
                    ),
                    'board__column--over': over === column.status.id,
                }"
                :aria-label="column.status.label"
                @dragover="onDragOver($event, column.status.id)"
                @dragleave="over = over === column.status.id ? null : over"
                @drop="onDrop($event, column.status.id)"
            >
                <div class="board__column-head">
                    <h2 class="board__column-title">{{ column.status.label }}</h2>
                    <span class="board__count">{{ column.cards.length }}</span>
                    <span class="board__spacer" />
                    <button
                        type="button"
                        class="board__add"
                        :aria-label="`Добавить задачу в колонку ${column.status.label}`"
                        :title="`Добавить задачу в колонку ${column.status.label}`"
                        @click="startCreate(column.status.id, column.status.label)"
                    >
                        <Plus
                            :size="18"
                            :stroke-width="2"
                            aria-hidden="true"
                        />
                    </button>
                </div>
                <p
                    v-if="columnState(column.status.id) === 'blocked'"
                    class="board__hint"
                    role="note"
                >
                    {{ rules?.hint }}
                </p>
                <button
                    v-for="card in column.cards.slice(0, limit(column.status.id))"
                    :key="card.path"
                    type="button"
                    class="board__card"
                    :class="{ 'board__card--dragging': dragging?.path === card.path }"
                    draggable="true"
                    :aria-label="`${card.label} · ${card.title}`"
                    aria-keyshortcuts="Alt+ArrowLeft Alt+ArrowRight"
                    @click="emit('open', card.path)"
                    @keydown="onCardKey($event, card)"
                    @dragstart="onDragStart($event, card)"
                    @dragend="onDragEnd"
                >
                    <BoardCard
                        :card="card"
                        :score-label="scoreLabel"
                        :mr="mrOf(card.label)"
                    />
                </button>
                <button
                    v-if="column.cards.length > limit(column.status.id)"
                    type="button"
                    class="board__more"
                    @click="showMore(column.status.id)"
                >
                    Показать ещё {{ column.cards.length - limit(column.status.id) }}
                </button>
                <p
                    v-if="column.cards.length === 0"
                    class="board__empty"
                >
                    Пусто
                </p>
            </section>
        </div>
        <p
            class="board__live"
            aria-live="polite"
        >
            {{ announce }}
        </p>

        <PxModal
            v-model:open="createOpen"
            title="Новая задача"
        >
            <form
                id="board-create"
                class="board__form"
                @submit.prevent="submitCreate"
            >
                <PxInput
                    v-model="title"
                    label="Название"
                    :hint="`Статус — «${creating?.label ?? 'Бэклог'}», тип — фича. Остальное — в карточке.`"
                />
            </form>
            <template #footer>
                <PxButton
                    variant="ghost"
                    @click="creating = null"
                >
                    Отмена
                </PxButton>
                <PxButton
                    type="submit"
                    form="board-create"
                    :disabled="!title.trim()"
                >
                    Создать
                </PxButton>
            </template>
        </PxModal>
    </div>
</template>

<style scoped>
.board {
    display: flex;
    flex-direction: column;
    gap: var(--space-24);
}

.board__head {
    display: flex;
    flex-wrap: wrap;
    gap: var(--space-16);
    align-items: flex-end;
    justify-content: space-between;
}

.board__actions {
    display: flex;
    flex-wrap: wrap;
    gap: var(--space-12);
}

.board__agent-running {
    display: inline-flex;
    gap: var(--space-8);
    align-items: center;
    font: var(--text-small);
    color: var(--text-2);
}

.board__menu-title {
    padding: var(--space-4) var(--space-10);
    font: var(--text-overline);
    color: var(--text-muted);
    letter-spacing: var(--tracking-overline);
    text-transform: uppercase;
}

.board__menu-item {
    display: flex;
    align-items: center;
    min-height: var(--control-sm);
    padding: var(--space-6) var(--space-10);
    font: var(--text-small);
    color: var(--text-strong);
    text-align: left;
    cursor: pointer;
    background: none;
    border: 0;
    border-radius: var(--radius-8);
}

.board__menu-item:hover,
.board__menu-item:focus-visible {
    background: var(--surface-subtle);
}

.board__heading {
    display: flex;
    flex-direction: column;
    gap: var(--space-6);
}

.board__title {
    margin: 0;
    font: var(--text-page-title);
    color: var(--ink);
    letter-spacing: var(--tracking-page-title);
}

.board__subtitle {
    font: var(--text-small);
    color: var(--text-muted);
}

.board__sprint {
    padding: 0;
    font: inherit;
    color: inherit;
    text-decoration: underline;
    text-decoration-color: var(--border);
    text-underline-offset: var(--space-4);
    cursor: pointer;
    background: transparent;
    border: 0;
}

.board__sprint:hover {
    color: var(--primary);
}

.board__filters {
    display: flex;
    flex-wrap: wrap;
    gap: var(--space-12);
    align-items: center;
}

.board__divider {
    width: var(--line);
    height: var(--space-28);
    background: var(--border);
}

.board__columns {
    display: flex;
    gap: var(--space-16);
    align-items: flex-start;
    padding-bottom: var(--space-4);
    overflow-x: auto;
}

.board__column {
    display: flex;
    flex: 1 1 var(--board-column);
    flex-direction: column;
    gap: var(--space-12);
    min-width: var(--board-column);
    padding: var(--space-12);
    background: var(--surface-subtle);
    border: var(--line-bold) dashed transparent;
    border-radius: var(--radius-24);
    transition:
        background var(--motion-fast),
        border-color var(--motion-fast);
}

.board__column--allowed {
    border-color: var(--primary-muted);
}

.board__column--allowed.board__column--over {
    background: var(--primary-tint);
}

.board__column--blocked {
    background: var(--bg-page);
    border-color: var(--border-dashed);
    opacity: 0.6;
}

.board__column-head {
    display: flex;
    gap: var(--space-8);
    align-items: center;
    padding: var(--space-4) var(--space-8);
}

.board__column-title {
    margin: 0;
    font: var(--text-body);
    font-weight: 800;
    color: var(--ink);
}

.board__count {
    font: var(--text-tag);
    color: var(--text-muted);
}

.board__spacer {
    flex: 1;
}

.board__add {
    display: flex;
    align-items: center;
    justify-content: center;
    width: var(--control-sm);
    height: var(--control-sm);
    color: var(--text-muted);
    cursor: pointer;
    background: transparent;
    border: 0;
    border-radius: var(--radius-12);
}

.board__add:hover {
    color: var(--primary);
    background: var(--surface);
}

.board__hint {
    padding: var(--space-8) var(--space-10);
    margin: 0;
    font: var(--text-caption);
    font-weight: 700;
    color: var(--text-2);
    background: var(--surface);
    border-radius: var(--radius-10);
}

.board__card {
    display: block;
    padding: 0;
    font: inherit;
    text-align: left;
    cursor: grab;
    background: transparent;
    border: 0;
    border-radius: var(--radius-20);
}

.board__card:hover :deep(.board-card) {
    border-color: var(--primary-muted);
}

.board__card:focus-visible {
    outline: var(--line-bold) solid var(--primary);
    outline-offset: var(--line-bold);
}

.board__card--dragging {
    opacity: 0.5;
}

.board__more {
    padding: var(--space-10);
    font: var(--text-small);
    font-weight: 700;
    color: var(--primary);
    cursor: pointer;
    background: transparent;
    border: 0;
    border-radius: var(--radius-12);
}

.board__more:hover {
    background: var(--surface);
}

.board__empty {
    padding: var(--space-12);
    margin: 0;
    font: var(--text-small);
    color: var(--text-muted);
    text-align: center;
}

.board__live {
    position: absolute;
    width: var(--line);
    height: var(--line);
    overflow: hidden;
    clip-path: inset(50%);
}

.board__form {
    display: flex;
    flex-direction: column;
}
</style>
