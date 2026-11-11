<script setup lang="ts">
import { activityTime, checkArtifactHtml } from '@pixo/core';
import { Bot, X } from 'lucide-vue-next';
import { computed, ref, watch } from 'vue';

import { excerpt, mark } from '../agent/diff';
import type { HistoryEntry } from '../files/types';
import { type EditDraft, useArtifactAuthorStore } from '../stores/artifact-author';
import { useArtifactStore } from '../stores/artifacts';
import { PxAvatar, PxBanner, PxButton, PxCard, PxIconButton, PxModal } from '../ui';
import ArtifactFrame from './ArtifactFrame.vue';

// Экран 4, правая панель (P-39): правка артефакта словами и его версии (история файла в git).
const { path, now = Date.now() } = defineProps<{
    path: string;
    now?: number;
}>();

const emit = defineEmits<{ notify: [text: string] }>();

const author = useArtifactAuthorStore();
const artifacts = useArtifactStore();
const html = ref<string | null>(null);

async function load(): Promise<void> {
    html.value = await artifacts.read(path);
}
watch(() => [path, author.history], load, { immediate: true });

const meta = computed(() => {
    const check = html.value ? checkArtifactHtml(html.value) : null;
    return check?.success ? check.meta : null;
});
const version = computed(() => Math.max(author.history.length, 1));

const instruction = ref('');
const draft = ref<EditDraft | null>(null);

async function submit(): Promise<void> {
    if (!instruction.value.trim() || author.running) return;
    const next = await author.edit(path, instruction.value);
    if (next) draft.value = next;
}

const compareOpen = computed({
    get: () => draft.value !== null,
    set: (value) => {
        if (!value) draft.value = null;
    },
});
const diff = computed(() => (draft.value ? excerpt(draft.value.before, draft.value.html) : []));
const saving = ref(false);

async function save(): Promise<void> {
    const current = draft.value;
    if (!current) return;
    saving.value = true;
    try {
        await author.apply(current);
        emit('notify', `Версия v${author.history.length} сохранена: ${current.instruction}`);
        instruction.value = '';
        draft.value = null;
    } finally {
        saving.value = false;
    }
}

async function revert(entry: HistoryEntry): Promise<void> {
    await author.revert(path, entry);
    emit('notify', 'Версия возвращена новым коммитом');
}

const versions = computed(() =>
    author.history.map((entry, index) => ({
        entry,
        number: author.history.length - index,
        current: index === 0,
        when: activityTime(entry.time * 1000, now),
    })),
);
</script>

<template>
    <aside
        class="artifact-panel"
        aria-label="Панель артефакта"
    >
        <PxCard class="artifact-panel__card">
            <div class="artifact-panel__head">
                <h2 class="artifact-panel__title">
                    Изменить артефакт
                    <span class="artifact-panel__sub"
                        >{{ meta?.title ?? path }} · v{{ version }}</span
                    >
                </h2>
                <PxIconButton
                    label="Закрыть панель артефакта"
                    @click="author.close()"
                >
                    <X
                        :size="18"
                        :stroke-width="2"
                        aria-hidden="true"
                    />
                </PxIconButton>
            </div>
            <ul
                v-if="meta?.prompt?.length"
                class="artifact-panel__prompts"
                aria-label="Запросы к артефакту"
            >
                <li
                    v-for="(text, index) in meta.prompt"
                    :key="index"
                    class="artifact-panel__prompt"
                >
                    {{ text }}
                </li>
            </ul>
            <p
                v-if="author.lastSummary"
                class="artifact-panel__summary"
                role="status"
            >
                <Bot
                    :size="16"
                    :stroke-width="2"
                    aria-hidden="true"
                />
                {{ author.lastSummary }}
            </p>
            <label class="artifact-panel__field">
                <span class="artifact-panel__label">Что поменять</span>
                <textarea
                    v-model="instruction"
                    class="artifact-panel__input"
                    rows="3"
                    placeholder="Например: добавь строку с налогом 6 %"
                    @keydown.enter.ctrl.prevent="submit"
                    @keydown.enter.meta.prevent="submit"
                />
            </label>
            <PxBanner
                v-if="author.error"
                tone="danger"
            >
                {{ author.error }}
            </PxBanner>
            <PxButton
                :loading="author.running"
                :disabled="!instruction.trim()"
                @click="submit"
            >
                Применить изменение
            </PxButton>
        </PxCard>

        <PxCard class="artifact-panel__card">
            <h2 class="artifact-panel__title">Версии</h2>
            <ul
                class="artifact-panel__versions"
                aria-label="Версии артефакта"
            >
                <li
                    v-for="item in versions"
                    :key="item.entry.commit"
                    class="artifact-panel__version"
                >
                    <span class="artifact-panel__number">v{{ item.number }}</span>
                    <span class="artifact-panel__version-body">
                        <span class="artifact-panel__version-title">{{ item.entry.summary }}</span>
                        <span class="artifact-panel__muted">
                            <PxAvatar
                                :name="item.entry.author"
                                size="sm"
                            />
                            {{ item.entry.author }} · {{ item.when }}
                        </span>
                    </span>
                    <span
                        v-if="item.current"
                        class="artifact-panel__muted"
                        >текущая</span
                    >
                    <PxButton
                        v-else
                        variant="ghost"
                        size="sm"
                        @click="revert(item.entry)"
                    >
                        Вернуть
                    </PxButton>
                </li>
            </ul>
            <span class="artifact-panel__path">{{ path }}</span>
        </PxCard>

        <PxModal
            v-model:open="compareOpen"
            :title="`Было / стало · ${meta?.title ?? path}`"
            size="lg"
        >
            <p
                v-if="draft?.summary"
                class="artifact-panel__summary"
            >
                <Bot
                    :size="16"
                    :stroke-width="2"
                    aria-hidden="true"
                />
                {{ draft.summary }}
            </p>
            <div
                v-if="draft"
                class="artifact-panel__compare"
            >
                <section aria-label="Было">
                    <h3 class="artifact-panel__label">Было</h3>
                    <ArtifactFrame
                        :path="path"
                        :draft="draft.before"
                    />
                </section>
                <section aria-label="Стало">
                    <h3 class="artifact-panel__label">Стало</h3>
                    <ArtifactFrame
                        :path="path"
                        :draft="draft.html"
                    />
                </section>
            </div>
            <details class="artifact-panel__diff-box">
                <summary>Изменения в HTML</summary>
                <pre class="artifact-panel__diff"><span
                        v-for="(line, index) in diff"
                        :key="index"
                        class="artifact-panel__line"
                        :class="`artifact-panel__line--${line.kind}`"
                    >{{ mark(line.kind) }} {{ line.text }}
