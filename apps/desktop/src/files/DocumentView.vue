<script setup lang="ts">
import { parseMarkdown } from '@pixo/core';
import { ref, watch } from 'vue';

import { PxCard } from '../ui';
import type { WorkspacePort } from './workspace-port';

const { path, label, port } = defineProps<{
    path: string;
    label: string;
    port: WorkspacePort;
}>();

// Простой просмотр текста; редактор с режимами «Просмотр / Markdown» — P-11.
const body = ref('');

watch(
    () => path,
    async (next) => {
        const text = (await port.read(next)) ?? '';
        const parsed = parseMarkdown(text);
        body.value = parsed.success ? parsed.file.body : text;
    },
    { immediate: true },
);
</script>

<template>
    <PxCard class="document-view">
        <h1 class="document-view__title">{{ label }}</h1>
        <pre class="document-view__body">{{ body }}</pre>
    </PxCard>
</template>

<style scoped>
.document-view {
    max-width: var(--content-max);
}

.document-view__title {
    margin: 0 0 var(--space-16);
    font: var(--text-detail-title);
    color: var(--ink);
    letter-spacing: var(--tracking-detail-title);
}

.document-view__body {
    margin: 0;
    font: var(--text-body);
    color: var(--text-strong);
    overflow-wrap: anywhere;
    white-space: pre-wrap;
}
</style>
