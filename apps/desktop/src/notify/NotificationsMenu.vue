<script setup lang="ts">
import { activityTime, type AppNotification } from '@pixo/core';
import { AtSign, Bell, ListChecks, UserCheck } from 'lucide-vue-next';
import { computed, onBeforeUnmount, onMounted, ref, useId, useTemplateRef } from 'vue';

import { PxAvatar } from '../ui';

// Уведомления (M9): колокольчик со счётчиком непрочитанных и список под ним.
const {
    items,
    unread,
    actorName,
    now = Date.now(),
} = defineProps<{
    items: readonly AppNotification[];
    unread: number;
    // Подпись автора: логин, имя из git или имя агента.
    actorName: (actor: string) => string;
    now?: number;
}>();

const emit = defineEmits<{ open: [notification: AppNotification]; readAll: [] }>();

const id = useId();
const open = ref(false);
const root = useTemplateRef<HTMLElement>('root');
const label = computed(() =>
    unread > 0 ? `Уведомления, непрочитанных: ${unread}` : 'Уведомления',
);
const icons = { assigned: UserCheck, mentioned: AtSign, 'task-changed': ListChecks };

function choose(item: AppNotification): void {
    open.value = false;
    emit('open', item);
}

function onPointer(event: PointerEvent): void {
    if (open.value && root.value && !root.value.contains(event.target as Node)) open.value = false;
}

function onKey(event: KeyboardEvent): void {
    if (open.value && event.key === 'Escape') open.value = false;
}

onMounted(() => {
    document.addEventListener('pointerdown', onPointer);
    document.addEventListener('keydown', onKey);
});
onBeforeUnmount(() => {
    document.removeEventListener('pointerdown', onPointer);
    document.removeEventListener('keydown', onKey);
});
</script>

<template>
    <div
        ref="root"
        class="notifications"
    >
        <button
            type="button"
            class="notifications__toggle"
            :aria-label="label"
            :title="label"
            :aria-expanded="open"
            :aria-controls="id"
            @click="open = !open"
        >
            <Bell
                :size="20"
                :stroke-width="2"
                aria-hidden="true"
            />
            <span
                v-if="unread > 0"
                class="notifications__count"
                aria-hidden="true"
            >
                {{ unread > 99 ? '99+' : unread }}
            </span>
        </button>
        <section
            v-show="open"
            :id="id"
            class="notifications__panel"
            aria-label="Уведомления"
        >
            <header class="notifications__head">
                <h2 class="notifications__title">Уведомления</h2>
                <button
                    v-if="unread > 0"
                    type="button"
                    class="notifications__read-all"
                    @click="emit('readAll')"
                >
                    Прочитать все
                </button>
            </header>
            <p
                v-if="items.length === 0"
                class="notifications__empty"
            >
                Пока ничего. Здесь появится, когда вас назначат, упомянут или изменят вашу задачу.
            </p>
            <ul
                v-else
                class="notifications__list"
            >
                <li
                    v-for="item in items"
                    :key="item.id"
                >
                    <button
                        type="button"
                        class="notifications__item"
                        :class="{ 'notifications__item--unread': !item.read }"
                        @click="choose(item)"
                    >
                        <PxAvatar
                            :name="actorName(item.actor)"
                            :kind="item.actor.startsWith('agent:') ? 'agent' : 'person'"
                            size="sm"
                        />
                        <span class="notifications__text">
                            <span class="notifications__line">
                                <strong>{{ actorName(item.actor) }}</strong>
                                {{ item.action }}
                            </span>
                            <span class="notifications__target">
                                <component
                                    :is="icons[item.kind]"
                                    :size="14"
                                    :stroke-width="1.8"
                                    aria-hidden="true"
                                />
                                {{ item.target }}
                            </span>
                            <span class="notifications__time">
                                {{ activityTime(item.time, now) }}
                            </span>
                        </span>
                        <span
                            v-if="!item.read"
                            class="notifications__dot"
                            aria-label="Не прочитано"
                        />
                    </button>
                </li>
            </ul>
        </section>
    </div>
</template>

<style scoped>
.notifications {
    position: relative;
}

.notifications__toggle {
    position: relative;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: var(--control-sm);
    height: var(--control-sm);
    color: var(--text-2);
    cursor: pointer;
    background: var(--bg-page);
    border: 0;
    border-radius: var(--radius-12);
}

.notifications__toggle:hover {
    color: var(--primary);
}

.notifications__toggle:focus-visible {
    outline: var(--line-bold) solid var(--primary);
    outline-offset: var(--line-bold);
}

.notifications__count {
    position: absolute;
    top: calc(-1 * var(--space-4));
    right: calc(-1 * var(--space-4));
    min-width: var(--space-20);
    padding: 0 var(--space-6);
    font: var(--text-caption);
    font-weight: 800;
    color: var(--on-primary);
    text-align: center;
    background: var(--primary);
    border: var(--line-bold) solid var(--surface);
    border-radius: var(--radius-pill);
}

.notifications__panel {
    position: absolute;
    top: calc(100% + var(--space-8));
    right: 0;
    z-index: 20;
    display: flex;
    flex-direction: column;
    gap: var(--space-8);
    width: var(--notifications-w);
    max-height: var(--notifications-h);
    padding: var(--space-16);
    overflow-y: auto;
    background: var(--surface);
    border: var(--line) solid var(--border);
    border-radius: var(--radius-20);
    box-shadow: var(--shadow-float);
}

.notifications__head {
    display: flex;
    align-items: center;
    justify-content: space-between;
}

.notifications__title {
    margin: 0;
    font: var(--text-card-title);
    color: var(--ink);
}

.notifications__read-all {
    padding: 0;
    font: var(--text-small);
    font-weight: 700;
    color: var(--primary);
    cursor: pointer;
    background: transparent;
    border: 0;
}

.notifications__empty {
    margin: 0;
    font: var(--text-small);
    color: var(--text-muted);
}

.notifications__list {
    display: flex;
    flex-direction: column;
    gap: var(--space-4);
    padding: 0;
    margin: 0;
    list-style: none;
}

.notifications__item {
    display: flex;
    gap: var(--space-10);
    align-items: flex-start;
    width: 100%;
    padding: var(--space-10);
    text-align: left;
    cursor: pointer;
    background: transparent;
    border: 0;
    border-radius: var(--radius-12);
}

.notifications__item:hover,
.notifications__item:focus-visible {
    background: var(--surface-subtle);
}

.notifications__item--unread {
    background: var(--primary-tint);
}

.notifications__text {
    display: flex;
    flex: 1;
    flex-direction: column;
    gap: var(--nudge);
    min-width: 0;
}

.notifications__line {
    font: var(--text-small);
    color: var(--text-strong);
}

.notifications__target {
    display: flex;
    gap: var(--space-4);
    align-items: center;
    font: var(--text-small);
    font-weight: 600;
    color: var(--text-2);
}

.notifications__time {
    font: var(--text-caption);
    color: var(--text-muted);
}

.notifications__dot {
    flex: 0 0 auto;
    width: var(--space-8);
    height: var(--space-8);
    margin-top: var(--space-6);
    background: var(--primary);
    border-radius: var(--radius-pill);
}
</style>
