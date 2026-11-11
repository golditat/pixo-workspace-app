<script setup lang="ts">
import {
    plural,
    type StatusInfo,
    type StatusStep,
    TASK_TYPE_LABELS,
    type TaskCard,
    textSegments,
} from '@pixo/core';
import { Check, Clock, FileCode, FileText, Lock } from 'lucide-vue-next';
import { ref } from 'vue';

import { PxAvatar, PxBadge, PxButton, PxCard } from '../ui';
import type { ActivityView } from './types';

const {
    card,
    label,
    status,
    steps,
    criteria,
    sprintDaysLeft,
    due,
    epic,
    documents,
    blockers,
    activity,
    linkLabel,
} = defineProps<{
    card: TaskCard;
    label: string;
    status: StatusInfo;
    steps: StatusStep[];
    criteria: { done: number; total: number };
    sprintDaysLeft: number | null;
    due: string | null;
    epic: string | null;
    documents: { target: string; path: string; label: string }[];
    blockers: { id: string; path: string | null; title: string; status: StatusInfo }[];
    activity: ActivityView[];
    linkLabel: (target: string) => string;
}>();

const emit = defineEmits<{
    status: [status: string];
    toggle: [index: number];
    comment: [body: string];
    open: [path: string];
    openLink: [target: string];
    source: [];
}>();

const draft = ref('');
function send(): void {
    if (!draft.value.trim()) return;
    emit('comment', draft.value);
    draft.value = '';
}

function sprintText(days: number): string {
    return days === 0
        ? 'Спринт: последний день'
        : `Спринт: ещё ${days} ${plural(days, 'день', 'дня', 'дней')}`;
}
</script>

