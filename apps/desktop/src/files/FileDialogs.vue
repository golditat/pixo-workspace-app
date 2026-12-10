<script setup lang="ts">
import { DOC_TEMPLATES, type DocTemplate } from '@pixo/core';
import { computed, nextTick, ref, useTemplateRef, watch } from 'vue';

import { PxButton, PxChip, PxInput, PxModal, PxSegmented } from '../ui';
import { IMPORT_ACCEPT } from './import-files';
import type { FileDialog } from './types';

const { dialog, templates = [] } = defineProps<{
    dialog: FileDialog | null;
    // Шаблоны из templates/*.md для нового документа.
    templates?: string[];
}>();

export interface CreateValue {
    title: string;
    template: string | null;
    folder: boolean;
    /** Форма-шаблон (E-03): id и значения полей. */
    form: { id: string; values: Record<string, string> } | null;
    /** Загруженный файл (E-06): имя и байты — конвертация в App. */
    file: { name: string; bytes: Uint8Array } | null;
}

const emit = defineEmits<{
    close: [];
    submit: [value: CreateValue];
}>();

const title = ref('');
const template = ref<string | null>(null);
/** Выбранный встроенный шаблон с формой; репозиторные templates/*.md — строка выше. */
const form = ref<DocTemplate | null>(null);
const values = ref<Record<string, string>>({});
/** Выбранный файл для импорта (E-06). */
const file = ref<{ name: string; bytes: Uint8Array } | null>(null);
// В диалоге создания: документ или папка (кнопка «+» одна, как на макете).
const what = ref<'doc' | 'folder'>('doc');
const input = useTemplateRef<InstanceType<typeof PxInput>>('input');

const open = computed({
    get: () => dialog !== null,
    set: (value) => {
        if (!value) emit('close');
    },
});

watch(
    () => dialog,
    async (next) => {
        title.value = next?.kind === 'rename' ? next.node.label : '';
        template.value = null;
        form.value = null;
        values.value = {};
        file.value = null;
        what.value = next?.kind === 'folder' ? 'folder' : 'doc';
        await nextTick();
        input.value?.focus();
    },
);

const heading = computed(() => {
    switch (dialog?.kind) {
        case 'create':
        case 'folder':
            return 'Создать';
        case 'rename':
            return dialog.node.kind === 'folder' ? 'Переименовать папку' : 'Переименовать документ';
        case 'delete':
            return dialog.node.kind === 'folder' ? 'Удалить папку?' : 'Удалить документ?';
        default:
            return '';
    }
});

const canSubmit = computed(() => dialog?.kind === 'delete' || title.value.trim() !== '');

async function pickFile(event: Event): Promise<void> {
    const chosen = (event.target as HTMLInputElement).files?.[0];
    if (!chosen) return;
    const bytes = new Uint8Array(await chosen.arrayBuffer());
    file.value = { name: chosen.name, bytes };
    if (!title.value.trim())
        title.value = chosen.name.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ');
}

function clearChoices(): void {
    template.value = null;
    form.value = null;
    file.value = null;
}

const formFields = computed(() => form.value?.fields ?? []);

function templateName(path: string): string {
    return path.slice(path.lastIndexOf('/') + 1, -3);
}

function plural(n: number, one: string, few: string, many: string): string {
    const m10 = n % 10;
    const m100 = n % 100;
    if (m10 === 1 && m100 !== 11) return one;
    if (m10 >= 2 && m10 <= 4 && (m100 < 12 || m100 > 14)) return few;
    return many;
}

function submit(): void {
    if (!canSubmit.value) return;
    const creating = dialog?.kind === 'create' || dialog?.kind === 'folder';
    const doc = creating && what.value === 'doc';
    emit('submit', {
        title: title.value.trim(),
        template: doc && !file.value ? template.value : null,
        folder: creating && what.value === 'folder',
        form:
            doc && !file.value && form.value
                ? { id: form.value.id, values: { ...values.value } }
                : null,
        file: doc ? file.value : null,
    });
}
</script>

