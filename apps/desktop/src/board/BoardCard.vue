<script setup lang="ts">
import { type BoardCard, TASK_TYPE_LABELS } from '@pixo/core';
import { Check, GitPullRequest, Link2, Lock, Pin } from 'lucide-vue-next';
import { computed } from 'vue';

import { PxAvatar } from '../ui';

// Карточка задачи на доске (экран 2): номер и тип, название, одна плашка, исполнитель, ссылки, балл.
const {
    card,
    scoreLabel,
    mr = null,
} = defineProps<{
    card: BoardCard;
    // «Балл приоритета RICE» — подсказка у числа.
    scoreLabel: string;
    // Последний MR задачи из кодовых репозиториев (P-37): «MR !318 · открыт».
    mr?: string | null;
}>();

const score = computed(() => (card.score === null ? null : Math.round(card.score)));
</script>

<template>
    <div
        class="board-card"
        :class="{ 'board-card--done': card.done }"
    >
        <div class="board-card__head">
            <span class="board-card__id">
                <Check
                    v-if="card.done"
                    class="board-card__check"
                    :size="16"
                    :stroke-width="1.8"
                    aria-label="Готово"
                />
                {{ card.label }}
            </span>
            <span
                class="board-card__type"
                :class="{ 'board-card__type--bug': card.type === 'bug' }"
            >
                {{ TASK_TYPE_LABELS[card.type] ?? card.type }}
            </span>
        </div>
        <span class="board-card__title">{{ card.title || 'Без названия' }}</span>
        <span
            v-if="card.badge"
            class="board-card__badge"
            :class="`board-card__badge--${card.badge.kind}`"
        >
            <Lock
                v-if="card.badge.kind === 'blocked'"
                :size="14"
                :stroke-width="1.8"
                aria-hidden="true"
            />
            <Pin
                v-else
                :size="14"
                :stroke-width="1.8"
                aria-hidden="true"
            />
            {{ card.badge.text }}
        </span>
        <div class="board-card__foot">
            <PxAvatar
                v-if="card.assignee"
                :name="card.assignee"
            />
            <span
                v-else
                class="board-card__nobody"
                role="img"
                aria-label="Без исполнителя"
            />
            <span
                v-if="card.links > 0"
                class="board-card__links"
                :title="`Документов: ${card.links}`"
            >
                <Link2
                    :size="14"
                    :stroke-width="1.8"
                    aria-hidden="true"
                />
                {{ card.links }}
            </span>
            <span
                v-if="mr"
                class="board-card__links"
                :title="mr"
            >
                <GitPullRequest
                    :size="14"
                    :stroke-width="1.8"
                    aria-hidden="true"
                />
                {{ mr.split(' · ')[0]?.replace('MR ', '') }}
            </span>
            <span class="board-card__spacer" />
            <span
                v-if="score !== null"
                class="board-card__score"
                :title="scoreLabel"
                :aria-label="`${scoreLabel}: ${score}`"
            >
                {{ score }}
            </span>
        </div>
    </div>
</template>

<style scoped>
.board-card {
    display: flex;
    flex-direction: column;
    gap: var(--space-10);
    padding: var(--space-16);
    text-align: left;
    background: var(--surface);
    border: var(--line) solid var(--border);
    border-radius: var(--radius-20);
}

.board-card__head {
    display: flex;
    gap: var(--space-8);
    align-items: center;
    justify-content: space-between;
}

.board-card__id {
    display: flex;
    gap: var(--space-6);
    align-items: center;
    font: var(--text-caption);
    font-weight: 800;
    color: var(--text-muted);
}

.board-card__check {
    color: var(--success);
}

.board-card__type {
    padding: var(--space-4) var(--space-8);
    font: var(--text-caption);
    font-weight: 700;
    color: var(--text-2);
    background: var(--bg-page);
    border-radius: var(--radius-8);
}

.board-card__type--bug {
    color: var(--danger-text);
    background: var(--danger-bg);
}

.board-card__title {
    font: var(--text-body);
    font-weight: 700;
    color: var(--ink);
}

.board-card--done .board-card__title {
    color: var(--text-2);
}

.board-card__badge {
    display: flex;
    gap: var(--space-6);
    align-items: center;
    padding: var(--space-8) var(--space-10);
    font: var(--text-caption);
    font-weight: 700;
    border-radius: var(--radius-10);
}

.board-card__badge--blocked {
    color: var(--danger-text);
    background: var(--danger-bg);
}

.board-card__badge--pinned {
    color: var(--text-2);
    background: var(--surface-subtle);
}

.board-card__foot {
    display: flex;
    gap: var(--space-12);
    align-items: center;
    font: var(--text-caption);
    font-weight: 700;
    color: var(--text-muted);
}

.board-card__nobody {
    box-sizing: border-box;
    width: var(--avatar-md);
    height: var(--avatar-md);
    border: var(--line-bold) dashed var(--border-dashed);
    border-radius: var(--radius-pill);
}

.board-card__links {
    display: flex;
    gap: var(--space-4);
    align-items: center;
}

.board-card__spacer {
    flex: 1;
}

.board-card__score {
    font: var(--text-tag);
    font-weight: 800;
    font-variant-numeric: tabular-nums;
    color: var(--ink);
}
</style>
