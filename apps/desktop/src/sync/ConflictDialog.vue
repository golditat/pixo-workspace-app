<script setup lang="ts">
import type { BodyChoice, FileChoices, FileConflict, Side } from '@pixo/core';
import { computed, reactive, watch } from 'vue';

import { PxButton, PxModal } from '../ui';

const { conflicts } = defineProps<{
    // Что решить: поля «ваше / ихнее», фрагменты текста, файл целиком.
    conflicts: FileConflict[];
}>();

const open = defineModel<boolean>('open', { default: false });

const emit = defineEmits<{ resolve: [choices: Record<string, FileChoices>] }>();

// Выбор по ключу `путь|f|поле`, `путь|b|номер`, `путь|w`.
const picked = reactive<Record<string, string>>({});

watch(
    () => conflicts,
    () => {
        for (const key of Object.keys(picked)) delete picked[key];
    },
);

const FIELD_LABELS: Record<string, string> = {
    title: 'Название',
    type: 'Тип',
    status: 'Статус',
    assignee: 'Исполнитель',
    epic: 'Эпик',
    parent: 'Родительская задача',
    sprint: 'Спринт',
    estimate: 'Оценка',
    due: 'Срок',
    tags: 'Теги',
    pin: 'Закрепление',
};

function fieldLabel(path: string): string {
    return FIELD_LABELS[path] ?? path;
}

function show(value: unknown): string {
    if (value === undefined || value === null) return '— нет —';
    if (Array.isArray(value)) return value.map((item) => show(item)).join(', ');
    if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') {
        return String(value);
    }
    return JSON.stringify(value);
}

function showFile(text: string | null): string {
    return text === null ? 'Файл удалён' : text;
}

const keys = computed(() =>
    conflicts.flatMap((file) => [
        ...file.fields.map((f) => `${file.path}|f|${f.path}`),
        ...file.body.map((b) => `${file.path}|b|${b.index}`),
        ...(file.whole ? [`${file.path}|w`] : []),
    ]),
);

const left = computed(() => keys.value.filter((key) => picked[key] === undefined).length);

function apply(): void {
    const choices: Record<string, FileChoices> = {};
    for (const file of conflicts) {
        const choice: FileChoices = {};
        for (const field of file.fields) {
            const value = picked[`${file.path}|f|${field.path}`];
            if (value) (choice.fields ??= {})[field.path] = value as Side;
        }
        for (const part of file.body) {
            const value = picked[`${file.path}|b|${part.index}`];
            if (value) (choice.body ??= {})[part.index] = value as BodyChoice;
        }
        const whole = picked[`${file.path}|w`];
        if (whole) choice.whole = whole as Side;
        choices[file.path] = choice;
    }
    emit('resolve', choices);
    open.value = false;
}
</script>

