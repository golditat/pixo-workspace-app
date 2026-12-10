<script setup lang="ts">
import {
    actionLabel,
    type AgentEvent,
    type AgentForm,
    DEFAULT_SCHEDULE,
    EVENT_LABELS,
    lineDiff,
    type PolicyDecision,
    policyRows,
    type ProposalRecord,
    scheduleText,
} from '@pixo/core';
import { Bot, FlaskConical, GitPullRequest, Lock, Plus, User, X } from 'lucide-vue-next';
import { computed, ref } from 'vue';

import type { AgentListItem } from '../stores/agent-config';
import { PxBanner, PxButton, PxChip, PxEmptyState, PxInput, PxModal, PxSpinner } from '../ui';
import AgentWizard from './AgentWizard.vue';
import { excerpt, mark } from './diff';

// Экран 8 «Настройка агента» (P-36): форма поверх agents/<имя>.yml и agents/<имя>.md. YAML справа
// обновляется на лету; «Сохранить» показывает дифф и открывает MR; пробный запуск — без записи.
const {
    list,
    selected,
    originalYaml,
    yaml,
    problems,
    dirty,
    isNew,
    canPropose,
    members,
    loadError = null,
    saving = false,
    saved = null,
    trialRunning = false,
    trialResult = null,
    trialError = null,
    personalMode = false,
    personalList = [],
} = defineProps<{
    list: readonly AgentListItem[];
    selected: string | null;
    originalYaml: string | null;
    yaml: string;
    problems: readonly string[];
    dirty: boolean;
    isNew: boolean;
    canPropose: boolean;
    members: readonly { login: string }[];
    loadError?: string | null;
    saving?: boolean;
    saved?: { url: string; number: number } | null;
    trialRunning?: boolean;
    trialResult?: ProposalRecord | null;
    trialError?: string | null;
    personalMode?: boolean;
    personalList?: readonly AgentListItem[];
}>();

const form = defineModel<AgentForm | null>('form', { required: true });

const emit = defineEmits<{
    select: [name: string];
    create: [label: string];
    createForm: [form: AgentForm];
    createPersonalForm: [form: AgentForm];
    createPersonalScratch: [label: string];
    selectPersonal: [name: string];
    removePersonal: [];
    savePersonal: [];
    trial: [];
    save: [];
}>();

const DECISIONS: { value: PolicyDecision; label: string }[] = [
    { value: 'auto', label: 'Сам' },
    { value: 'review', label: 'Предлагает' },
    { value: 'deny', label: 'Запрещено' },
];

const rows = computed(() => (form.value ? policyRows(form.value) : []));
const summary = computed(() => {
    if (!form.value) return '';
    const policy = form.value.policy;
    const count = (d: PolicyDecision) => rows.value.filter((r) => policy[r.key] === d).length;
    return `сам ${count('auto')} · ревью ${count('review')} · запрет ${count('deny')}`;
});

function setDecision(key: string, value: PolicyDecision): void {
    if (form.value) form.value = { ...form.value, policy: { ...form.value.policy, [key]: value } };
}

const EVENTS: AgentEvent[] = ['task.created', 'task.changed', 'pr.opened', 'pr.merged'];
function toggleEvent(event: AgentEvent): void {
    if (!form.value) return;
    const events = form.value.events.includes(event)
        ? form.value.events.filter((e) => e !== event)
        : [...form.value.events, event];
    form.value = { ...form.value, events };
}
function toggleSchedule(): void {
    if (form.value)
        form.value = {
            ...form.value,
            schedule: form.value.schedule ? null : DEFAULT_SCHEDULE,
        };
}
function toggleManual(): void {
    if (form.value) form.value = { ...form.value, manual: !form.value.manual };
}

