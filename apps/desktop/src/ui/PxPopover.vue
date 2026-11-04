<script setup lang="ts">
import { ChevronDown } from 'lucide-vue-next';
import { onBeforeUnmount, onMounted, ref, useId, useTemplateRef } from 'vue';

// Кнопка с выпадающей панелью: меню колонок, группировки, видов. Закрывается по Esc и клику мимо.
const { label, align = 'start' } = defineProps<{
    label: string;
    align?: 'start' | 'end';
}>();

defineSlots<{
    default?: (props: { close: () => void }) => unknown;
    icon?: () => unknown;
}>();

const id = useId();
const open = ref(false);
const root = useTemplateRef<HTMLElement>('root');
const toggle = useTemplateRef<HTMLButtonElement>('toggle');

function close(): void {
    open.value = false;
}

function onPointer(event: PointerEvent): void {
    if (open.value && root.value && !root.value.contains(event.target as Node)) close();
}

function onKey(event: KeyboardEvent): void {
    if (open.value && event.key === 'Escape') {
        close();
        toggle.value?.focus();
    }
}

onMounted(() => {
    document.addEventListener('pointerdown', onPointer);
    document.addEventListener('keydown', onKey);
});
onBeforeUnmount(() => {
    document.removeEventListener('pointerdown', onPointer);
    document.removeEventListener('keydown', onKey);
});

defineExpose({ close });
</script>

<template>
    <div
        ref="root"
        class="px-popover"
    >
        <button
            ref="toggle"
            type="button"
            class="px-popover__toggle"
            :aria-expanded="open"
            :aria-controls="id"
            @click="open = !open"
        >
            <slot name="icon" />
            {{ label }}
            <ChevronDown
                :size="16"
                :stroke-width="2"
                aria-hidden="true"
            />
        </button>
        <div
            v-show="open"
            :id="id"
            class="px-popover__panel"
            :class="`px-popover__panel--${align}`"
            role="group"
            :aria-label="label"
        >
            <slot :close="close" />
        </div>
    </div>
</template>

<style scoped>
.px-popover {
    position: relative;
}

.px-popover__toggle {
    display: inline-flex;
    gap: var(--space-6);
    align-items: center;
    height: var(--control-sm);
    padding: 0 var(--space-14);
    font: var(--text-small);
    font-weight: 700;
    color: var(--text-strong);
    white-space: nowrap;
    cursor: pointer;
    background: var(--surface);
    border: var(--line) solid var(--border);
    border-radius: var(--radius-12);
}

.px-popover__toggle:hover,
.px-popover__toggle[aria-expanded='true'] {
    border-color: var(--primary-muted);
}

.px-popover__toggle:focus-visible {
    outline: var(--line-bold) solid var(--primary);
    outline-offset: var(--line-bold);
}

.px-popover__panel {
    position: absolute;
    top: calc(100% + var(--space-6));
    z-index: 20;
    display: flex;
    flex-direction: column;
    gap: var(--space-4);
    min-width: var(--popover-min);
    max-height: var(--notifications-h);
    padding: var(--space-8);
    overflow-y: auto;
    background: var(--surface);
    border: var(--line) solid var(--border);
    border-radius: var(--radius-16);
    box-shadow: var(--shadow-float);
}

.px-popover__panel--start {
    left: 0;
}

.px-popover__panel--end {
    right: 0;
}
</style>
