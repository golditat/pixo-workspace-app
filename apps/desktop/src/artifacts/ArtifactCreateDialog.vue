<script setup lang="ts">
import { Bot } from 'lucide-vue-next';
import { computed, ref, watch } from 'vue';

import type { CreateDraft } from '../stores/artifact-author';
import { PxBanner, PxButton, PxModal } from '../ui';
import ArtifactFrame from './ArtifactFrame.vue';

// Новый артефакт словами (P-39, команда «/артефакт»): запрос → локальный агент → превью в
// песочнице → «Вставить» записывает файл рядом с документом и строку ![[…]] под курсором.
const {
    documentPath,
    running = false,
    error = null,
    draft = null,
} = defineProps<{
    documentPath: string;
    running?: boolean;
    error?: string | null;
    draft?: CreateDraft | null;
}>();

const open = defineModel<boolean>('open', { required: true });

const emit = defineEmits<{
    create: [request: string];
    insert: [];
}>();

const request = ref('');
watch(open, (value) => {
    if (value) request.value = '';
});

const attemptsNote = computed(() =>
    draft && draft.attempts > 1
        ? `Агент исправил ответ после проверки (попыток: ${draft.attempts}).`
        : null,
);
</script>

<template>
    <PxModal
        v-model:open="open"
        title="Новый артефакт"
        size="lg"
    >
        <form
            class="artifact-create"
            @submit.prevent="emit('create', request)"
        >
            <label class="artifact-create__field">
                <span class="artifact-create__label">Что сделать</span>
                <textarea
                    v-model="request"
                    class="artifact-create__input"
                    rows="3"
                    placeholder="Например: калькулятор выплаты с комиссией 13 и 15 %"
                    @keydown.enter.ctrl.prevent="emit('create', request)"
                    @keydown.enter.meta.prevent="emit('create', request)"
                />
            </label>
            <p class="artifact-create__hint">
                Ваш локальный агент сделает артефакт по запросу и этому документу ({{
                    documentPath
                }}). Артефакт работает в песочнице без сети; данные пространства — только на чтение.
            </p>
            <PxBanner
                v-if="error"
                tone="danger"
            >
                {{ error }}
            </PxBanner>
            <template v-if="draft">
                <p
                    class="artifact-create__summary"
                    role="status"
                >
                    <Bot
                        :size="16"
                        :stroke-width="2"
                        aria-hidden="true"
                    />
                    {{ draft.summary || 'Готово.' }}
                    <template v-if="attemptsNote"> {{ attemptsNote }}</template>
                </p>
                <ArtifactFrame
                    :path="draft.path"
                    :draft="draft.html"
                />
                <p class="artifact-create__hint">Файл: {{ draft.path }}</p>
            </template>
        </form>
        <template #footer>
            <PxButton
                variant="ghost"
                @click="open = false"
            >
                Отменить
            </PxButton>
            <PxButton
                :variant="draft ? 'secondary' : 'primary'"
                :loading="running"
                :disabled="!request.trim()"
                @click="emit('create', request)"
            >
                {{ draft ? 'Сделать заново' : 'Создать' }}
            </PxButton>
            <PxButton
                v-if="draft"
                :disabled="running"
                @click="emit('insert')"
            >
                Вставить
            </PxButton>
        </template>
    </PxModal>
</template>

<style scoped>
.artifact-create {
    display: flex;
    flex-direction: column;
    gap: var(--space-12);
}

.artifact-create__field {
    display: flex;
    flex-direction: column;
    gap: var(--space-8);
}

.artifact-create__label {
    font: var(--text-small);
    font-weight: 700;
    color: var(--text-strong);
}

.artifact-create__input {
    padding: var(--space-12);
    font: var(--text-body);
    color: var(--text-strong);
    resize: vertical;
    background: var(--surface);
    border: var(--line) solid var(--border-control);
    border-radius: var(--radius-12);
}

.artifact-create__input:focus-visible {
    outline: var(--line-bold) solid var(--primary);
    outline-offset: var(--line);
}

.artifact-create__hint {
    margin: 0;
    font: var(--text-small);
    color: var(--text-muted);
}

.artifact-create__summary {
    display: flex;
    gap: var(--space-8);
    align-items: flex-start;
    margin: 0;
    font: var(--text-small);
    color: var(--text-strong);
}
</style>
