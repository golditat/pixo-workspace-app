<script setup lang="ts" generic="TValue extends string">
import { useTemplateRef } from 'vue';

// Один вариант из 2–4: режим документа («Просмотр / Markdown»), вид списка.
// Для фильтров с множественным выбором — PxChip.
export interface PxSegmentedOption<T extends string = string> {
    value: T;
    label: string;
}

const { options, label } = defineProps<{
    options: PxSegmentedOption<TValue>[];
    // Подпись группы для вспомогательных технологий.
    label: string;
}>();

const model = defineModel<TValue>({ required: true });

const root = useTemplateRef<HTMLElement>('root');

function select(value: TValue): void {
    model.value = value;
}

// Стрелки двигают выбор, как у радиогруппы.
function onKeydown(event: KeyboardEvent, index: number): void {
    const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[event.key];
    if (step === undefined) {
        return;
    }
    event.preventDefault();
    const next = (index + step + options.length) % options.length;
    const option = options[next];
    if (!option) {
        return;
    }
    select(option.value);
    root.value?.querySelectorAll<HTMLButtonElement>('button')[next]?.focus();
}
</script>

<template>
    <div
        ref="root"
        class="px-segmented"
        role="radiogroup"
        :aria-label="label"
    >
        <button
            v-for="(option, index) in options"
            :key="option.value"
            type="button"
            role="radio"
            class="px-segmented__item"
            :class="{ 'px-segmented__item--active': option.value === model }"
            :aria-checked="option.value === model"
            :tabindex="option.value === model ? 0 : -1"
            @click="select(option.value)"
            @keydown="onKeydown($event, index)"
        >
            {{ option.label }}
        </button>
    </div>
</template>

<style scoped>
.px-segmented {
    display: inline-flex;
    gap: var(--space-4);
    padding: var(--space-4);
    background: var(--bg-page);
    border-radius: var(--radius-14);
}

/* Внутри контрола 44px не набирается без раздувания — высоту даёт сам контрол. */
.px-segmented__item {
    height: calc(var(--control-md) - 2 * var(--space-4));
    padding: 0 var(--space-16);
    font: var(--text-button);
    color: var(--text-2);
    cursor: pointer;
    background: transparent;
    border: 0;
    border-radius: var(--radius-12);
    transition:
        background-color var(--motion-fast),
        color var(--motion-fast);
}

.px-segmented__item:hover {
    color: var(--ink);
}

.px-segmented__item--active {
    color: var(--ink);
    background: var(--surface);
    box-shadow: var(--shadow-segment);
}
</style>
