<script setup lang="ts">
import {
    type Burndown,
    type SprintInfo,
    type SprintTask,
    type StatusInfo,
    statusInfo,
} from '@pixo/core';
import { ChevronLeft, CircleAlert, Code, Flag, Play } from 'lucide-vue-next';
import { computed, ref } from 'vue';

import { PxBadge, type PxBadgeTone, PxButton, PxModal } from '../ui';
import BurndownChart from './BurndownChart.vue';

// Карточка спринта (M4): даты, цель, нагрузка, burndown, задачи; начать и закрыть.
const {
    sprint,
    dates,
    tasks,
    load,
    burndown,
    statuses,
    canEdit,
    active,
    planned,
    back = null,
} = defineProps<{
    sprint: SprintInfo;
    dates: string | null;
    tasks: SprintTask[];
    load: {
        planned: number;
        capacity: number | null;
        over: boolean;
        warning: string | null;
    } | null;
    burndown: Burndown | null;
    statuses: StatusInfo[];
    canEdit: boolean;
    /** Активный спринт, если есть. */
    active: SprintInfo | null;
    /** Запланированные — куда переносить задачи при закрытии. */
    planned: SprintInfo[];
    back?: string | null;
}>();

const emit = defineEmits<{
    start: [];
    close: [moveTo: string | null, startNext: boolean];
    open: [path: string];
    source: [];
    back: [];
}>();

const STATUS: Record<SprintInfo['status'], { label: string; tone: PxBadgeTone }> = {
    planned: { label: 'Запланирован', tone: 'neutral' },
    active: { label: 'Идёт', tone: 'success' },
    closed: { label: 'Закрыт', tone: 'neutral' },
};

const done = computed(() =>
    tasks.filter((t) => t.done).reduce((sum, t) => sum + (t.estimate ?? 0), 0),
);
const unfinished = computed(() => tasks.filter((t) => !t.done));
const startBlocked = computed(() =>
    sprint.status === 'planned' && active && active.id !== sprint.id
        ? `Уже идёт спринт ${active.id} — сначала закройте его`
        : null,
);

// Закрытие: куда перенести незавершённые.
const closing = ref(false);
const moveTo = ref<string | null>(null);
const startNext = ref(true);
const targets = computed(() => planned.filter((s) => s.id !== sprint.id));
function openClose(): void {
    moveTo.value = targets.value[0]?.id ?? null;
    startNext.value = true;
    closing.value = true;
}
function submitClose(): void {
    emit('close', moveTo.value, moveTo.value !== null && startNext.value);
    closing.value = false;
}
const unfinishedSp = computed(() =>
    unfinished.value.reduce((sum, t) => sum + (t.estimate ?? 0), 0),
);
</script>

