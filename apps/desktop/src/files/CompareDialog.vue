<script setup lang="ts">
import { lineDiff } from '@pixo/core';
import { computed } from 'vue';

import { PxButton, PxModal } from '../ui';

const { comparison } = defineProps<{
    // Версия из истории и текущий текст; `null` — диалог закрыт.
    comparison: { title: string; before: string; after: string } | null;
}>();

const emit = defineEmits<{ close: []; revert: [] }>();

const open = computed({
    get: () => comparison !== null,
    set: (value) => {
        if (!value) emit('close');
    },
});

const lines = computed(() => (comparison ? lineDiff(comparison.before, comparison.after) : []));
const changed = computed(() => lines.value.some((line) => line.kind !== 'same'));
</script>

<template>
    <PxModal
        v-model:open="open"
        :title="comparison?.title ?? ''"
        size="lg"
    >
        <p class="compare__legend">
            <span class="compare__mark compare__mark--del">− было в версии</span>
            <span class="compare__mark compare__mark--add">+ стало сейчас</span>
        </p>
        <p
            v-if="!changed"
            class="compare__same"
        >
            Версия совпадает с текущим текстом.
        </p>
        <pre
            v-else
            class="compare__diff"
        ><span
                v-for="(line, index) in lines"
                :key="index"
                class="compare__line"
                :class="`compare__line--${line.kind}`"
            >{{ line.kind === 'del' ? '−' : line.kind === 'add' ? '+' : ' ' }} {{ line.text }}
</span></pre>
        <template #footer>
            <PxButton
                variant="ghost"
                @click="emit('close')"
            >
                Закрыть
            </PxButton>
            <PxButton
                :disabled="!changed"
                @click="emit('revert')"
            >
                Вернуть эту версию
            </PxButton>
        </template>
    </PxModal>
</template>

<style scoped>
.compare__legend {
    display: flex;
    gap: var(--space-16);
    margin: 0 0 var(--space-12);
    font: var(--text-caption);
}

.compare__mark--del {
    color: var(--danger-text);
}

.compare__mark--add {
    color: var(--success-text);
}

.compare__same {
    margin: 0;
    font: var(--text-small);
    color: var(--text-2);
}

.compare__diff {
    max-height: var(--compare-max);
    padding: var(--space-12);
    margin: 0;
    overflow: auto;
    font: var(--text-small);
    white-space: pre-wrap;
    background: var(--surface-subtle);
    border-radius: var(--radius-12);
}

.compare__line {
    display: block;
    color: var(--text-strong);
}

.compare__line--del {
    color: var(--danger-text);
    background: var(--danger-bg);
}

.compare__line--add {
    color: var(--success-text);
    background: var(--success-bg);
}
</style>