<template>
    <PxModal
        v-model:open="open"
        title="Конфликт синхронизации"
        size="lg"
    >
        <p class="conflict-dialog__lead">
            Вы и кто-то из команды поменяли одно и то же. Выберите, что оставить. Пока конфликт не
            решён, изменения не отправляются, но и не теряются.
        </p>
        <section
            v-for="file in conflicts"
            :key="file.path"
            class="conflict-dialog__file"
        >
            <h3 class="conflict-dialog__path">{{ file.path }}</h3>

            <fieldset
                v-for="field in file.fields"
                :key="field.path"
                class="conflict-dialog__group"
            >
                <legend class="conflict-dialog__legend">{{ fieldLabel(field.path) }}</legend>
                <label
                    v-for="side in ['ours', 'theirs'] as const"
                    :key="side"
                    class="conflict-dialog__option"
                >
                    <input
                        v-model="picked[`${file.path}|f|${field.path}`]"
                        type="radio"
                        :name="`${file.path}|f|${field.path}`"
                        :value="side"
                    />
                    <span class="conflict-dialog__side">{{ side === 'ours' ? 'Ваше' : 'Их' }}</span>
                    <span class="conflict-dialog__value">{{ show(field[side]) }}</span>
                </label>
            </fieldset>

            <fieldset
                v-for="part in file.body"
                :key="part.index"
                class="conflict-dialog__group"
            >
                <legend class="conflict-dialog__legend">
                    Фрагмент текста {{ part.index + 1 }}
                </legend>
                <label
                    v-for="side in ['ours', 'theirs', 'both'] as const"
                    :key="side"
                    class="conflict-dialog__option"
                >
                    <input
                        v-model="picked[`${file.path}|b|${part.index}`]"
                        type="radio"
                        :name="`${file.path}|b|${part.index}`"
                        :value="side"
                    />
                    <span class="conflict-dialog__side">
                        {{ { ours: 'Ваше', theirs: 'Их', both: 'Оба, сначала ваше' }[side] }}
                    </span>
                    <span
                        v-if="side !== 'both'"
                        class="conflict-dialog__text"
                        >{{ part[side] }}</span
                    >
                </label>
            </fieldset>

            <fieldset
                v-if="file.whole"
                class="conflict-dialog__group"
            >
                <legend class="conflict-dialog__legend">Файл целиком</legend>
                <label
                    v-for="side in ['ours', 'theirs'] as const"
                    :key="side"
                    class="conflict-dialog__option"
                >
                    <input
                        v-model="picked[`${file.path}|w`]"
                        type="radio"
                        :name="`${file.path}|w`"
                        :value="side"
                    />
                    <span class="conflict-dialog__side">{{ side === 'ours' ? 'Ваш' : 'Их' }}</span>
                    <span class="conflict-dialog__text">{{ showFile(file.whole[side]) }}</span>
                </label>
            </fieldset>
        </section>

        <template #footer>
            <PxButton
                variant="ghost"
                @click="open = false"
            >
                Отложить
            </PxButton>
            <PxButton
                :disabled="left > 0"
                @click="apply"
            >
                {{ left > 0 ? `Осталось решить: ${left}` : 'Применить и синхронизировать' }}
            </PxButton>
        </template>
    </PxModal>
</template>

<style scoped>
.conflict-dialog__lead {
    margin: 0 0 var(--space-16);
    font: var(--text-small);
    color: var(--text-2);
}

.conflict-dialog__file {
    display: flex;
    flex-direction: column;
    gap: var(--space-12);
    padding: var(--space-16) 0;
    border-top: var(--line) solid var(--divider);
}

.conflict-dialog__path {
    margin: 0;
    font: var(--text-tag);
    color: var(--text-muted);
}

.conflict-dialog__group {
    display: flex;
    flex-direction: column;
    gap: var(--space-8);
    min-width: 0;
    padding: 0;
    margin: 0;
    border: 0;
}

.conflict-dialog__legend {
    padding: 0;
    margin-bottom: var(--space-8);
    font: var(--text-body);
    font-weight: 700;
    color: var(--ink);
}

.conflict-dialog__option {
    display: flex;
    gap: var(--space-12);
    align-items: flex-start;
    padding: var(--space-12) var(--space-16);
    cursor: pointer;
    background: var(--surface-subtle);
    border: var(--line) solid var(--border);
    border-radius: var(--radius-12);
}

.conflict-dialog__option:has(input:checked) {
    background: var(--primary-tint);
    border-color: var(--primary-muted);
}

.conflict-dialog__option input {
    margin: 0;
    accent-color: var(--primary);
}

.conflict-dialog__side {
    flex: 0 0 auto;
    font: var(--text-small);
    font-weight: 700;
    color: var(--ink);
}

.conflict-dialog__value {
    font: var(--text-small);
    color: var(--text-strong);
}

.conflict-dialog__text {
    flex: 1;
    min-width: 0;
    font: var(--text-small);
    color: var(--text-strong);
    overflow-wrap: anywhere;
    white-space: pre-wrap;
}
</style>