<template>
    <article class="sprint">
        <div
            v-if="back"
            class="sprint__back"
        >
            <PxButton
                variant="ghost"
                size="sm"
                @click="emit('back')"
            >
                <template #icon>
                    <ChevronLeft
                        :size="16"
                        :stroke-width="1.8"
                        aria-hidden="true"
                    />
                </template>
                {{ back }}
            </PxButton>
        </div>
        <header class="sprint__head">
            <div class="sprint__heading">
                <span class="sprint__meta">
                    <PxBadge :tone="STATUS[sprint.status].tone">
                        {{ STATUS[sprint.status].label }}
                    </PxBadge>
                    <span v-if="dates">{{ dates }}</span>
                </span>
                <h1 class="sprint__title">Спринт {{ sprint.id }}</h1>
                <p
                    v-if="sprint.goal"
                    class="sprint__goal"
                >
                    {{ sprint.goal }}
                </p>
            </div>
            <div class="sprint__actions">
                <PxButton
                    variant="secondary"
                    @click="emit('source')"
                >
                    <template #icon>
                        <Code
                            :size="18"
                            :stroke-width="2"
                            aria-hidden="true"
                        />
                    </template>
                    Markdown
                </PxButton>
                <PxButton
                    v-if="canEdit && sprint.status === 'planned'"
                    :disabled="startBlocked !== null"
                    :title="startBlocked ?? undefined"
                    @click="emit('start')"
                >
                    <template #icon>
                        <Play
                            :size="18"
                            :stroke-width="2"
                            aria-hidden="true"
                        />
                    </template>
                    Начать спринт
                </PxButton>
                <PxButton
                    v-if="canEdit && sprint.status === 'active'"
                    @click="openClose"
                >
                    <template #icon>
                        <Flag
                            :size="18"
                            :stroke-width="2"
                            aria-hidden="true"
                        />
                    </template>
                    Закрыть спринт
                </PxButton>
            </div>
        </header>
        <p
            v-if="startBlocked && canEdit"
            class="sprint__hint"
        >
            {{ startBlocked }}
        </p>

        <div class="sprint__stats">
            <div class="sprint__stat">
                <span class="sprint__stat-label">В спринте</span>
                <span class="sprint__stat-value">
                    {{ load?.planned ?? 0 }}
                    <template v-if="load?.capacity != null">из {{ load.capacity }}</template> SP
                </span>
            </div>
            <div class="sprint__stat">
                <span class="sprint__stat-label">Сделано</span>
                <span class="sprint__stat-value">{{ done }} SP</span>
            </div>
            <div class="sprint__stat">
                <span class="sprint__stat-label">Задач</span>
                <span class="sprint__stat-value">
                    {{ tasks.length - unfinished.length }} из {{ tasks.length }}
                </span>
            </div>
        </div>
        <p
            v-if="load?.warning"
            class="sprint__warning"
            role="status"
        >
            <CircleAlert
                :size="16"
                :stroke-width="1.8"
                aria-hidden="true"
            />
            {{ load.warning }}
        </p>

        <section
            v-if="burndown && burndown.days.length > 0"
            class="sprint__card"
            aria-labelledby="sprint-burndown"
        >
            <h2
                id="sprint-burndown"
                class="sprint__card-title"
            >
                Burndown
            </h2>
            <BurndownChart :burndown="burndown" />
        </section>

        <section
            class="sprint__card"
            aria-labelledby="sprint-tasks"
        >
            <h2
                id="sprint-tasks"
                class="sprint__card-title"
            >
                Задачи
            </h2>
            <p
                v-if="tasks.length === 0"
                class="sprint__empty"
            >
                В спринте пока нет задач. Их ставят полем «Спринт» или кнопкой «Собрать спринт» в
                бэклоге.
            </p>
            <ul
                v-else
                class="sprint__tasks"
            >
                <li
                    v-for="task in tasks"
                    :key="task.path"
                    class="sprint__task"
                >
                    <button
                        type="button"
                        class="sprint__open"
                        @click="emit('open', task.path)"
                    >
                        <span class="sprint__label">{{ task.label }}</span>
                        <span
                            class="sprint__name"
                            :class="{ 'sprint__name--done': task.done }"
                        >
                            {{ task.title || 'Без названия' }}
                        </span>
                    </button>
                    <PxBadge :tone="statusInfo(task.status, statuses).tone">
                        {{ statusInfo(task.status, statuses).label }}
                    </PxBadge>
                    <span class="sprint__sp">{{ task.estimate ?? '—' }} SP</span>
                </li>
            </ul>
        </section>

        <PxModal
            v-model:open="closing"
            :title="`Закрыть спринт ${sprint.id}`"
        >
            <form
                id="sprint-close"
                class="sprint__form"
                @submit.prevent="submitClose"
            >
                <p class="sprint__text">
                    Не завершено {{ unfinished.length }} — {{ unfinishedSp }} SP. Итоги допишутся в
                    файл спринта.
                </p>
                <fieldset class="sprint__fieldset">
                    <legend class="sprint__legend">Куда перенести незавершённые</legend>
                    <label
                        v-for="target in targets"
                        :key="target.id"
                        class="sprint__radio"
                    >
                        <input
                            v-model="moveTo"
                            type="radio"
                            name="move-to"
                            :value="target.id"
                        />
                        В спринт {{ target.id }}
                    </label>
                    <label class="sprint__radio">
                        <input
                            v-model="moveTo"
                            type="radio"
                            name="move-to"
                            :value="null"
                        />
                        В бэклог
                    </label>
                </fieldset>
                <label
                    v-if="moveTo"
                    class="sprint__radio"
                >
                    <input
                        v-model="startNext"
                        type="checkbox"
                    />
                    Сразу начать {{ moveTo }}
                </label>
            </form>
            <template #footer>
                <PxButton
                    variant="ghost"
                    @click="closing = false"
                >
                    Отмена
                </PxButton>
                <PxButton
                    type="submit"
                    form="sprint-close"
                >
                    Закрыть спринт
                </PxButton>
            </template>
        </PxModal>
    </article>
</template>

<style scoped>
.sprint {
    display: flex;
    flex-direction: column;
    gap: var(--space-24);
    max-width: var(--content-max);
}

