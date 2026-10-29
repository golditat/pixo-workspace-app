<script setup lang="ts">
// Пустое состояние по ДС: пунктирная рамка, иконка в плитке 48px, заголовок, одна строка, одна кнопка.
const { title, text = undefined } = defineProps<{
    title: string;
    text?: string;
}>();

defineSlots<{
    icon?: () => unknown;
    action?: () => unknown;
}>();
</script>

<template>
    <div class="px-empty">
        <span
            v-if="$slots.icon"
            class="px-empty__icon"
        >
            <slot name="icon" />
        </span>
        <p class="px-empty__title">{{ title }}</p>
        <p
            v-if="text"
            class="px-empty__text"
        >
            {{ text }}
        </p>
        <div
            v-if="$slots.action"
            class="px-empty__action"
        >
            <slot name="action" />
        </div>
    </div>
</template>

<style scoped>
.px-empty {
    display: flex;
    flex-direction: column;
    gap: var(--space-8);
    align-items: center;
    padding: var(--space-40) var(--space-24);
    text-align: center;
    border: var(--line) dashed var(--border-dashed);
    border-radius: var(--radius-24);
}

.px-empty__icon {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: var(--icon-tile-lg);
    height: var(--icon-tile-lg);
    margin-bottom: var(--space-8);
    color: var(--primary);
    background: var(--primary-soft);
    border-radius: var(--radius-14);
}

.px-empty__title {
    margin: 0;
    font: var(--text-card-title);
    color: var(--ink);
    letter-spacing: var(--tracking-card-title);
}

.px-empty__text {
    margin: 0;
    font: var(--text-small);
    color: var(--text-muted);
}

.px-empty__action {
    margin-top: var(--space-8);
}
</style>
