<script setup lang="ts">
import { computed, nextTick, ref, useTemplateRef, watch } from 'vue';

import { PxButton, PxChip, PxInput, PxModal, PxSegmented } from '../ui';
import type { FileDialog } from './types';

const { dialog, templates = [] } = defineProps<{
    dialog: FileDialog | null;
    // Шаблоны из templates/*.md для нового документа.
    templates?: string[];
}>();

const emit = defineEmits<{
    close: [];
    submit: [value: { title: string; template: string | null; folder: boolean }];
}>();

const title = ref('');
const template = ref<string | null>(null);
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
    emit('submit', {
        title: title.value.trim(),
        template: creating && what.value === 'doc' ? template.value : null,
        folder: creating && what.value === 'folder',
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
                v-if="dialog.kind !== 'rename' && what === 'doc' && templates.length > 0"
                class="file-dialog__templates"
                role="group"
                aria-label="Шаблон"
            >
                <span class="file-dialog__label">Шаблон</span>
                <div class="file-dialog__chips">
                    <PxChip
                        selectable
                        :selected="template === null"
                        @update:selected="template = null"
                    >
                        Пустой
                    </PxChip>
                    <PxChip
                        v-for="path in templates"
                        :key="path"
                        selectable
                        :selected="template === path"
                        @update:selected="template = path"
                    >
                        {{ templateName(path) }}
                    </PxChip>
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
</style>
