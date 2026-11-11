<script setup lang="ts">
import {
    IMPORT_FIELD_LABELS,
    IMPORT_FIELDS,
    type ImportField,
    type ImportMapping,
    type ImportPlan,
    type MemberOption,
    plural,
    type StatusInfo,
    statusInfo,
    TASK_TYPE_LABELS,
} from '@pixo/core';
import { FileUp } from 'lucide-vue-next';
import { computed, useId } from 'vue';

import { PxBadge, PxBanner, PxButton, PxModal } from '../ui';

// Мастер импорта из Jira (M8): файл → сопоставление → предпросмотр 20 задач → MR.
const {
    step,
    headers,
    plan,
    statuses,
    types,
    members,
    sprints,
    busy = false,
    error = null,
    result = null,
    fileName = '',
    previewSize = 20,
} = defineProps<{
    step: 'file' | 'mapping' | 'preview' | 'done';
    headers: string[];
    plan: ImportPlan | null;
    statuses: StatusInfo[];
    types: string[];
    members: MemberOption[];
    sprints: string[];
    busy?: boolean;
    error?: string | null;
    result?: { url: string; number: number } | null;
    fileName?: string;
    previewSize?: number;
}>();

const emit = defineEmits<{
    file: [name: string, text: string];
    step: [step: 'file' | 'mapping' | 'preview'];
    submit: [];
}>();

const open = defineModel<boolean>('open', { required: true });
const mapping = defineModel<ImportMapping | null>('mapping', { required: true });

const id = useId();
const titles = {
    file: 'Импорт из Jira: файл',
    mapping: 'Импорт из Jira: сопоставление',
    preview: 'Импорт из Jira: предпросмотр',
    done: 'Импорт из Jira: готово',
};

async function onFile(event: Event): Promise<void> {
    const file = (event.target as HTMLInputElement).files?.[0];
    if (file) emit('file', file.name, await file.text());
}

function setColumn(field: ImportField, header: string): void {
    if (!mapping.value) return;
    const columns = { ...mapping.value.columns };
    if (header) columns[field] = [header];
    else delete columns[field];
    mapping.value = { ...mapping.value, columns };
}

function setValue(
    kind: 'statuses' | 'types' | 'users' | 'sprints',
    key: string,
    value: string,
): void {
    if (!mapping.value) return;
    const nullable = kind === 'users' || kind === 'sprints';
    mapping.value = {
        ...mapping.value,
        [kind]: { ...mapping.value[kind], [key]: nullable && value === '' ? null : value },
    };
}

const uniqueHeaders = computed(() => [...new Set(headers)]);
const preview = computed(() => plan?.tasks.slice(0, previewSize) ?? []);
const range = computed(() => {
    const tasks = plan?.tasks ?? [];
    return tasks.length > 0 ? `${tasks[0]?.id} … ${tasks.at(-1)?.id}` : '';
});
</script>