</span></pre>
            </details>
            <template #footer>
                <PxButton
                    variant="ghost"
                    @click="draft = null"
                >
                    Отменить
                </PxButton>
                <PxButton
                    :loading="saving"
                    @click="save"
                >
                    Сохранить версию
                </PxButton>
            </template>
        </PxModal>
    </aside>
</template>

<style scoped>
.artifact-panel {
    display: flex;
    flex: 0 0 var(--doc-panel);
    flex-direction: column;
    gap: var(--space-20);
    min-width: 0;
}

.artifact-panel__card {
    display: flex;
    flex-direction: column;
    gap: var(--space-12);
}

.artifact-panel__head {
    display: flex;
    gap: var(--space-8);
    align-items: flex-start;
    justify-content: space-between;
}

.artifact-panel__title {
    display: flex;
    flex-direction: column;
    gap: var(--space-4);
    margin: 0;
    font: var(--text-card-title);
    color: var(--ink);
}

.artifact-panel__sub,
.artifact-panel__muted,
.artifact-panel__path {
    display: inline-flex;
    gap: var(--space-6);
    align-items: center;
    font: var(--text-caption);
    color: var(--text-muted);
    overflow-wrap: anywhere;
}

.artifact-panel__prompts {
    display: flex;
    flex-direction: column;
    gap: var(--space-8);
    padding: 0;
    margin: 0;
    list-style: none;
}

.artifact-panel__prompt {
    align-self: flex-end;
    max-width: 90%;
    padding: var(--space-8) var(--space-12);
    font: var(--text-small);
    color: var(--ink);
    background: var(--primary-soft);
    border-radius: var(--radius-12);
}

.artifact-panel__summary {
    display: flex;
    gap: var(--space-8);
    align-items: flex-start;
    margin: 0;
    font: var(--text-small);
    color: var(--text-strong);
}

.artifact-panel__field {
    display: flex;
    flex-direction: column;
    gap: var(--space-8);
}

.artifact-panel__label {
    margin: 0;
    font: var(--text-small);
    font-weight: 700;
    color: var(--text-strong);
}

.artifact-panel__input {
    padding: var(--space-12);
    font: var(--text-body);
    color: var(--text-strong);
    resize: vertical;
    background: var(--surface);
    border: var(--line) solid var(--border-control);
    border-radius: var(--radius-12);
}

.artifact-panel__input:focus-visible {
    outline: var(--line-bold) solid var(--primary);
    outline-offset: var(--line);
}

.artifact-panel__versions {
    display: flex;
    flex-direction: column;
    gap: var(--space-12);
    padding: 0;
    margin: 0;
    list-style: none;
}

.artifact-panel__version {
    display: flex;
    gap: var(--space-10);
    align-items: center;
}

.artifact-panel__number {
    padding: var(--nudge) var(--space-8);
    font: var(--text-caption);
    font-weight: 800;
    color: var(--text-2);
    border: var(--line) solid var(--border);
    border-radius: var(--radius-pill);
}

.artifact-panel__version-body {
    display: flex;
    flex: 1;
    flex-direction: column;
    gap: var(--space-4);
    min-width: 0;
}

.artifact-panel__version-title {
    font: var(--text-small);
    font-weight: 700;
    color: var(--ink);
    overflow-wrap: anywhere;
}

.artifact-panel__compare {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(var(--agent-field-min), 1fr));
    gap: var(--space-16);
}

.artifact-panel__diff-box summary {
    margin-top: var(--space-12);
    font: var(--text-small);
    font-weight: 700;
    color: var(--text-2);
    cursor: pointer;
}

.artifact-panel__diff {
    max-height: var(--compare-max);
    padding: var(--space-8) 0;
    margin: var(--space-8) 0 0;
    overflow: auto;
    font: var(--text-small);
    white-space: pre-wrap;
    background: var(--surface-subtle);
    border-radius: var(--radius-12);
}

.artifact-panel__line {
    display: block;
    padding: 0 var(--space-12);
    color: var(--text-strong);
}

.artifact-panel__line--gap {
    color: var(--text-2);
}

.artifact-panel__line--del {
    color: var(--danger-text);
    background: var(--danger-bg);
}

.artifact-panel__line--add {
    color: var(--success-text);
    background: var(--success-bg);
}
</style>