<template>
    <div class="task-view">
        <div class="task-view__main">
            <PxCard class="task-view__section">
                <div class="task-view__meta">
                    <span class="task-view__id">{{ label }}</span>
                    <span class="task-view__type">{{
                        TASK_TYPE_LABELS[card.type] ?? card.type
                    }}</span>
                    <PxBadge :tone="status.tone">{{ status.label }}</PxBadge>
                    <PxButton
                        class="task-view__source"
                        variant="ghost"
                        size="sm"
                        @click="emit('source')"
                    >
                        <template #icon>
                            <FileCode
                                :size="16"
                                :stroke-width="1.8"
                                aria-hidden="true"
                            />
                        </template>
                        Markdown
                    </PxButton>
                </div>
                <h1 class="task-view__title">{{ card.title || 'Без названия' }}</h1>
                <ol
                    class="task-view__steps"
                    aria-label="Статус задачи"
                >
                    <li
                        v-for="(step, index) in steps"
                        :key="step.id"
                        class="task-view__step"
                        :class="`task-view__step--${step.state}`"
                    >
                        <span
                            v-if="index > 0"
                            class="task-view__step-line"
                            aria-hidden="true"
                        />
                        <button
                            type="button"
                            class="task-view__step-button"
                            :aria-current="step.state === 'current' ? 'step' : undefined"
                            :disabled="!step.allowed"
                            :title="
                                step.allowed || step.state === 'current'
                                    ? undefined
                                    : 'Переход запрещён правилами пространства'
                            "
                            @click="emit('status', step.id)"
                        >
                            <span
                                class="task-view__step-dot"
                                aria-hidden="true"
                            >
                                <Check
                                    v-if="step.state === 'done'"
                                    :size="16"
                                    :stroke-width="3"
                                />
                                <template v-else>{{ index + 1 }}</template>
                            </span>
                            {{ step.label }}
                        </button>
                    </li>
                </ol>
                <div class="task-view__facts">
                    <span
                        v-if="criteria.total > 0"
                        class="task-view__fact"
                    >
                        <Check
                            :size="16"
                            :stroke-width="1.8"
                            aria-hidden="true"
                        />
                        Критерии: {{ criteria.done }} из {{ criteria.total }}
                    </span>
                    <span
                        v-if="sprintDaysLeft !== null"
                        class="task-view__fact"
                    >
                        <Clock
                            :size="16"
                            :stroke-width="1.8"
                            aria-hidden="true"
                        />
                        {{ sprintText(sprintDaysLeft) }}
                    </span>
                </div>
            </PxCard>

            <PxCard class="task-view__section">
                <h2 class="task-view__h2">Описание</h2>
                <p
                    v-if="card.description"
                    class="task-view__text"
                >
                    <template
                        v-for="(part, index) in textSegments(card.description)"
                        :key="index"
                    >
                        <button
                            v-if="'link' in part"
                            type="button"
                            class="task-view__link"
                            @click="emit('openLink', part.link)"
                        >
                            {{ part.alias ?? linkLabel(part.link) }}
                        </button>
                        <template v-else>{{ part.text }}</template>
                    </template>
                </p>
                <p
                    v-else
                    class="task-view__empty"
                >
                    Описания пока нет.
                </p>
                <template v-if="card.criteria.length > 0">
                    <h3 class="task-view__h3">Критерии приёмки</h3>
                    <div class="task-view__criteria">
                        <label
                            v-for="(item, index) in card.criteria"
                            :key="index"
                            class="task-view__criterion"
                        >
                            <input
                                type="checkbox"
                                class="task-view__checkbox"
                                :checked="item.done"
                                @change="emit('toggle', index)"
                            />
                            {{ item.text }}
                        </label>
                    </div>
                </template>
                <template v-if="documents.length > 0">
                    <h3 class="task-view__h3">Документы</h3>
                    <div class="task-view__docs">
                        <button
                            v-for="doc in documents"
                            :key="doc.path"
                            type="button"
                            class="task-view__doc"
                            @click="emit('open', doc.path)"
                        >
                            <FileText
                                :size="16"
                                :stroke-width="1.8"
                                aria-hidden="true"
                            />
                            {{ doc.label }}
                        </button>
                    </div>
                </template>
            </PxCard>

            <PxCard class="task-view__section">
                <h2 class="task-view__h2">Активность</h2>
                <ul
                    v-if="activity.length > 0"
                    class="task-view__feed"
                    aria-label="Лента активности"
                >
                    <li
                        v-for="item in activity"
                        :key="item.key"
                        class="task-view__event"
                    >
                        <PxAvatar
                            :name="item.name"
                            :kind="item.agent ? 'agent' : 'person'"
                        />
                        <div class="task-view__event-body">
                            <span class="task-view__event-head">
                                {{ item.name }}
                                <span class="task-view__event-time">· {{ item.when }}</span>
                            </span>
                            <div
                                v-if="item.kind === 'comment'"
                                class="task-view__bubble"
                                :class="{ 'task-view__bubble--agent': item.agent }"
                            >
                                <template
                                    v-for="(part, index) in textSegments(item.text)"
                                    :key="index"
                                >
                                    <button
                                        v-if="'link' in part"
                                        type="button"
                                        class="task-view__link"
                                        @click="emit('openLink', part.link)"
                                    >
                                        {{ part.alias ?? linkLabel(part.link) }}
                                    </button>
                                    <template v-else>{{ part.text }}</template>
                                </template>
                            </div>
                            <span
                                v-else
                                class="task-view__change"
                            >
                                {{ item.text }}
                            </span>
                        </div>
                    </li>
                </ul>
                <form
                    class="task-view__composer"
                    @submit.prevent="send"
                >
                    <label
                        for="task-comment"
                        class="task-view__composer-label"
                    >
                        Комментарий
                    </label>
                    <textarea
                        id="task-comment"
                        v-model="draft"
                        class="task-view__textarea"
                        placeholder="Напишите комментарий, @ — упомянуть, [[ — ссылка"
                    />
                    <div class="task-view__composer-actions">
                        <PxButton
                            type="submit"
                            :disabled="!draft.trim()"
                        >
                            Отправить комментарий
                        </PxButton>
                    </div>
                </form>
            </PxCard>
        </div>

        <aside
            class="task-view__aside"
            aria-label="Свойства задачи"
        >
            <PxCard class="task-view__props">
                <h2 class="task-view__h4">Свойства</h2>
                <dl class="task-view__list">
                    <div class="task-view__prop">
                        <dt>Исполнитель</dt>
                        <dd>
                            <template v-if="card.assignee">
                                <PxAvatar
                                    :name="card.assignee"
                                    size="sm"
                                />
                                {{ card.assignee }}
                            </template>
                            <template v-else>—</template>
                        </dd>
                    </div>
                    <div class="task-view__prop">
                        <dt>Эпик</dt>
                        <dd>{{ epic ?? '—' }}</dd>
                    </div>
                    <div class="task-view__prop">
                        <dt>Спринт</dt>
                        <dd>{{ card.sprint ?? '—' }}</dd>
                    </div>
                    <div class="task-view__prop">
                        <dt>Оценка</dt>
                        <dd>{{ card.estimate === null ? '—' : `${card.estimate} SP` }}</dd>
                    </div>
                    <div class="task-view__prop">
                        <dt>Срок</dt>
                        <dd>{{ due ?? '—' }}</dd>
                    </div>
                </dl>
            </PxCard>
            <PxCard
                v-if="blockers.length > 0"
                class="task-view__section task-view__blockers"
            >
                <h2 class="task-view__h4">
                    <Lock
                        class="task-view__lock"
                        :size="18"
                        :stroke-width="2"
                        aria-hidden="true"
                    />
                    Блокируется
                </h2>
                <button
                    v-for="blocker in blockers"
                    :key="blocker.id"
                    type="button"
                    class="task-view__blocker"
                    :disabled="blocker.path === null"
                    @click="blocker.path && emit('open', blocker.path)"
                >
                    <span class="task-view__blocker-text">
                        <span class="task-view__id">{{ blocker.id }}</span>
                        <span class="task-view__blocker-title">
                            {{ blocker.title || 'Задача не найдена' }}
                        </span>
                    </span>
                    <PxBadge
                        v-if="blocker.path"
                        :tone="blocker.status.tone"
                    >
                        {{ blocker.status.label }}
                    </PxBadge>
                </button>
            </PxCard>
        </aside>
    </div>