<template>
    <PxModal
        v-model:open="open"
        :title="titles[step]"
        size="lg"
    >
        <PxBanner
            v-if="error"
            tone="danger"
        >
            {{ error }}
        </PxBanner>

        <div
            v-if="step === 'file'"
            class="import__file"
        >
            <label
                :for="`${id}-file`"
                class="import__drop"
            >
                <FileUp
                    :size="24"
                    :stroke-width="2"
                    aria-hidden="true"
                />
                <span class="import__drop-title">Выберите CSV-выгрузку из Jira</span>
                <span class="import__hint">
                    В Jira: поиск задач → «Экспорт» → «CSV (все поля)». Повторяющиеся колонки
                    (метки, спринты, комментарии) учитываются.
                </span>
            </label>
            <input
                :id="`${id}-file`"
                class="import__input"
                type="file"
                accept=".csv,text/csv"
                aria-label="CSV-выгрузка из Jira"
                @change="onFile"
            />
        </div>

        <div
            v-else-if="step === 'mapping' && mapping"
            class="import__mapping"
        >
            <p class="import__hint">
                {{ fileName }} — подсказки уже подставлены, поправьте, если нужно.
            </p>
            <section class="import__section">
                <h3 class="import__h3">Поля</h3>
                <div class="import__grid">
                    <template
                        v-for="field in IMPORT_FIELDS"
                        :key="field"
                    >
                        <label
                            :for="`${id}-col-${field}`"
                            class="import__label"
                        >
                            {{ IMPORT_FIELD_LABELS[field] }}
                        </label>
                        <select
                            :id="`${id}-col-${field}`"
                            class="import__select"
                            :value="mapping.columns[field]?.[0] ?? ''"
                            @change="setColumn(field, ($event.target as HTMLSelectElement).value)"
                        >
                            <option value="">— не брать —</option>
                            <option
                                v-for="header in uniqueHeaders"
                                :key="header"
                                :value="header"
                            >
                                {{ header }}
                            </option>
                        </select>
                    </template>
                </div>
            </section>
            <section
                v-for="group in [
                    { kind: 'statuses', title: 'Статусы', values: mapping.statuses },
                    { kind: 'types', title: 'Типы', values: mapping.types },
                    { kind: 'users', title: 'Люди', values: mapping.users },
                    { kind: 'sprints', title: 'Спринты', values: mapping.sprints },
                ] as const"
                :key="group.kind"
                class="import__section"
            >
                <template v-if="Object.keys(group.values).length > 0">
                    <h3 class="import__h3">{{ group.title }}</h3>
                    <div class="import__grid">
                        <template
                            v-for="(value, source) in group.values"
                            :key="source"
                        >
                            <label
                                :for="`${id}-${group.kind}-${source}`"
                                class="import__label"
                            >
                                {{ source }}
                            </label>
                            <select
                                :id="`${id}-${group.kind}-${source}`"
                                class="import__select"
                                :value="value ?? ''"
                                @change="
                                    setValue(
                                        group.kind,
                                        String(source),
                                        ($event.target as HTMLSelectElement).value,
                                    )
                                "
                            >
                                <template v-if="group.kind === 'statuses'">
                                    <option
                                        v-for="status in statuses"
                                        :key="status.id"
                                        :value="status.id"
                                    >
                                        {{ status.label }}
                                    </option>
                                </template>
                                <template v-else-if="group.kind === 'types'">
                                    <option
                                        v-for="type in types"
                                        :key="type"
                                        :value="type"
                                    >
                                        {{ TASK_TYPE_LABELS[type] ?? type }}
                                    </option>
                                </template>
                                <template v-else-if="group.kind === 'users'">
                                    <option value="">— без логина —</option>
                                    <option
                                        v-for="member in members"
                                        :key="member.login"
                                        :value="member.login"
                                    >
                                        {{ member.login }}
                                    </option>
                                </template>
                                <template v-else>
                                    <option value="">— без спринта —</option>
                                    <option
                                        v-for="sprint in sprints"
                                        :key="sprint"
                                        :value="sprint"
                                    >
                                        {{ sprint }}
                                    </option>
                                </template>
                            </select>
                        </template>
                    </div>
                </template>
            </section>
        </div>

        <div
            v-else-if="step === 'preview' && plan"
            class="import__preview"
        >
            <p class="import__summary">
                Будет создано {{ plan.tasks.length }}
                {{ plural(plan.tasks.length, 'задача', 'задачи', 'задач') }}
                <template v-if="range">({{ range }})</template>
                и {{ plan.comments.length }}
                {{ plural(plan.comments.length, 'комментарий', 'комментария', 'комментариев') }}
                — одной веткой и MR.
            </p>
            <PxBanner
                v-if="plan.errors.length > 0"
                tone="danger"
            >
                Не войдут ({{ plan.errors.length }}):
                <ul class="import__issues">
                    <li
                        v-for="issue in plan.errors"
                        :key="issue.key"
                    >
                        {{ issue.key }}: {{ issue.message }}
                    </li>
                </ul>
            </PxBanner>
            <PxBanner
                v-if="plan.warnings.length > 0"
                tone="warning"
            >
                Перенесено не всё ({{ plan.warnings.length }}):
                <ul class="import__issues">
                    <li
                        v-for="(issue, index) in plan.warnings"
                        :key="index"
                    >
                        {{ issue.key }}: {{ issue.message }}
                    </li>
                </ul>
            </PxBanner>
            <div class="import__table-wrap">
                <table class="import__table">
                    <caption class="import__caption">
                        Первые
                        {{
                            preview.length
                        }}
                        задач
                    </caption>
                    <thead>
                        <tr>
                            <th scope="col">Номер</th>
                            <th scope="col">Ключ Jira</th>
                            <th scope="col">Название</th>
                            <th scope="col">Тип</th>
                            <th scope="col">Статус</th>
                            <th scope="col">Исполнитель</th>
                        </tr>
                    </thead>
                    <tbody>
                        <tr
                            v-for="task in preview"
                            :key="task.key"
                        >
                            <td class="import__id">{{ task.id }}</td>
                            <td>{{ task.key }}</td>
                            <td class="import__title">{{ task.title }}</td>
                            <td>{{ TASK_TYPE_LABELS[task.type] ?? task.type }}</td>
                            <td>
                                <PxBadge :tone="statusInfo(task.status, statuses).tone">
                                    {{ statusInfo(task.status, statuses).label }}
                                </PxBadge>
                            </td>
                            <td>{{ task.assignee ?? '—' }}</td>
                        </tr>
                    </tbody>
                </table>
            </div>
        </div>

        <div
            v-else-if="step === 'done' && result"
            class="import__done"
        >
            <p class="import__summary">
                MR №{{ result.number }} открыт. Задачи появятся в пространстве после мёрджа.
            </p>
            <a
                class="import__link"
                :href="result.url"
                target="_blank"
                rel="noopener noreferrer"
            >
                {{ result.url }}
            </a>
        </div>

        <template #footer>
            <PxButton
                v-if="step === 'mapping'"
                variant="ghost"
                @click="emit('step', 'file')"
            >
                Другой файл
            </PxButton>
            <PxButton
                v-if="step === 'mapping'"
                :disabled="!mapping?.columns.title || !mapping?.columns.key"
                @click="emit('step', 'preview')"
            >
                Предпросмотр
            </PxButton>
            <PxButton
                v-if="step === 'preview'"
                variant="ghost"
                @click="emit('step', 'mapping')"
            >
                Назад
            </PxButton>
            <PxButton
                v-if="step === 'preview'"
                :loading="busy"
                :disabled="!plan || plan.tasks.length === 0"
                @click="emit('submit')"
            >
                Открыть MR
            </PxButton>
            <PxButton
                v-if="step === 'done' || step === 'file'"
                variant="ghost"
                @click="open = false"
            >
                Закрыть
            </PxButton>
        </template>
    </PxModal>
