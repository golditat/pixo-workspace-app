<script setup lang="ts">
import { CircleAlert, CircleCheck, Info, TriangleAlert, X } from 'lucide-vue-next';
import { computed } from 'vue';

// Плашка собирается из ролей одного семейства: *-bg, *-border, *-dark, *-text.
export type PxBannerTone = 'info' | 'success' | 'warning' | 'danger';

const {
    tone = 'info',
    title = undefined,
    closable = false,
} = defineProps<{
    tone?: PxBannerTone;
    title?: string;
    closable?: boolean;
}>();

const emit = defineEmits<{ close: [] }>();

defineSlots<{
    default?: () => unknown;
    action?: () => unknown;
}>();

const icon = computed(
    () => ({ info: Info, success: CircleCheck, warning: TriangleAlert, danger: CircleAlert })[tone],
);
</script>

<template>
    <div
        class="px-banner"
        :class="`px-banner--${tone}`"
        :role="tone === 'danger' ? 'alert' : 'status'"
    >
        <component
            :is="icon"
            class="px-banner__icon"
            :size="20"
            :stroke-width="2"
            aria-hidden="true"
        />
        <div class="px-banner__body">
            <p
                v-if="title"
                class="px-banner__title"
            >
                {{ title }}
            </p>
            <p class="px-banner__text"><slot /></p>
            <div
                v-if="$slots.action"
                class="px-banner__action"
            >
                <slot name="action" />
            </div>
        </div>
        <button
            v-if="closable"
            type="button"
            class="px-banner__close"
            aria-label="Закрыть"
            @click="emit('close')"
        >
            <X
                :size="18"
                :stroke-width="2"
                aria-hidden="true"
            />
        </button>
    </div>
</template>

<style scoped>
.px-banner {
    display: flex;
    gap: var(--space-12);
    align-items: flex-start;
    padding: var(--space-16);
    border: var(--line) solid;
    border-radius: var(--radius-16);
}

.px-banner__body {
    display: flex;
    flex: 1;
    flex-direction: column;
    gap: var(--space-4);
    min-width: 0;
}

.px-banner__title {
    margin: 0;
    font: var(--text-body);
    font-weight: 800;
}

.px-banner__text {
    margin: 0;
    font: var(--text-small);
}

.px-banner__action {
    margin-top: var(--space-8);
}

.px-banner__icon {
    flex-shrink: 0;
}

.px-banner__close {
    display: inline-flex;
    flex-shrink: 0;
    align-items: center;
    justify-content: center;
    width: var(--control-sm);
    height: var(--control-sm);
    margin: calc(-1 * var(--space-12));
    color: inherit;
    cursor: pointer;
    background: transparent;
    border: 0;
    border-radius: var(--radius-12);
}

.px-banner--info {
    color: var(--primary-hover);
    background: var(--primary-soft);
    border-color: var(--primary-soft);
}

.px-banner--info .px-banner__title {
    color: var(--ink);
}

.px-banner--success {
    color: var(--success-text);
    background: var(--success-bg);
    border-color: var(--success-border);
}

.px-banner--success .px-banner__title {
    color: var(--success-dark);
}

.px-banner--warning {
    color: var(--warning-text);
    background: var(--warning-bg);
    border-color: var(--warning-border);
}

.px-banner--warning .px-banner__icon {
    color: var(--warning-icon);
}

.px-banner--warning .px-banner__title {
    color: var(--warning-dark);
}

.px-banner--danger {
    color: var(--danger-text);
    background: var(--danger-bg);
    border-color: var(--danger-border);
}

.px-banner--danger .px-banner__title {
    color: var(--danger-dark);
}
</style>