</template>

<style scoped>
.task-view {
    display: flex;
    flex-wrap: wrap;
    gap: var(--space-20);
    align-items: flex-start;
}

.task-view__main {
    display: flex;
    flex: 999 1 var(--task-main-min);
    flex-direction: column;
    gap: var(--space-20);
    min-width: 0;
}

.task-view__aside {
    display: flex;
    flex: 1 1 var(--task-aside-min);
    flex-direction: column;
    gap: var(--space-20);
    min-width: 0;
    max-width: var(--task-aside);
}

.task-view__section {
    display: flex;
    flex-direction: column;
    gap: var(--space-20);
}

.task-view__meta {
    display: flex;
    flex-wrap: wrap;
    gap: var(--space-12);
    align-items: center;
}

.task-view__source {
    margin-left: auto;
}

.task-view__id {
    font: var(--text-tag);
    font-weight: 800;
    color: var(--text-muted);
}

.task-view__type {
    padding: var(--space-4) var(--space-8);
    font: var(--text-caption);
    font-weight: 700;
    color: var(--text-2);
    background: var(--bg-page);
    border-radius: var(--radius-8);
}

.task-view__title {
    margin: 0;
    font: var(--text-detail-title);
    color: var(--ink);
    letter-spacing: var(--tracking-detail-title);
}

.task-view__steps {
    display: flex;
    flex-wrap: wrap;
    gap: var(--space-12);
    align-items: center;
    padding: 0;
    margin: 0;
    list-style: none;
}

.task-view__step {
    display: flex;
    flex: 0 1 auto;
    gap: var(--space-12);
    align-items: center;
}

.task-view__step:not(:first-child) {
    flex: 1 1 auto;
}

.task-view__step-line {
    flex: 1 1 var(--space-24);
    min-width: var(--space-16);
    height: var(--line-bold);
    background: var(--border);
}

.task-view__step--done .task-view__step-line,
.task-view__step--current .task-view__step-line {
    background: var(--success);
}

.task-view__step-button {
    display: flex;
    gap: var(--space-10);
    align-items: center;
    padding: 0;
    font: var(--text-small);
    font-weight: 700;
    color: var(--ink);
    white-space: nowrap;
    cursor: pointer;
    background: transparent;
    border: 0;
    border-radius: var(--radius-pill);
}

.task-view__step-button:disabled {
    cursor: default;
}

.task-view__step-dot {
    display: flex;
    flex: 0 0 auto;
    align-items: center;
    justify-content: center;
    width: var(--step);
    height: var(--step);
    font: var(--text-tag);
    font-weight: 800;
    color: var(--on-primary);
    background: var(--success);
    border-radius: var(--radius-pill);
}

.task-view__step--current .task-view__step-button {
    font-weight: 800;
}

.task-view__step--current .task-view__step-dot {
    background: var(--primary);
    box-shadow: 0 0 0 var(--step-ring) var(--primary-soft);
}

.task-view__step--next .task-view__step-button {
    font-weight: 600;
    color: var(--text-muted);
}

.task-view__step--next .task-view__step-dot {
    color: var(--text-muted);
    background: var(--surface);
    border: var(--line-bold) dashed var(--border-dashed);
}

.task-view__step-button:not(:disabled):hover {
    color: var(--primary);
}

.task-view__facts {
    display: flex;
    flex-wrap: wrap;
    gap: var(--space-8);
}

.task-view__fact {
    display: inline-flex;
    gap: var(--space-6);
    align-items: center;
    padding: var(--space-8) var(--space-12);
    font: var(--text-tag);
    color: var(--text-2);
    background: var(--surface-subtle);
    border-radius: var(--radius-pill);
}

.task-view__h2 {
    margin: 0;
    font: var(--text-card-section);
    color: var(--ink);
    letter-spacing: var(--tracking-card-section);
}

.task-view__h3,
.task-view__h4 {
    display: flex;
    gap: var(--space-8);
    align-items: center;
    margin: 0;
    font: var(--text-card-title);
    color: var(--ink);
}

.task-view__text {
    max-width: 72ch;
    margin: 0;
    font: var(--text-body-lg);
    white-space: pre-line;
}