</template>

<style scoped>
.import__file,
.import__mapping,
.import__preview,
.import__done {
    display: flex;
    flex-direction: column;
    gap: var(--space-16);
}

.import__drop {
    display: flex;
    flex-direction: column;
    gap: var(--space-8);
    align-items: center;
    padding: var(--space-32) var(--space-24);
    color: var(--text-muted);
    text-align: center;
    cursor: pointer;
    background: var(--surface-subtle);
    border: var(--line-bold) dashed var(--border-dashed);
    border-radius: var(--radius-16);
}

.import__drop:hover {
    border-color: var(--primary-muted);
}

.import__drop-title {
    font: var(--text-body);
    font-weight: 700;
    color: var(--ink);
}

.import__input {
    font: var(--text-small);
}

.import__hint {
    margin: 0;
    font: var(--text-small);
    color: var(--text-muted);
}

.import__section {
    display: flex;
    flex-direction: column;
    gap: var(--space-10);
}

.import__h3 {
    margin: 0;
    font: var(--text-card-title);
    color: var(--ink);
}

.import__grid {
    display: grid;
    grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
    gap: var(--space-8) var(--space-16);
    align-items: center;
}

.import__label {
    font: var(--text-small);
    font-weight: 600;
    color: var(--text-strong);
    overflow-wrap: anywhere;
}

.import__select {
    height: var(--control-sm);
    padding: 0 var(--space-10);
    font: var(--text-small);
    color: var(--text-strong);
    background: var(--surface);
    border: var(--line) solid var(--border-control);
    border-radius: var(--radius-12);
}

.import__select:focus-visible {
    outline: var(--line-bold) solid var(--primary);
    outline-offset: var(--line-bold);
}

.import__summary {
    margin: 0;
    font: var(--text-body);
    color: var(--text-strong);
}

.import__issues {
    padding-left: var(--space-20);
    margin: var(--space-6) 0 0;
}

.import__table-wrap {
    overflow-x: auto;
    border: var(--line) solid var(--border);
    border-radius: var(--radius-16);
}

.import__table {
    width: 100%;
    border-collapse: collapse;
}

.import__caption {
    position: absolute;
    width: var(--line);
    height: var(--line);
    overflow: hidden;
    clip-path: inset(50%);
}

.import__table th,
.import__table td {
    padding: var(--space-8) var(--space-12);
    font: var(--text-small);
    text-align: left;
    white-space: nowrap;
    border-bottom: var(--line) solid var(--divider);
}

.import__table th {
    font-weight: 700;
    color: var(--text-muted);
    background: var(--surface-subtle);
}

.import__table .import__id {
    font-weight: 800;
    color: var(--text-muted);
}

.import__table .import__title {
    width: 100%;
    white-space: normal;
}

.import__link {
    font: var(--text-small);
    font-weight: 700;
    color: var(--primary);
    overflow-wrap: anywhere;
}
</style>