const newRead = ref('');
const newWrite = ref('');
function addPath(kind: 'read' | 'write'): void {
    const input = kind === 'read' ? newRead : newWrite;
    const value = input.value.trim();
    if (!form.value || !value || form.value[kind].includes(value)) return;
    form.value = { ...form.value, [kind]: [...form.value[kind], value] };
    input.value = '';
}
function removePath(kind: 'read' | 'write', path: string): void {
    if (form.value)
        form.value = { ...form.value, [kind]: form.value[kind].filter((p) => p !== path) };
}

const maxChanges = computed({
    get: () => (form.value?.maxChanges === null ? '' : String(form.value?.maxChanges ?? '')),
    set: (value: string) => {
        if (!form.value) return;
        const n = Number.parseInt(value, 10);
        form.value = { ...form.value, maxChanges: Number.isFinite(n) && n > 0 ? n : null };
    },
});

const candidates = computed(() =>
    members.filter((m) => !form.value?.notify.includes(m.login)).map((m) => m.login),
);
const reviewer = ref('');
function addReviewer(): void {
    if (form.value && reviewer.value && !form.value.notify.includes(reviewer.value))
        form.value = { ...form.value, notify: [...form.value.notify, reviewer.value] };
    reviewer.value = '';
}
function removeReviewer(login: string): void {
    if (form.value)
        form.value = { ...form.value, notify: form.value.notify.filter((l) => l !== login) };
}

const enabled = computed({
    get: () => form.value?.enabled ?? false,
    set: (value: boolean) => {
        if (form.value) form.value = { ...form.value, enabled: value };
    },
});
const label = computed({
    get: () => form.value?.label ?? '',
    set: (value: string) => {
        if (form.value) form.value = { ...form.value, label: value };
    },
});
const instructions = computed({
    get: () => form.value?.instructions ?? '',
    set: (value: string) => {
        if (form.value) form.value = { ...form.value, instructions: value };
    },
});

// Новый агент — через мастер (E-01): рецепт, «словами» или с нуля.
const creating = ref(false);
const creatingPersonal = ref(false);

// Пробный запуск: что ушло бы сразу, что — на ревью, что было бы закрыто.
const TRIAL_BADGE: Record<string, { label: string; tone: string }> = {
    auto: { label: 'сразу', tone: 'auto' },
    review: { label: 'на ревью', tone: 'review' },
    deny: { label: 'закрыто', tone: 'deny' },
};
function where(path: string): string {
    const task = /^tasks\/([^/]+)\.md$/.exec(path)?.[1];
    const comment = /^comments\/([^/]+)\//.exec(path)?.[1];
    if (task) return task.startsWith('_drafts') ? 'новая задача' : task;
    if (comment) return `${comment}, комментарий`;
    return path;
}
const trialRows = computed(() => {
    const record = trialResult;
    if (!record) return [];
    return [...record.changes.flatMap((c) => c.entries), ...record.denied].map((entry) => ({
        text: `${where(entry.path)} · ${actionLabel(entry.action)}`,
        why: entry.decision === 'deny' ? entry.reason : entry.why,
        badge: TRIAL_BADGE[entry.decision] ?? { label: entry.decision, tone: 'deny' },
    }));
});
const trialSummary = computed(() => {
    const count = (tone: string) => trialRows.value.filter((r) => r.badge.tone === tone).length;
    const n = trialRows.value.length;
    return n === 0
        ? 'Агент ничего бы не изменил.'
        : `${n} ${n === 1 ? 'действие' : n < 5 ? 'действия' : 'действий'}: ${count('auto')} сразу, ${count('review')} на ревью, ${count('deny')} закрыто`;
});
const trialFiles = computed(() =>
    (trialResult?.changes ?? []).map((c) => ({ path: c.path, lines: excerpt(c.before, c.after) })),
);

// Превью перед сохранением: дифф YAML и инструкции, ошибки схемы.
const previewOpen = ref(false);
const yamlDiff = computed(() => excerpt(originalYaml, yaml));
const yamlLines = computed(() => lineDiff('', yaml));

function openPreview(): void {
    previewOpen.value = true;
}
function confirmSave(): void {
    emit('save');
    previewOpen.value = false;
}

