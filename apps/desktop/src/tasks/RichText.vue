<script setup lang="ts">
import { textSegments } from '@pixo/core';
import { computed } from 'vue';

// Текст описания или комментария: ссылки `[[…]]` — чипы-кнопки, `@логин` — выделен.
const { text, linkLabel } = defineProps<{
    text: string;
    linkLabel: (target: string) => string;
}>();

const emit = defineEmits<{ openLink: [target: string] }>();
const parts = computed(() => textSegments(text));
</script>

<template>
    <template
        v-for="(part, index) in parts"
        :key="index"
    >
        <button
            v-if="'link' in part"
            type="button"
            class="rich-text__link"
            @click="emit('openLink', part.link)"
        >
            {{ part.alias ?? linkLabel(part.link) }}
        </button>
        <span
            v-else-if="'mention' in part"
            class="rich-text__mention"
        >
            @{{ part.mention }}
        </span>
        <code
            v-else-if="'code' in part"
            class="rich-text__code"
            >{{ part.code }}</code
        >
        <template v-else>{{ part.text }}</template>
    </template>
</template>

<style scoped>
.rich-text__link {
    display: inline-flex;
    padding: var(--nudge) var(--space-8);
    font: inherit;
    font-weight: 700;
    color: var(--primary);
    white-space: normal;
    cursor: pointer;
    background: var(--primary-tint);
    border: 0;
    border-radius: var(--radius-8);
}

.rich-text__link:hover {
    color: var(--primary-hover);
}

.rich-text__code {
    padding: var(--nudge) var(--space-6);
    font: inherit;
    background: var(--surface-subtle);
    border-radius: var(--radius-8);
}

.rich-text__mention {
    font-weight: 700;
    color: var(--primary);
    white-space: normal;
}
</style>
