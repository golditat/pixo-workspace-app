<script setup lang="ts">
import {
    answerQuery,
    ARTIFACT_SANDBOX,
    type ArtifactMeta,
    checkArtifactHtml,
    sandboxDocument,
} from '@pixo/core';
import { Boxes, History, Lock, Maximize2, WandSparkles } from 'lucide-vue-next';
import { computed, onBeforeUnmount, onMounted, ref, useTemplateRef, watch } from 'vue';

import { useArtifactAuthorStore } from '../stores/artifact-author';
import { useArtifactStore } from '../stores/artifacts';
import { PxButton, PxIconButton, PxModal } from '../ui';

// Артефакт в песочнице (M7, P-38): iframe sandbox="allow-scripts" без allow-same-origin, srcdoc
// с CSP и мостом. Хост отвечает только на запросы заявленных в artifact-meta.data сущностей,
// состояние пишет в файл после подтверждения человека.
const {
    path,
    fullscreen = false,
    draft = null,
} = defineProps<{
    path: string;
    // В окне «на весь экран» — без кнопки развернуть.
    fullscreen?: boolean;
    // Черновик (превью до записи, P-39): этот HTML вместо файла; состояние не сохраняется.
    draft?: string | null;
}>();

const store = useArtifactStore();
const html = ref<string | null>(null);
const version = ref(1);
const loading = ref(true);

const author = useArtifactAuthorStore();

async function load(): Promise<void> {
    loading.value = true;
    if (draft !== null) {
        html.value = draft;
    } else {
        html.value = await store.read(path);
        version.value = await store.version(path);
    }
    loading.value = false;
}

onMounted(load);
watch(() => [path, draft], load);
// Новая версия записана (правка словами, «Вернуть») — перечитать файл.
watch(
    () => author.history,
    () => {
        if (draft === null && author.editing === path) void load();
    },
);

const check = computed(() => (html.value === null ? null : checkArtifactHtml(html.value)));
const meta = computed<ArtifactMeta | null>(() => (check.value?.success ? check.value.meta : null));
const srcdoc = computed(() =>
    html.value !== null && meta.value ? sandboxDocument(html.value) : null,
);

const frame = useTemplateRef<HTMLIFrameElement>('frame');
/** Высота по сообщению артефакта; до него — по умолчанию из токенов. */
const height = ref<number | null>(null);
const MIN_HEIGHT = 120;
const MAX_HEIGHT = 2000;

/** Ожидающее подтверждения сохранение состояния. */
const pendingState = ref<{ id: string; state: unknown } | null>(null);
const saveError = ref<string | null>(null);
const saving = ref(false);
const expanded = ref(false);

function reply(message: unknown): void {
    frame.value?.contentWindow?.postMessage(message, '*');
}

function onMessage(event: MessageEvent): void {
    // Только своя рамка: у песочницы origin "null", поэтому сверяем окно-источник.
    if (!frame.value || event.source !== frame.value.contentWindow || !meta.value) return;
    const data = event.data as { type?: unknown; id?: unknown; height?: unknown; state?: unknown };
    if (!data || typeof data !== 'object') return;
    if (data.type === 'ws.query') {
        const answer = answerQuery(data, meta.value, store.data);
        if (answer) reply(answer);
    } else if (data.type === 'ws.resize' && typeof data.height === 'number') {
        height.value = Math.min(Math.max(Math.round(data.height), MIN_HEIGHT), MAX_HEIGHT);
    } else if (data.type === 'ws.saveState') {
        const id = typeof data.id === 'string' ? data.id : String(data.id);
        if (draft !== null) {
            // Черновик ещё не записан — сохранять состояние некуда.
            reply({ type: 'ws.saved', id, saved: false });
            return;
        }
        if (pendingState.value)
            reply({ type: 'ws.saved', id: pendingState.value.id, saved: false });
        saveError.value = null;
        pendingState.value = { id, state: data.state };
    }
}

onMounted(() => window.addEventListener('message', onMessage));
onBeforeUnmount(() => window.removeEventListener('message', onMessage));

const confirmOpen = computed({
    get: () => pendingState.value !== null,
    set: (value) => {
        if (!value) decline();
    },
});

const statePreview = computed(() => {
    try {
        return JSON.stringify(pendingState.value?.state, null, 2) ?? '';
    } catch {
        return '';
    }
});

function decline(): void {
    if (pendingState.value) reply({ type: 'ws.saved', id: pendingState.value.id, saved: false });
    pendingState.value = null;
}

async function confirmSave(): Promise<void> {
    const pending = pendingState.value;
    if (!pending) return;
    saving.value = true;
    try {
        const result = await store.saveState(path, pending.state);
        if ('error' in result) {
            saveError.value = result.error;
            return;
        }
        reply({ type: 'ws.saved', id: pending.id, saved: true });
        pendingState.value = null;
        // Файл изменился: версия и srcdoc — по новому тексту (состояние уже у артефакта).
        html.value = result.html;
        version.value = await store.version(path);
    } finally {
        saving.value = false;
    }
}

const title = computed(() => meta.value?.title ?? path.slice(path.lastIndexOf('/') + 1));
</script>