// Личный агент (E-02): сохранение и удаление — сразу, без окна MR.
function saveCurrent(): void {
    if (personalMode) emit('savePersonal');
    else openPreview();
}
</script>

<template>
    <div class="agent-config">
        <div class="agent-config__tabs">
            <PxChip
                v-for="item in list"
                :key="item.name"
                selectable
                :selected="item.name === selected"
                @update:selected="emit('select', item.name)"
            >
                <template #icon>
                    <Bot
                        :size="14"
                        :stroke-width="2"
                        aria-hidden="true"
                    />
                </template>
                {{ item.label }}
                <span class="agent-config__tab-state">{{
                    item.broken ? 'ошибка' : item.enabled ? 'включён' : 'выключен'
                }}</span>
            </PxChip>
            <PxChip
                v-if="isNew && form"
                selectable
                selected
            >
                {{ form.label }}
                <span class="agent-config__tab-state">{{
                    personalMode ? 'новый личный' : 'новый'
                }}</span>
            </PxChip>
            <PxChip
                v-for="item in personalList"
                :key="item.name"
                selectable
                :selected="item.name === selected && personalMode"
                @update:selected="emit('selectPersonal', item.name)"
            >
                {{ item.label }}
                <span class="agent-config__tab-state">
                    {{ item.broken ? 'ошибка' : item.enabled ? 'личный' : 'личный · выключен' }}
                </span>
            </PxChip>
            <PxButton
                variant="ghost"
                size="sm"
                @click="creating = true"
            >
                <template #icon>
                    <Plus
                        :size="16"
                        :stroke-width="2"
                        aria-hidden="true"
                    />
                </template>
                Новый агент
            </PxButton>
            <PxButton
                variant="ghost"
                size="sm"
                @click="creatingPersonal = true"
            >
                <template #icon>
                    <User
                        :size="16"
                        :stroke-width="2"
                        aria-hidden="true"
                    />
                </template>
                Новый личный
            </PxButton>
        </div>

        <PxBanner
            v-if="loadError"
            tone="danger"
        >
            {{ loadError }}
        </PxBanner>
        <PxEmptyState
            v-else-if="!form"
            title="Агентов нет"
            text="Создайте агента — его конфиг уйдёт MR в agents/ на утверждение админа."
        />
        <template v-else>
            <div class="agent-config__head">
                <h1 class="agent-config__title">{{ form.label || 'Без названия' }}</h1>
                <label class="agent-config__switch">
                    <input
                        v-model="enabled"
                        type="checkbox"
                        role="switch"
                    />
                    {{ form.enabled ? 'Включён' : 'Выключен' }}
                </label>
                <span class="agent-config__spacer" />
                <PxButton
                    variant="secondary"
                    :loading="trialRunning"
                    :disabled="problems.length > 0"
                    @click="emit('trial')"
                >
                    <template #icon>
                        <FlaskConical
                            :size="18"
                            :stroke-width="2"
                            aria-hidden="true"
                        />
                    </template>
                    Пробный запуск
                </PxButton>
                <PxButton
                    :disabled="!dirty || (!canPropose && !personalMode)"
                    :loading="saving"
                    @click="saveCurrent"
                >
                    <template #icon>
                        <GitPullRequest
                            :size="18"
                            :stroke-width="2"
                            aria-hidden="true"
                        />
                    </template>
                    {{ personalMode ? 'Сохранить на этом компьютере' : 'Сохранить — откроет MR' }}
                </PxButton>
                <PxButton
                    v-if="personalMode && !isNew"
                    variant="ghost"
                    @click="emit('removePersonal')"
                >
                    Удалить
                </PxButton>
            </div>
            <PxBanner
                v-if="isNew && form && !trialResult && !trialError"
                tone="info"
            >
                Новый агент — сначала пробный запуск: посмотрите, что он предложит на пяти последних
                задачах, потом сохраняйте.
            </PxBanner>
            <PxBanner
                v-if="saved"
                tone="success"
            >
                MR !{{ saved.number }} открыт — изменения вступят в силу после утверждения админом.
                <a
                    :href="saved.url"
                    target="_blank"
                    rel="noreferrer"
                    >Открыть MR</a
                >
            </PxBanner>
            <PxBanner
                v-else-if="!canPropose"
                tone="info"
            >
                Менять агентов может участник с ролью в access.yml (кроме наблюдателя).
            </PxBanner>

            <div class="agent-config__layout">
                <div class="agent-config__main">
                    <section
                        class="agent-config__card"
                        aria-label="Что может делать"
                    >
                        <div class="agent-config__card-head">
                            <h2 class="agent-config__card-title">Что может делать</h2>
                            <span class="agent-config__muted">{{ summary }}</span>
                        </div>
                        <div
                            v-for="row in rows"
                            :key="row.key"
                            class="agent-config__policy"
                        >
                            <span class="agent-config__policy-label">
                                {{ row.label }}
                                <span class="agent-config__key">{{ row.key }}</span>
                            </span>
                            <span
                                class="agent-config__options"
                                role="group"
                                :aria-label="row.label"
                            >
                                <button
                                    v-for="option in DECISIONS"
                                    :key="option.value"
                                    type="button"
                                    class="agent-config__option"
                                    :class="{
                                        [`agent-config__option--${option.value}`]:
                                            form.policy[row.key] === option.value,
                                    }"
                                    :aria-pressed="form.policy[row.key] === option.value"
                                    @click="setDecision(row.key, option.value)"
                                >
                                    {{ option.label }}
                                </button>
                            </span>
                        </div>
                    </section>

                    <section
                        class="agent-config__card"
                        aria-label="Когда запускается"
                    >
                        <h2 class="agent-config__card-title">Когда запускается</h2>
                        <p class="agent-config__muted">
                            Агента запускает человек кнопкой. События и расписание определяют, где
                            кнопка видна: события — на карточке задачи, расписание — на доске.
                        </p>
                        <div class="agent-config__chips">
                            <PxChip
                                v-for="event in EVENTS"
                                :key="event"
                                selectable
                                :selected="form.events.includes(event)"
                                @update:selected="toggleEvent(event)"
                            >
                                {{ EVENT_LABELS[event] }}
                            </PxChip>
                            <PxChip
                                selectable
                                :selected="form.schedule !== null"
                                @update:selected="toggleSchedule"
                            >
                                По расписанию ·
                                {{ scheduleText(form.schedule ?? DEFAULT_SCHEDULE) }}
                            </PxChip>
                            <PxChip
                                selectable
                                :selected="form.manual"
                                @update:selected="toggleManual"
                            >
                                Вручную
                            </PxChip>
                        </div>
                    </section>

                    <section
                        class="agent-config__card"
                        aria-label="Что видит и где может писать"
                    >
                        <h2 class="agent-config__card-title">Что видит и где может писать</h2>
                        <div
                            v-for="kind in ['read', 'write'] as const"
                            :key="kind"
                            class="agent-config__paths"
                        >
                            <span class="agent-config__paths-label">{{
                                kind === 'read' ? 'Читает' : 'Пишет'
                            }}</span>
                            <span class="agent-config__chips">
                                <PxChip
                                    v-for="path in form[kind]"
                                    :key="path"
                                >
                                    {{ path }}
                                    <button
                                        type="button"
                                        class="agent-config__remove"
                                        :aria-label="`Убрать ${path}`"
                                        @click="removePath(kind, path)"
                                    >
                                        <X
                                            :size="14"
                                            :stroke-width="2"
                                            aria-hidden="true"
                                        />
                                    </button>
                                </PxChip>
                                <form
                                    class="agent-config__add"
                                    @submit.prevent="addPath(kind)"
                                >
                                    <PxInput
                                        v-if="kind === 'read'"
                                        v-model="newRead"
                                        size="sm"
                                        label="Новый путь для чтения"
                                        hide-label
                                        placeholder="+ путь, например docs/**"
                                    />
                                    <PxInput
                                        v-else
                                        v-model="newWrite"
                                        size="sm"
                                        label="Новый путь для записи"
                                        hide-label
                                        placeholder="+ путь"
                                    />
                                </form>
                            </span>
                        </div>
                        <p class="agent-config__lock">
                            <Lock
                                :size="16"
                                :stroke-width="2"
                                aria-hidden="true"
                            />
                            Всегда закрыто, что бы ни было выбрано: пути из .aiignore, а для записи
                            — agents/, access.yml, workspace.yml, .gitlab/, .pixo/, CLAUDE.md.
                            Удалять файлы агенты не могут.
                        </p>
                    </section>

                    <section
                        class="agent-config__card"
                        aria-label="Лимиты и ревью"
                    >
                        <h2 class="agent-config__card-title">Лимиты и ревью</h2>
                        <div class="agent-config__grid">
                            <PxInput
                                v-model="maxChanges"
                                label="Изменений за запуск"
                                hint="Пусто — без ограничения"
                            />
                            <div class="agent-config__field">
                                <span class="agent-config__paths-label"
                                    >Кому отправлять на ревью</span
                                >
                                <span class="agent-config__chips">
                                    <PxChip
                                        v-for="login in form.notify"
                                        :key="login"
                                    >
                                        {{ login }}
                                        <button
                                            type="button"
                                            class="agent-config__remove"
                                            :aria-label="`Убрать ${login}`"
                                            @click="removeReviewer(login)"
                                        >
                                            <X
                                                :size="14"
                                                :stroke-width="2"
                                                aria-hidden="true"
                                            />
                                        </button>
                                    </PxChip>
                                    <select
                                        v-if="candidates.length > 0"
                                        v-model="reviewer"
                                        class="agent-config__select"
                                        aria-label="Добавить ревьюера"
                                        @change="addReviewer"
                                    >
                                        <option value="">+ Добавить</option>
                                        <option
                                            v-for="login in candidates"
                                            :key="login"
                                            :value="login"
                                        >
                                            {{ login }}
                                        </option>
                                    </select>
                                </span>
                            </div>
                        </div>
                    </section>

                    <section
                        class="agent-config__card"
                        aria-label="Основное"
                    >
                        <h2 class="agent-config__card-title">Основное</h2>
                        <PxInput
                            v-model="label"
                            label="Название"
                        />
                        <label class="agent-config__field">
                            <span class="agent-config__paths-label"
                                >Инструкция · agents/{{ form.name }}.md</span
                            >
                            <textarea
                                v-model="instructions"
                                class="agent-config__textarea"
                                rows="8"
                            />
                        </label>
                    </section>
                </div>

                <aside class="agent-config__side">
                    <section
                        class="agent-config__card"
                        aria-label="Пробный запуск"
                    >
                        <h2 class="agent-config__card-title">Пробный запуск</h2>
                        <p class="agent-config__muted">
                            Ваш локальный агент отработает с этими настройками на пяти последних
                            задачах, но ничего не сохранит: ни коммита, ни MR. Вы увидите, что ушло
                            бы сразу, что — на ревью, а что было бы закрыто.
                        </p>
                        <p
                            v-if="trialRunning"
                            class="agent-config__running"
                            role="status"
                        >
                            <PxSpinner />
                            Агент работает…
                        </p>
                        <PxBanner
                            v-else-if="trialError"
                            tone="danger"
                        >
                            {{ trialError }}
                        </PxBanner>
                        <template v-else-if="trialResult">
                            <p
                                class="agent-config__trial-summary"
                                role="status"
                            >
                                {{ trialSummary }}
                            </p>
                            <ul class="agent-config__trial">
                                <li
                                    v-for="(row, index) in trialRows"
                                    :key="index"
                                    class="agent-config__trial-row"
                                >
                                    <span class="agent-config__trial-text">{{ row.text }}</span>
                                    <span
                                        class="agent-config__badge"
                                        :class="`agent-config__badge--${row.badge.tone}`"
                                        >{{ row.badge.label }}</span
                                    >
                                    <span class="agent-config__muted">{{ row.why }}</span>
                                </li>
                            </ul>
                            <details
                                v-for="file in trialFiles"
                                :key="file.path"
                                class="agent-config__trial-file"
                            >
                                <summary>Дифф · {{ file.path }}</summary>
                                <pre class="agent-config__diff"><span
                                        v-for="(line, index) in file.lines"
                                        :key="index"
                                        class="agent-config__line"
                                        :class="`agent-config__line--${line.kind}`"
                                    >{{ mark(line.kind) }} {{ line.text }}