<template>
    <PxModal
        v-model:open="open"
        :title="heading"
    >
        <form
            v-if="dialog && dialog.kind !== 'delete'"
            class="file-dialog"
            @submit.prevent="submit"
        >
            <PxSegmented
                v-if="dialog.kind === 'create' || dialog.kind === 'folder'"
                v-model="what"
                label="Что создать"
                :options="[
                    { value: 'doc', label: 'Документ' },
                    { value: 'folder', label: 'Папка' },
                ]"
            />
            <p
                v-if="dialog.kind === 'create' || dialog.kind === 'folder'"
                class="file-dialog__where"
            >
                В папке «{{ dialog.folderLabel }}»
            </p>
            <div
                v-if="dialog.kind === 'create'"
                class="file-dialog__upload"
            >
                <label class="file-dialog__upload-button">
                    <input
                        type="file"
                        :accept="IMPORT_ACCEPT"
                        class="file-dialog__upload-input"
                        @change="pickFile"
                    />
                    Загрузить Word или Excel
                </label>
                <span
                    v-if="file"
                    class="file-dialog__where"
                    >{{ file.name }}</span
                >
            </div>
            <PxInput
                ref="input"
                v-model="title"
                :label="
                    what === 'folder' && dialog.kind !== 'rename' ? 'Название папки' : 'Название'
                "
                :hint="
                    dialog.kind === 'rename'
                        ? 'Имя файла на диске поменяется вместе с названием'
                        : undefined
                "
            />
            <div
                v-if="dialog.kind !== 'rename' && what === 'doc' && !file"
                class="file-dialog__templates"
                role="group"
                aria-label="Шаблон"
            >
                <span class="file-dialog__label">Шаблон</span>
                <div class="file-dialog__chips">
                    <PxChip
                        selectable
                        :selected="template === null && form === null"
                        @update:selected="clearChoices()"
                    >
                        Пустой
                    </PxChip>
                    <PxChip
                        v-for="item in DOC_TEMPLATES"
                        :key="item.id"
                        selectable
                        :selected="form?.id === item.id"
                        @update:selected="
                            template = null;
                            form = item;
                        "
                    >
                        {{ item.label }}
                    </PxChip>
                    <PxChip
                        v-for="path in templates"
                        :key="path"
                        selectable
                        :selected="template === path"
                        @update:selected="
                            template = path;
                            form = null;
                        "
                    >
                        {{ templateName(path) }}
                    </PxChip>
                </div>
                <p
                    v-if="form"
                    class="file-dialog__where"
                >
                    {{ form.detail }}
                </p>
                <div
                    v-if="form"
                    class="file-dialog__fields"
                >
                    <template
                        v-for="field in formFields"
                        :key="field.key"
                    >
                        <textarea
                            v-if="field.kind === 'text' || field.kind === 'list'"
                            v-model="values[field.key]"
                            class="file-dialog__area"
                            :rows="field.kind === 'list' ? 3 : 4"
                            :placeholder="field.placeholder"
                            :aria-label="field.label"
                        />
                        <PxInput
                            v-else
                            v-model="values[field.key]"
                            :label="field.label"
                            :placeholder="field.placeholder"
                        />
                    </template>
                </div>
            </div>
        </form>
        <div
            v-else-if="dialog?.kind === 'delete'"
            class="file-dialog"
        >
            <p class="file-dialog__text">
                «{{ dialog.node.label }}»
                <template v-if="dialog.files > 1">
                    и всё внутри — {{ dialog.files }}
                    {{ plural(dialog.files, 'файл', 'файла', 'файлов') }}
                </template>
                будет удалено. Вернуть можно из истории.
            </p>
            <p
                v-if="dialog.links > 0"
                class="file-dialog__warning"
            >
                {{ dialog.links }}
                {{
                    plural(
                        dialog.links,
                        'ссылка станет битой',
                        'ссылки станут битыми',
                        'ссылок станут битыми',
                    )
                }}
                — в {{ dialog.sources.length }}
                {{ plural(dialog.sources.length, 'файле', 'файлах', 'файлах') }}.
            </p>
            <p
                v-else
                class="file-dialog__text"
            >
                Ссылок на это нет.
            </p>
        </div>
        <template #footer>
            <PxButton
                variant="ghost"
                @click="emit('close')"
            >
                Отмена
            </PxButton>
            <PxButton
                :variant="dialog?.kind === 'delete' ? 'danger' : 'primary'"
                :disabled="!canSubmit"
                @click="submit"
            >
                {{
                    dialog?.kind === 'delete'
                        ? 'Удалить'
                        : dialog?.kind === 'rename'
                          ? 'Переименовать'
                          : 'Создать'
                }}
            </PxButton>
        </template>
    </PxModal>
</template>

<style scoped>
.file-dialog {
    display: flex;
    flex-direction: column;
    gap: var(--space-16);
}

.file-dialog__where,
.file-dialog__text {
    margin: 0;
    font: var(--text-small);
    color: var(--text-2);
}

.file-dialog__warning {
    padding: var(--space-12) var(--space-16);
    margin: 0;
    font: var(--text-small);
    font-weight: 700;
    color: var(--warning-text);
    background: var(--warning-bg);
    border: var(--line) solid var(--warning-border);
    border-radius: var(--radius-12);
}

.file-dialog__templates {
    display: flex;
    flex-direction: column;
    gap: var(--space-8);
}

.file-dialog__label {
    font: var(--text-small);
    font-weight: 700;
    color: var(--ink);
}

.file-dialog__chips {
    display: flex;
    flex-wrap: wrap;
    gap: var(--space-8);
}

.file-dialog__upload {
    display: flex;
    align-items: center;
    gap: var(--space-8);
}

.file-dialog__upload-button {
    border: var(--line) solid var(--border);
    border-radius: var(--radius-pill);
    background: var(--surface);
    color: var(--ink);
    font: var(--text-small);
    padding: var(--space-4) var(--space-12);
    cursor: pointer;
}

.file-dialog__upload-input {
    display: none;
}

.file-dialog__fields {
    display: flex;
    flex-direction: column;
    gap: var(--space-8);
}

.file-dialog__area {
    width: 100%;
    padding: var(--space-8) var(--space-12);
    font: var(--text-body);
    color: var(--ink);
    background: var(--surface);
    border: var(--line) solid var(--border);
    border-radius: var(--radius-12);
    resize: vertical;
}
</style>
