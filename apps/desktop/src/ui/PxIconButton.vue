<script setup lang="ts">
// Кнопка-иконка: подпись обязательна — она же aria-label и всплывающая подсказка.
const {
    label,
    variant = 'ghost',
    size = 'sm',
    active = false,
    disabled = false,
} = defineProps<{
    label: string;
    variant?: 'ghost' | 'outline';
    size?: 'sm' | 'md';
    // Текущий раздел или включённый режим.
    active?: boolean;
    disabled?: boolean;
}>();

defineSlots<{ default?: () => unknown }>();
</script>

<template>
    <button
        type="button"
        class="px-icon-button"
        :class="[
            `px-icon-button--${variant}`,
            `px-icon-button--${size}`,
            { 'px-icon-button--active': active },
        ]"
        :aria-label="label"
        :title="label"
        :disabled="disabled"
    >
        <slot />
    </button>
</template>

<style scoped>
.px-icon-button {
    display: inline-flex;
    flex-shrink: 0;
    align-items: center;
    justify-content: center;
    width: var(--control-sm);
    height: var(--control-sm);
    padding: 0;
    color: var(--text-muted);
    cursor: pointer;
    background: transparent;
    border: var(--line) solid transparent;
    border-radius: var(--radius-12);
    transition:
        background-color var(--motion-fast),
        border-color var(--motion-fast),
        color var(--motion-fast);
}

.px-icon-button--md {
    width: var(--control-md);
    height: var(--control-md);
    border-radius: var(--radius-14);
}

.px-icon-button--outline {
    color: var(--text-2);
    background: var(--surface);
    border-color: var(--border);
}

.px-icon-button:disabled {
    color: var(--text-disabled);
    cursor: not-allowed;
}

.px-icon-button:not(:disabled):hover {
    color: var(--text-strong);
    background: var(--primary-tint);
}

.px-icon-button--active,
.px-icon-button--active:not(:disabled):hover {
    color: var(--primary);
    background: var(--primary-soft);
}
</style>