.task-view__empty {
    margin: 0;
    font: var(--text-small);
    color: var(--text-muted);
}

.task-view__link {
    display: inline-flex;
    padding: var(--nudge) var(--space-8);
    font: inherit;
    font-weight: 700;
    color: var(--primary);
    white-space: normal;
    cursor: pointer;
    background: var(--primary-tint);
    border: 0;
    border-radius: var(--radius-8);
}

.task-view__link:hover {
    color: var(--primary-hover);
}

.task-view__criteria {
    display: flex;
    flex-direction: column;
    gap: var(--space-10);
}

.task-view__criterion {
    display: flex;
    gap: var(--space-10);
    align-items: flex-start;
    font: var(--text-body);
}

.task-view__checkbox {
    flex: 0 0 auto;
    width: var(--checkbox);
    height: var(--checkbox);
    margin: var(--nudge) 0 0;
    accent-color: var(--primary);
}

.task-view__docs {
    display: flex;
    flex-wrap: wrap;
    gap: var(--space-8);
}

.task-view__doc {
    display: inline-flex;
    gap: var(--space-8);
    align-items: center;
    height: var(--control-sm);
    padding: 0 var(--space-14);
    font: var(--text-small);
    font-weight: 700;
    color: var(--text-strong);
    cursor: pointer;
    background: var(--surface);
    border: var(--line) solid var(--border);
    border-radius: var(--radius-12);
}

.task-view__doc svg {
    color: var(--text-muted);
}

.task-view__doc:hover {
    border-color: var(--primary-muted);
}

.task-view__feed {
    display: flex;
    flex-direction: column;
    gap: var(--space-20);
    padding: 0;
    margin: 0;
    list-style: none;
}

.task-view__event {
    display: flex;
    gap: var(--space-12);
    align-items: flex-start;
}

.task-view__event-body {
    display: flex;
    flex: 1;
    flex-direction: column;
    gap: var(--space-6);
    min-width: 0;
}

.task-view__event-head {
    font: var(--text-tag);
    color: var(--ink);
}

.task-view__event-time {
    font-weight: 600;
    color: var(--text-muted);
}

.task-view__bubble {
    padding: var(--space-12) var(--space-16);
    font: var(--text-small);
    color: var(--text-strong);
    white-space: pre-line;
    background: var(--surface-subtle);
    border-radius: var(--radius-16);
}

.task-view__bubble--agent {
    background: var(--primary-tint);
    border: var(--line) solid var(--primary-soft);
}

.task-view__change {
    font: var(--text-small);
    font-weight: 600;
    color: var(--text-2);
}

.task-view__composer {
    display: flex;
    flex-direction: column;
    gap: var(--space-8);
}

.task-view__composer-label {
    font: var(--text-small);
    font-weight: 700;
    color: var(--ink);
}

.task-view__textarea {
    min-height: var(--comment-min);
    padding: var(--space-12) var(--space-14);
    font: var(--text-body);
    color: var(--text-strong);
    resize: vertical;
    border: var(--line) solid var(--border-control);
    border-radius: var(--radius-12);
}

.task-view__textarea:focus-visible {
    outline: var(--line-bold) solid var(--primary);
    outline-offset: var(--line-bold);
}

.task-view__composer-actions {
    display: flex;
    justify-content: flex-end;
}

.task-view__props {
    display: flex;
    flex-direction: column;
}

.task-view__props .task-view__h4 {
    margin-bottom: var(--space-8);
}

.task-view__list {
    margin: 0;
}

.task-view__prop {
    display: flex;
    gap: var(--space-12);
    align-items: center;
    justify-content: space-between;
    padding: var(--space-10) 0;
    border-top: var(--line) solid var(--divider);
}

.task-view__prop dt {
    font: var(--text-small);
    font-weight: 600;
    color: var(--text-muted);
}

.task-view__prop dd {
    display: flex;
    gap: var(--space-8);
    align-items: center;
    margin: 0;
    font: var(--text-small);
    font-weight: 700;
    color: var(--ink);
    text-align: right;
}

.task-view__blockers {
    gap: var(--space-12);
    border-color: var(--danger-border);
}

.task-view__lock {
    color: var(--danger-text);
}

.task-view__blocker {
    display: flex;
    gap: var(--space-8);
    align-items: center;
    justify-content: space-between;
    padding: var(--space-12);
    text-align: left;
    cursor: pointer;
    background: var(--surface-subtle);
    border: 0;
    border-radius: var(--radius-14);
}

.task-view__blocker:not(:disabled):hover {
    background: var(--primary-tint);
}

.task-view__blocker-text {
    display: flex;
    flex-direction: column;
    gap: var(--nudge);
}

.task-view__blocker-title {
    font: var(--text-small);
    font-weight: 700;
    color: var(--ink);
}
</style>