</span></pre>
                            </details>
                        </template>
                    </section>

                    <section
                        class="agent-config__card"
                        :aria-label="`agents/${form.name}.yml`"
                    >
                        <div class="agent-config__card-head">
                            <h2 class="agent-config__card-title">agents/{{ form.name }}.yml</h2>
                            <span class="agent-config__muted">обновляется на лету</span>
                        </div>
                        <pre class="agent-config__yaml"><span
                                v-for="(line, index) in yamlLines"
                                :key="index"
                                class="agent-config__line"
                            >{{ line.text }}
</span></pre>
                        <ul
                            v-if="problems.length > 0"
                            class="agent-config__problems"
                            aria-label="Ошибки"
                        >
                            <li
                                v-for="problem in problems"
                                :key="problem"
                            >
                                {{ problem }}
                            </li>
                        </ul>
                    </section>

                    <section
                        class="agent-config__card"
                        aria-label="Как агент получает доступ"
                    >
                        <h2 class="agent-config__card-title">Как агент получает доступ</h2>
                        <ul class="agent-config__facts">
                            <li>
                                Работает локальный агент того, кто нажал кнопку (Claude Code или
                                Codex CLI), на его компьютере и его подписке
                            </li>
                            <li>
                                Видит пространство только через workspace-mcp: пути из «Читает», без
                                .aiignore
                            </li>
                            <li>
                                Права — более строгое из настроек агента и роли человека в
                                access.yml
                            </li>
                            <li>
                                Изменения — в черновик; их принимает человек в «Предложениях
                                агентов», коммит подписан Agent:
                            </li>
                        </ul>
                    </section>
                </aside>
            </div>
        </template>

        <AgentWizard
            :open="creating"
            :taken="list.map((a) => a.name)"
            @update:open="creating = $event"
            @create="emit('createForm', $event)"
            @create-scratch="
                emit('create', $event);
                creating = false;
            "
        />
        <AgentWizard
            :open="creatingPersonal"
            :taken="[...list.map((a) => a.name), ...personalList.map((a) => a.name)]"
            @update:open="creatingPersonal = $event"
            @create="emit('createPersonalForm', $event)"
            @create-scratch="
                emit('createPersonalScratch', $event);
                creatingPersonal = false;
            "
        />

        <PxModal
            v-model:open="previewOpen"
            :title="isNew ? 'Новый агент — MR' : 'Изменения агента — MR'"
            size="lg"
        >
            <p class="agent-config__muted">
                Файлы агентов защищены: изменения уйдут MR в agents/ и вступят в силу после
                утверждения админом. Рабочая копия не меняется.
            </p>
            <h3 class="agent-config__preview-title">agents/{{ form?.name }}.yml</h3>
            <pre class="agent-config__diff"><span
                    v-for="(line, index) in yamlDiff"
                    :key="index"
                    class="agent-config__line"
                    :class="`agent-config__line--${line.kind}`"
                >{{ mark(line.kind) }} {{ line.text }}
