<script setup lang="ts">
// Тег («#выплаты») или фильтр. С `selectable` — кнопка-переключатель.
const { selectable = false } = defineProps<{
    selectable?: boolean;
}>();

const selected = defineModel<boolean>('selected', { default: false });

defineSlots<{
    default?: () => unknown;
    icon?: () => unknown;
}>();
</script>

<template>
    <button
        v-if="selectable"
        type="button"
        class="px-chip px-chip--selectable"
        :class="{ 'px-chip--selected': selected }"
        :aria-pressed="selected"
        @click="selected = !selected"
    >
        <slot name="icon" />
        <slot />
    </button>
    <span
        v-else
        class="px-chip"
    >
        <slot name="icon" />
        <slot />
    </span>
</template>

<style scoped>
.px-chip {
    display: inline-flex;
    gap: var(--space-4);
    align-items: center;
    padding: var(--space-4) var(--space-10);
    font: var(--text-tag);
    color: var(--text-2);
    white-space: nowrap;
    background: var(--bg-page);
    border: var(--line) solid transparent;
    border-radius: var(--radius-pill);
}

/* Кликабельный чип — не меньше 44px по высоте. */
.px-chip--selectable {
    min-height: var(--control-sm);
    padding: 0 var(--space-16);
    cursor: pointer;
    background: var(--surface);
    border-color: var(--border);
    transition:
        background-color var(--motion-fast),
        border-color var(--motion-fast),
        color var(--motion-fast);
}

.px-chip--selectable:hover {
    border-color: var(--primary-muted);
}

.px-chip--selected,
.px-chip--selected:hover {
    color: var(--primary);
    background: var(--primary-soft);
    border-color: var(--primary-soft);
}
</style>
