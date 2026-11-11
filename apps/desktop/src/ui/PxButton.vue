<script setup lang="ts">
import PxSpinner from './PxSpinner.vue';

// Одна primary на экран, карточку или модалку; остальные — secondary или outline.
// danger — удаление и откат; ghost — пункты навигации и тулбаров.
export type PxButtonVariant = 'primary' | 'secondary' | 'outline' | 'danger' | 'ghost';
export type PxButtonSize = 'sm' | 'md' | 'lg';

const {
    variant = 'primary',
    size = 'md',
    type = 'button',
    disabled = false,
    loading = false,
} = defineProps<{
    variant?: PxButtonVariant;
    size?: PxButtonSize;
    type?: 'button' | 'submit' | 'reset';
    disabled?: boolean;
    // Идёт действие: спиннер вместо иконки, текст и ширина сохраняются.
    loading?: boolean;
}>();

defineSlots<{
    default?: () => unknown;
    icon?: () => unknown;
}>();
</script>

<template>
    <button
        class="px-button"
        :class="[`px-button--${variant}`, `px-button--${size}`, { 'px-button--loading': loading }]"
        :type="type"
        :disabled="disabled || loading"
        :aria-busy="loading || undefined"
    >
        <PxSpinner v-if="loading" />
        <span
            v-else-if="$slots.icon"
            class="px-button__icon"
        >
            <slot name="icon" />
        </span>
        <slot />
    </button>
</template>

<style scoped>
.px-button {
    display: inline-flex;
    flex-shrink: 0;
    gap: var(--space-8);
    align-items: center;
    justify-content: center;
    height: var(--control-md);
    padding: 0 var(--space-20);
    font: var(--text-button);
    white-space: nowrap;
    cursor: pointer;
    border: var(--line) solid transparent;
    border-radius: var(--radius-14);
    transition:
        background-color var(--motion-fast),
        border-color var(--motion-fast),
        color var(--motion-fast),
        transform var(--motion-fast);
}

.px-button__icon {
    display: inline-flex;
}

.px-button:disabled:not(.px-button--loading) {
    color: var(--text-disabled);
    cursor: not-allowed;
    border-color: transparent;
}

/* Выключенная кнопка серая; у ghost фона нет и в покое. */
.px-button:disabled:not(.px-button--ghost, .px-button--loading) {
    background: var(--bg-page);
}

/* Во время загрузки кнопка не выглядит выключенной — цвет варианта остаётся. */
.px-button--loading {
    cursor: progress;
}

.px-button:not(:disabled):active {
    transform: translateY(var(--press-shift));
}

/* Меньше 44px кликабельного не бывает. */
.px-button--sm {
    height: var(--control-sm);
    padding: 0 var(--space-16);
    border-radius: var(--radius-12);
}

.px-button--lg {
    height: var(--control-lg);
    padding: 0 var(--space-24);
}

.px-button--primary {
    color: var(--on-primary);
    background: var(--primary);
}

.px-button--primary:not(:disabled):hover {
    background: var(--primary-hover);
}

.px-button--secondary {
    color: var(--text-strong);
    background: var(--bg-page);
}

.px-button--secondary:not(:disabled):hover {
    background: var(--border);
}

.px-button--outline {
    color: var(--ink);
    background: var(--surface);
    border-color: var(--border);
}

.px-button--outline:not(:disabled):hover {
    border-color: var(--primary-muted);
}

/* Опасное действие — контурное: рядом всегда есть главная кнопка. */
.px-button--danger {
    color: var(--danger-text);
    background: var(--surface);
    border-color: var(--danger-border);
}

.px-button--danger:not(:disabled):hover {
    background: var(--danger-bg);
}

.px-button--ghost {
    color: var(--text-2);
    background: transparent;
}

.px-button--ghost:not(:disabled):hover {
    background: var(--primary-tint);
}
</style>