</span></pre>
            <ul
                v-if="problems.length > 0"
                class="agent-config__problems"
                aria-label="Ошибки"
            >
                <li
                    v-for="problem in problems"
                    :key="problem"
                >
                    {{ problem }}
                </li>
            </ul>
            <template #footer>
                <PxButton
                    variant="ghost"
                    @click="previewOpen = false"
                >
                    Отмена
                </PxButton>
                <PxButton
                    :disabled="problems.length > 0"
                    @click="confirmSave"
                >
                    Открыть MR
                </PxButton>
            </template>
        </PxModal>
    </div>
</template>

<style scoped>
.agent-config {
    display: flex;
    flex-direction: column;
    gap: var(--space-20);
}

.agent-config__tabs,
.agent-config__chips {
    display: flex;
    flex-wrap: wrap;
    gap: var(--space-8);
    align-items: center;
}

.agent-config__tab-state {
    font-weight: 600;
    color: var(--text-muted);
}

.agent-config__head {
    display: flex;
    flex-wrap: wrap;
    gap: var(--space-12);
    align-items: center;
}

.agent-config__title {
    margin: 0;
    font: var(--text-page-title);
    color: var(--ink);
    letter-spacing: var(--tracking-page-title);
}

.agent-config__switch {
    display: inline-flex;
    gap: var(--space-8);
    align-items: center;
    min-height: var(--control-sm);
    font: var(--text-small);
    font-weight: 700;
    color: var(--text-2);
    cursor: pointer;
}

