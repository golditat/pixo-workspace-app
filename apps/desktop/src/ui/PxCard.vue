<script setup lang="ts">
// page — карточка страницы (radius-24, padding 24); list — карточка в списке (radius-20, padding 20);
// subtle — вложенный блок внутри карточки (surface-subtle, без рамки).
const { variant = 'page', as = 'section' } = defineProps<{
    variant?: 'page' | 'list' | 'subtle';
    as?: 'section' | 'article' | 'div' | 'aside';
}>();

defineSlots<{ default?: () => unknown }>();
</script>

<template>
    <component
        :is="as"
        class="px-card"
        :class="`px-card--${variant}`"
    >
        <slot />
    </component>
</template>

<style scoped>
.px-card {
    display: flex;
    flex-direction: column;
    gap: var(--space-16);
    min-width: 0;
}

.px-card--page {
    padding: var(--space-24);
    background: var(--surface);
    border: var(--line) solid var(--border);
    border-radius: var(--radius-24);
}

.px-card--list {
    gap: var(--space-12);
    padding: var(--space-20);
    background: var(--surface);
    border: var(--line) solid var(--border);
    border-radius: var(--radius-20);
}

.px-card--subtle {
    gap: var(--space-6);
    padding: var(--space-12);
    background: var(--surface-subtle);
    border-radius: var(--radius-14);
}
</style>