<template>
    <figure
        class="artifact"
        :aria-label="`Артефакт: ${title}`"
    >
        <div class="artifact__head">
            <span
                class="artifact__icon"
                aria-hidden="true"
            >
                <Boxes
                    :size="18"
                    :stroke-width="2"
                />
            </span>
            <span class="artifact__title">{{ title }}</span>
            <span class="artifact__version">{{ draft !== null ? 'черновик' : `v${version}` }}</span>
            <span class="artifact__note">
                <Lock
                    :size="14"
                    :stroke-width="2"
                    aria-hidden="true"
                />
                без сети · данные только на чтение
            </span>
            <span class="artifact__spacer" />
            <template v-if="!fullscreen && draft === null && meta">
                <PxIconButton
                    label="Изменить словами"
                    @click="author.open(path)"
                >
                    <WandSparkles
                        :size="18"
                        :stroke-width="2"
                        aria-hidden="true"
                    />
                </PxIconButton>
                <PxIconButton
                    label="История версий"
                    @click="author.open(path)"
                >
                    <History
                        :size="18"
                        :stroke-width="2"
                        aria-hidden="true"
                    />
                </PxIconButton>
            </template>
            <PxIconButton
                v-if="!fullscreen && meta"
                label="Открыть на весь экран"
                @click="expanded = true"
            >
                <Maximize2
                    :size="18"
                    :stroke-width="2"
                    aria-hidden="true"
                />
            </PxIconButton>
        </div>
        <p
            v-if="loading"
            class="artifact__message"
        >
            Загружается…
        </p>
        <p
            v-else-if="html === null"
            class="artifact__message artifact__message--error"
        >
            Файл {{ path }} не найден.
        </p>
        <div
            v-else-if="check && !check.success"
            class="artifact__message artifact__message--error"
            role="alert"
        >
            Артефакт не прошёл проверку и не запускается:
            <ul class="artifact__issues">
                <li
                    v-for="(issue, index) in check.issues"
                    :key="index"
                >
                    {{ issue.message }}
                </li>
            </ul>
        </div>
        <iframe
            v-else-if="srcdoc"
            ref="frame"
            class="artifact__frame"
            :class="{ 'artifact__frame--full': fullscreen }"
            :title="title"
            :sandbox="ARTIFACT_SANDBOX"
            referrerpolicy="no-referrer"
            :srcdoc="srcdoc"
            :style="height !== null && !fullscreen ? { height: `${height}px` } : undefined"
        />

        <PxModal
            v-model:open="confirmOpen"
            :title="`Сохранить состояние «${title}»?`"
        >
            <p class="artifact__text">
                Артефакт просит записать своё состояние в файл {{ path }}. Изменение уйдёт
                синхронизацией, как обычная правка.
            </p>
            <pre class="artifact__state">{{ statePreview }}</pre>
            <p
                v-if="saveError"
                class="artifact__message artifact__message--error"
                role="alert"
            >
                {{ saveError }}
            </p>
            <template #footer>
                <PxButton
                    variant="ghost"
                    @click="decline"
                >
                    Не сохранять
                </PxButton>
                <PxButton
                    :loading="saving"
                    @click="confirmSave"
                >
                    Сохранить
                </PxButton>
            </template>
        </PxModal>

        <PxModal
            v-if="!fullscreen"
            v-model:open="expanded"
            :title="title"
            size="lg"
        >
            <ArtifactFrame
                v-if="expanded"
                :path="path"
                :draft="draft"
                fullscreen
            />
        </PxModal>
    </figure>
</template>

<style scoped>
.artifact {
    /* Ширина — от колонки документа, а не от содержимого шапки (иначе редактор раздвигается). */
    contain: inline-size;
    margin: 0;
    overflow: hidden;
    background: var(--surface);
    border: var(--line) solid var(--primary-muted);
    border-radius: var(--radius-20);
}

.artifact__head {
    display: flex;
    flex-wrap: nowrap;
    gap: var(--space-10);
    align-items: center;
    padding: var(--space-10) var(--space-12) var(--space-10) var(--space-16);
    background: var(--primary-tint);
    border-bottom: var(--line) solid var(--primary-soft);
}

.artifact__icon {
    display: flex;
    flex-shrink: 0;
    align-items: center;
    justify-content: center;
    width: var(--avatar-md);
    height: var(--avatar-md);
    color: var(--primary-hover);
    background: var(--primary-soft);
    border-radius: var(--radius-10);
}

.artifact__title {
    flex: 0 1 auto;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    font: var(--text-small);
    font-weight: 800;
    color: var(--ink);
}

.artifact__version {
    flex-shrink: 0;
    white-space: nowrap;
    padding: var(--nudge) var(--space-8);
    font: var(--text-caption);
    font-weight: 800;
    color: var(--text-2);
    background: var(--surface);
    border: var(--line) solid var(--border);
    border-radius: var(--radius-pill);
}

.artifact__note {
    display: flex;
    flex: 0 1 auto;
    gap: var(--space-4);
    align-items: center;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    font: var(--text-caption);
    font-weight: 700;
    color: var(--text-muted);
}

.artifact__spacer {
    flex: 1;
}

.artifact__frame {
    display: block;
    width: 100%;
    height: var(--artifact-height);
    background: var(--surface);
    border: 0;
}

.artifact__frame--full {
    height: var(--artifact-full-height);
}

.artifact__message {
    padding: var(--space-16);
    margin: 0;
    font: var(--text-small);
    color: var(--text-2);
}

.artifact__message--error {
    color: var(--danger-text);
}

.artifact__issues {
    padding-left: var(--space-16);
    margin: var(--space-8) 0 0;
}

.artifact__text {
    margin: 0 0 var(--space-12);
    font: var(--text-body);
    color: var(--text-strong);
}

.artifact__state {
    max-height: var(--compare-max);
    padding: var(--space-12);
    margin: 0;
    overflow: auto;
    font: var(--text-small);
    white-space: pre-wrap;
    background: var(--surface-subtle);
    border-radius: var(--radius-12);
}
</style>