.sprint__head {
    display: flex;
    flex-wrap: wrap;
    gap: var(--space-16);
    align-items: flex-end;
    justify-content: space-between;
}

.sprint__heading {
    display: flex;
    flex-direction: column;
    gap: var(--space-8);
}

.sprint__meta {
    display: flex;
    gap: var(--space-12);
    align-items: center;
    font: var(--text-small);
    color: var(--text-muted);
}

.sprint__title {
    margin: 0;
    font: var(--text-page-title);
    color: var(--ink);
    letter-spacing: var(--tracking-page-title);
}

.sprint__goal {
    margin: 0;
    font: var(--text-body-lg);
    color: var(--text-2);
}

.sprint__actions {
    display: flex;
    flex-wrap: wrap;
    gap: var(--space-12);
}

.sprint__hint,
.sprint__empty,
.sprint__text {
    margin: 0;
    font: var(--text-small);
    color: var(--text-muted);
}

.sprint__stats {
    display: flex;
    flex-wrap: wrap;
    gap: var(--space-16);
}

.sprint__stat {
    display: flex;
    flex: 1 1 var(--access-card);
    flex-direction: column;
    gap: var(--space-6);
    padding: var(--space-20) var(--space-24);
    background: var(--surface);
    border: var(--line) solid var(--border);
    border-radius: var(--radius-24);
}

.sprint__stat-label {
    font: var(--text-small);
    font-weight: 700;
    color: var(--text-muted);
}

.sprint__stat-value {
    font: var(--text-stat-value);
    color: var(--ink);
    letter-spacing: var(--tracking-stat-value);
}

.sprint__warning {
    display: flex;
    gap: var(--space-8);
    align-items: center;
    padding: var(--space-12) var(--space-16);
    margin: 0;
    font: var(--text-small);
    font-weight: 700;
    color: var(--warning-text);
    background: var(--surface);
    border: var(--line) solid var(--warning-border);
    border-radius: var(--radius-16);
}

.sprint__card {
    display: flex;
    flex-direction: column;
    gap: var(--space-16);
    padding: var(--space-24);
    background: var(--surface);
    border: var(--line) solid var(--border);
    border-radius: var(--radius-24);
}

.sprint__card-title {
    margin: 0;
    font: var(--text-card-title);
    color: var(--ink);
    letter-spacing: var(--tracking-card-title);
}

.sprint__tasks {
    display: flex;
    flex-direction: column;
    padding: 0;
    margin: 0;
    list-style: none;
}

.sprint__task {
    display: flex;
    gap: var(--space-12);
    align-items: center;
    padding: var(--space-12) 0;
    border-top: var(--line) solid var(--divider);
}

.sprint__task:first-child {
    border-top: 0;
}

.sprint__open {
    display: flex;
    flex: 1;
    flex-direction: column;
    gap: var(--space-4);
    align-items: flex-start;
    min-width: 0;
    padding: 0;
    text-align: left;
    cursor: pointer;
    background: transparent;
    border: 0;
}

.sprint__open:focus-visible {
    outline: var(--line-bold) solid var(--primary);
    outline-offset: var(--line-bold);
}

.sprint__label {
    font: var(--text-caption);
    font-weight: 800;
    color: var(--text-muted);
}

.sprint__name {
    font: var(--text-body);
    font-weight: 700;
    color: var(--ink);
}

.sprint__open:hover .sprint__name {
    color: var(--primary);
}

.sprint__name--done {
    color: var(--text-muted);
    text-decoration: line-through;
}

.sprint__sp {
    min-width: var(--control-sm);
    font: var(--text-small);
    font-weight: 700;
    color: var(--text-2);
    text-align: right;
}

.sprint__form {
    display: flex;
    flex-direction: column;
    gap: var(--space-16);
}

.sprint__fieldset {
    display: flex;
    flex-direction: column;
    gap: var(--space-8);
    padding: 0;
    margin: 0;
    border: 0;
}

.sprint__legend {
    margin-bottom: var(--space-8);
    font: var(--text-small);
    font-weight: 700;
    color: var(--text-strong);
}

.sprint__radio {
    display: flex;
    gap: var(--space-8);
    align-items: center;
    font: var(--text-small);
    color: var(--text-strong);
    cursor: pointer;
}

.sprint__radio input {
    width: var(--checkbox);
    height: var(--checkbox);
    accent-color: var(--primary);
}
</style>
