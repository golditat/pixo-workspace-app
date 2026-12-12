<script setup lang="ts">
import { ago, type StatusInfo } from '@pixo/core';
import { FileText, History, PanelRightClose } from 'lucide-vue-next';
import { computed, ref } from 'vue';

import { PxAvatar, PxBadge, PxCard } from '../ui';
import type { HistoryEntry } from './types';

const {
    tasks,
    backlinks,
    history,
    author,
    now = Date.now(),
    collapsible = false,
} = defineProps<{
    tasks: { path: string; id: string; title: string; status: StatusInfo }[];
    backlinks: { path: string; label: string }[];
    history: HistoryEntry[];
    // Кто сделал запись истории: имя человека или агента.
    author: (entry: HistoryEntry) => string;
    now?: number;
    // Кнопка «свернуть панель» — по итогам пилота: история занимала место без права на него.
    collapsible?: boolean;
}>();

const emit = defineEmits<{
    open: [path: string];
    compare: [entry: HistoryEntry];
    revert: [entry: HistoryEntry];
    collapse: [];
}>();

// Как на макете: три последние записи, остальное — по «Вся история».
const showAll = ref(false);
const shown = computed(() => (showAll.value ? history : history.slice(0, 3)));
</script>

<template>
    <aside
        class="doc-panel"
        aria-label="Связи документа"
    >
        <button
            v-if="collapsible"
            type="button"
            class="doc-panel__collapse"
            title="Свернуть панель"
            aria-label="Свернуть панель"
            @click="emit('collapse')"
        >
            <PanelRightClose
                :size="16"
                :stroke-width="1.8"
                aria-hidden="true"
            />
        </button>
        <PxCard
            v-if="tasks.length > 0"
            class="doc-panel__section"
        >
            <h2 class="doc-panel__title">Связанные задачи</h2>
            <button
                v-for="task in tasks"
                :key="task.path"
                type="button"
                class="doc-panel__task"
                @click="emit('open', task.path)"
            >
                <span class="doc-panel__task-head">
                    <span class="doc-panel__task-id">{{ task.id }}</span>
                    <PxBadge :tone="task.status.tone">{{ task.status.label }}</PxBadge>
                </span>
                <span class="doc-panel__task-title">{{ task.title }}</span>
            </button>
        </PxCard>

        <PxCard
            v-if="backlinks.length > 0"
            class="doc-panel__section"
        >
            <h2 class="doc-panel__title">Обратные ссылки · {{ backlinks.length }}</h2>
            <button
                v-for="link in backlinks"
                :key="link.path"
                type="button"
                class="doc-panel__link"
                @click="emit('open', link.path)"
            >
                <FileText
                    :size="16"
                    :stroke-width="1.8"
                    aria-hidden="true"
                />
                {{ link.label }}
            </button>
        </PxCard>

        <PxCard class="doc-panel__section">
            <h2 class="doc-panel__title">История</h2>
            <p
                v-if="history.length === 0"
                class="doc-panel__empty"
            >
                Файл ещё не в истории — появится после первого коммита.
            </p>
            <div
                v-for="entry in shown"
                :key="entry.commit"
                class="doc-panel__entry"
            >
                <PxAvatar
                    :name="author(entry)"
                    size="sm"
                    :kind="entry.agent ? 'agent' : 'person'"
                />
                <div class="doc-panel__entry-text">
                    <span class="doc-panel__entry-summary">{{ entry.summary }}</span>
                    <span class="doc-panel__entry-meta">
                        {{ author(entry) }} · {{ ago(entry.time * 1000, now) }}
                    </span>
                    <span class="doc-panel__entry-actions">
                        <button
                            type="button"
                            class="doc-panel__action"
                            @click="emit('compare', entry)"
                        >
                            Сравнить
                        </button>
                        <button
                            type="button"
                            class="doc-panel__action"
                            @click="emit('revert', entry)"
                        >
                            Вернуть эту версию
                        </button>
                    </span>
                </div>
            </div>
            <button
                v-if="history.length > 3"
                type="button"
                class="doc-panel__all"
                @click="showAll = !showAll"
            >
                <History
                    :size="16"
                    :stroke-width="1.8"
                    aria-hidden="true"
                />
                {{ showAll ? 'Свернуть' : 'Вся история' }}
            </button>
        </PxCard>
    </aside>
</template>

<style scoped>
.doc-panel {
    display: flex;
    flex: 0 0 var(--doc-panel);
    flex-direction: column;
    gap: var(--space-12);
    min-width: 0;
}

.doc-panel__collapse {
    display: inline-flex;
    align-items: center;
    justify-content: flex-end;
    padding: 0;
    color: var(--text-muted);
    cursor: pointer;
    background: transparent;
    border: 0;
}

.doc-panel__collapse:hover,
.doc-panel__collapse:focus-visible {
    color: var(--primary);
}

.doc-panel__section {
    display: flex;
    flex-direction: column;
    gap: var(--space-12);
}

.doc-panel__title {
    margin: 0;
    font: var(--text-body);
    font-weight: 800;
    color: var(--ink);
}

.doc-panel__task {
    display: flex;
    flex-direction: column;
    gap: var(--space-6);
    padding: var(--space-12);
    text-align: left;
    cursor: pointer;
    background: var(--surface-subtle);
    border: 0;
    border-radius: var(--radius-14);
}

.doc-panel__task:hover {
    background: var(--primary-tint);
}

.doc-panel__task-head {
    display: flex;
    gap: var(--space-8);
    align-items: center;
    justify-content: space-between;
}

.doc-panel__task-id {
    font: var(--text-caption);
    font-weight: 800;
    color: var(--text-muted);
}

.doc-panel__task-title {
    font: var(--text-small);
    font-weight: 700;
    color: var(--ink);
}

.doc-panel__link {
    display: flex;
    gap: var(--space-8);
    align-items: center;
    padding: var(--space-4) 0;
    font: var(--text-small);
    font-weight: 600;
    color: var(--text-2);
    text-align: left;
    cursor: pointer;
    background: transparent;
    border: 0;
}

.doc-panel__link svg {
    flex: 0 0 auto;
    color: var(--text-muted);
}

.doc-panel__link:hover {
    color: var(--primary);
}

.doc-panel__empty {
    margin: 0;
    font: var(--text-small);
    color: var(--text-muted);
}

.doc-panel__entry {
    display: flex;
    gap: var(--space-10);
    align-items: flex-start;
}

.doc-panel__entry-text {
    display: flex;
    flex-direction: column;
    min-width: 0;
}

.doc-panel__entry-summary {
    font: var(--text-small);
    font-weight: 600;
    color: var(--text-strong);
    overflow-wrap: anywhere;
}

.doc-panel__entry-meta {
    font: var(--text-caption);
    color: var(--text-muted);
}

.doc-panel__entry-actions {
    display: flex;
    gap: var(--space-12);
    height: 0;
    overflow: hidden;
}

.doc-panel__entry:hover .doc-panel__entry-actions,
.doc-panel__entry:focus-within .doc-panel__entry-actions {
    height: auto;
}

.doc-panel__action,
.doc-panel__all {
    display: inline-flex;
    gap: var(--space-6);
    align-items: center;
    padding: 0;
    font: var(--text-caption);
    font-weight: 700;
    color: var(--primary);
    cursor: pointer;
    background: transparent;
    border: 0;
}

.doc-panel__all {
    font: var(--text-small);
    font-weight: 700;
}
</style>
