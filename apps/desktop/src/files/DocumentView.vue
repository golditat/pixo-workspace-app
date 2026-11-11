<script setup lang="ts">
import {
    AUTOSAVE_DELAY_MS,
    debounce,
    type LinkOption,
    type MemberOption,
    parseMarkdown,
    type SlashCommand,
} from '@pixo/core';
import { computed, onBeforeUnmount, ref, watch } from 'vue';

import type { ArtifactMount } from '../editor/live-preview';
import MarkdownEditor from '../editor/MarkdownEditor.vue';
import type { EditorMode } from '../editor/types';
import { PxCard, PxSegmented } from '../ui';

const {
    path,
    text,
    links = [],
    members = [],
    resolve = () => true,
    reveal = null,
    mountArtifact = null,
} = defineProps<{
    path: string;
    // Текст файла с диска.
    text: string;
    links?: readonly LinkOption[];
    members?: readonly MemberOption[];
    resolve?: (target: string) => boolean;
    reveal?: { line: number; nonce: number } | null;
    mountArtifact?: ArtifactMount | null;
}>();

const emit = defineEmits<{
    save: [path: string, text: string];
    openLink: [target: string];
    command: [command: SlashCommand, selection: string, replace: (insert: string) => void];
}>();

const mode = ref<EditorMode>('preview');
const current = ref(text);

const DOC_TYPES: Record<string, string> = {
    spec: 'Спецификация',
    adr: 'ADR',
    runbook: 'Инструкция',
    note: 'Заметка',
    postmortem: 'Разбор инцидента',
};

const meta = computed(() => {
    const parsed = parseMarkdown(current.value);
    const data = parsed.success ? parsed.file.data : {};
    return {
        type: typeof data.type === 'string' ? (DOC_TYPES[data.type] ?? data.type) : null,
        owner: typeof data.owner === 'string' ? data.owner : null,
        tags: Array.isArray(data.tags) ? data.tags.map(String) : [],
    };
});

// Автосохранение: на диск через 500 мс после последней правки (M2). Без правок — ничего не пишем.
let pending: { path: string; text: string } | null = null;
const flushLater = debounce(() => flush(), AUTOSAVE_DELAY_MS);

function flush(): void {
    flushLater.cancel();
    if (pending) emit('save', pending.path, pending.text);
    pending = null;
}

function onChange(next: string): void {
    current.value = next;
    pending = { path, text: next };
    flushLater();
}

watch(
    () => path,
    () => {
        // Другой файл: несохранённое — сразу на диск, затем новый текст.
        flush();
        current.value = text;
    },
);

watch(
    () => text,
    (next) => {
        if (!pending) current.value = next;
    },
);

onBeforeUnmount(flush);

defineExpose({ flush });
</script>

<template>
    <PxCard class="document-view">
        <div class="document-view__head">
            <span
                v-if="meta.type"
                class="document-view__type"
                >{{ meta.type.toUpperCase() }}</span
            >
            <PxSegmented
                v-model="mode"
                class="document-view__mode"
                label="Режим документа"
                :options="[
                    { value: 'preview', label: 'Просмотр' },
                    { value: 'markdown', label: 'Markdown' },
                ]"
            />
        </div>
        <div
            v-if="meta.owner || meta.tags.length > 0"
            class="document-view__meta"
        >
            <span v-if="meta.owner">{{ meta.owner }} · владелец</span>
            <span
                v-for="tag in meta.tags"
                :key="tag"
                class="document-view__tag"
                >#{{ tag }}</span
            >
        </div>
        <MarkdownEditor
            :key="path"
            :text="text"
            :mode="mode"
            :links="links"
            :members="members"
            :resolve="resolve"
            :reveal="reveal"
            :mount-artifact="mountArtifact"
            @change="onChange"
            @open-link="(target) => emit('openLink', target)"
            @command="(command, selection, replace) => emit('command', command, selection, replace)"
        />
    </PxCard>
</template>

<style scoped>
.document-view {
    display: flex;
    flex-direction: column;
    gap: var(--space-16);
    max-width: var(--content-max);
}

.document-view__head {
    display: flex;
    gap: var(--space-16);
    align-items: center;
    justify-content: space-between;
}

.document-view__type {
    font: var(--text-overline);
    color: var(--text-muted);
    letter-spacing: var(--tracking-overline);
}

.document-view__mode {
    margin-left: auto;
}

.document-view__meta {
    display: flex;
    flex-wrap: wrap;
    gap: var(--space-12);
    align-items: center;
    font: var(--text-small);
    font-weight: 600;
    color: var(--text-muted);
}

.document-view__tag {
    padding: var(--space-4) var(--space-10);
    font: var(--text-tag);
    color: var(--text-2);
    background: var(--bg-page);
    border-radius: var(--radius-pill);
}
</style>
