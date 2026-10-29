<script setup lang="ts">
// Бейдж статуса: цвет фона и слово, без точки-индикатора (правило 12 ДС).
// Какой тон у какого статуса задачи — решает вызывающий (карта статусов будет в core).
export type PxBadgeTone = 'neutral' | 'primary' | 'success' | 'warning' | 'danger' | 'violet';

const { tone = 'neutral' } = defineProps<{
    tone?: PxBadgeTone;
}>();

defineSlots<{ default?: () => unknown }>();
</script>

<template>
    <span
        class="px-badge"
        :class="`px-badge--${tone}`"
    >
        <slot />
    </span>
</template>

<style scoped>
.px-badge {
    display: inline-flex;
    width: fit-content;
    align-items: center;
    padding: var(--space-6) var(--space-12);
    font: var(--text-badge);
    white-space: nowrap;
    border-radius: var(--radius-pill);
}

.px-badge--neutral {
    color: var(--text-2);
    background: var(--bg-page);
}

.px-badge--primary {
    color: var(--primary-hover);
    background: var(--primary-soft);
}

.px-badge--success {
    color: var(--success-text);
    background: var(--success-bg);
}

.px-badge--warning {
    color: var(--warning-text);
    background: var(--warning-bg);
}

.px-badge--danger {
    color: var(--danger-text);
    background: var(--danger-bg);
}

.px-badge--violet {
    color: var(--violet-text);
    background: var(--violet-bg);
}
</style>