.agent-config__spacer {
    flex: 1;
}

.agent-config__layout {
    display: flex;
    flex-wrap: wrap;
    gap: var(--space-20);
    align-items: flex-start;
}

.agent-config__main {
    display: flex;
    flex: 999 1 var(--proposals-main);
    flex-direction: column;
    gap: var(--space-20);
    min-width: 0;
}

.agent-config__side {
    display: flex;
    flex: 1 1 var(--proposals-side);
    flex-direction: column;
    gap: var(--space-20);
    max-width: var(--agent-side-max);
}

.agent-config__card {
    display: flex;
    flex-direction: column;
    gap: var(--space-12);
    padding: var(--space-24);
    background: var(--surface);
    border: var(--line) solid var(--border);
    border-radius: var(--radius-24);
}

.agent-config__card-head {
    display: flex;
    flex-wrap: wrap;
    gap: var(--space-8);
    align-items: baseline;
    justify-content: space-between;
}

.agent-config__card-title {
    margin: 0;
    font: var(--text-card-title);
    color: var(--ink);
    overflow-wrap: anywhere;
}

.agent-config__muted {
    margin: 0;
    font: var(--text-small);
    color: var(--text-muted);
}

.agent-config__policy {
    display: flex;
    flex-wrap: wrap;
    gap: var(--space-8);
    align-items: center;
    justify-content: space-between;
    padding-top: var(--space-10);
    border-top: var(--line) solid var(--divider);
}

.agent-config__policy-label {
    display: flex;
    flex-direction: column;
    gap: var(--space-4);
    font: var(--text-small);
    font-weight: 700;
    color: var(--ink);
}

.agent-config__key {
    font: var(--text-caption);
    color: var(--text-muted);
}

.agent-config__options {
    display: inline-flex;
    gap: var(--space-4);
    padding: var(--space-4);
    background: var(--bg-page);
    border-radius: var(--radius-12);
}

.agent-config__option {
    min-height: var(--control-sm);
    padding: 0 var(--space-12);
    font: var(--text-small);
    font-weight: 700;
    color: var(--text-2);
    cursor: pointer;
    background: transparent;
    border: 0;
    border-radius: var(--radius-10);
}

.agent-config__option:focus-visible {
    outline: var(--line-bold) solid var(--primary);
}

.agent-config__option--auto {
    color: var(--success-text);
    background: var(--success-bg);
}

.agent-config__option--review {
    color: var(--primary-hover);
    background: var(--primary-soft);
}

.agent-config__option--deny {
    color: var(--danger-text);
    background: var(--danger-bg);
}

.agent-config__paths,
.agent-config__field {
    display: flex;
    flex-direction: column;
    gap: var(--space-8);
}

.agent-config__paths-label {
    font: var(--text-small);
    font-weight: 700;
    color: var(--text-strong);
}

.agent-config__remove {
    display: inline-flex;
    padding: 0;
    color: var(--text-2);
    cursor: pointer;
    background: none;
    border: 0;
}

.agent-config__add {
    min-width: var(--agent-path-input);
}

.agent-config__lock {
    display: flex;
    gap: var(--space-8);
    align-items: flex-start;
    margin: 0;
    font: var(--text-small);
    color: var(--text-2);
}

.agent-config__grid {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(var(--agent-field-min), 1fr));
    gap: var(--space-16);
}

.agent-config__select {
    min-height: var(--control-sm);
    padding: 0 var(--space-10);
    font: var(--text-small);
    color: var(--text-strong);
    background: var(--surface);
    border: var(--line) solid var(--border-control);
    border-radius: var(--radius-10);
}

.agent-config__textarea {
    min-height: var(--compare-max);
    padding: var(--space-12);
    font: var(--text-body);
    color: var(--text-strong);
    resize: vertical;
    background: var(--surface);
    border: var(--line) solid var(--border-control);
    border-radius: var(--radius-12);
}

.agent-config__textarea:focus-visible {
    outline: var(--line-bold) solid var(--primary);
    outline-offset: var(--line);
}

.agent-config__running,
.agent-config__trial-summary {
    display: flex;
    gap: var(--space-8);
    align-items: center;
    margin: 0;
    font: var(--text-small);
    font-weight: 700;
    color: var(--ink);
}

.agent-config__trial {
    display: grid;
    gap: var(--space-8);
    padding: 0;
    margin: 0;
    list-style: none;
}

.agent-config__trial-row {
    display: flex;
    flex-wrap: wrap;
    gap: var(--space-4) var(--space-8);
    align-items: center;
    padding-top: var(--space-8);
    border-top: var(--line) solid var(--divider);
}

.agent-config__trial-text {
    flex: 1;
    font: var(--text-small);
    color: var(--text-strong);
}

.agent-config__badge {
    padding: var(--space-4) var(--space-10);
    font: var(--text-caption);
    font-weight: 800;
    white-space: nowrap;
    border-radius: var(--radius-pill);
}

.agent-config__badge--auto {
    color: var(--success-text);
    background: var(--success-bg);
}

.agent-config__badge--review {
    color: var(--primary-hover);
    background: var(--primary-soft);
}

.agent-config__badge--deny {
    color: var(--danger-text);
    background: var(--danger-bg);
}

.agent-config__trial-file summary {
    font: var(--text-small);
    font-weight: 700;
    color: var(--text-2);
    cursor: pointer;
}

.agent-config__yaml,
.agent-config__diff {
    max-height: var(--compare-max);
    padding: var(--space-8) 0;
    margin: 0;
    overflow: auto;
    font: var(--text-small);
    white-space: pre-wrap;
    background: var(--surface-subtle);
    border-radius: var(--radius-12);
}

.agent-config__line {
    display: block;
    padding: 0 var(--space-12);
    color: var(--text-strong);
}

.agent-config__line--gap {
    color: var(--text-2);
}

.agent-config__line--del {
    color: var(--danger-text);
    background: var(--danger-bg);
}

.agent-config__line--add {
    color: var(--success-text);
    background: var(--success-bg);
}

.agent-config__yaml .agent-config__line {
    white-space: pre;
}

.agent-config__problems {
    padding-left: var(--space-16);
    margin: 0;
    font: var(--text-small);
    color: var(--danger-text);
}

.agent-config__facts {
    display: grid;
    gap: var(--space-8);
    padding-left: var(--space-16);
    margin: 0;
    font: var(--text-small);
    color: var(--text-2);
}

.agent-config__preview-title {
    margin: var(--space-16) 0 var(--space-8);
    font: var(--text-card-section);
    color: var(--ink);
}
</style>
