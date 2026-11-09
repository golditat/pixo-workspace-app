<script setup lang="ts">
import {
    AGENT_LABELS,
    type AgentKind,
    type Backlog,
    type BacklogRow,
    formatScore,
    formatScoreValue,
    type Framework,
    type MatrixAxes,
    type MatrixPoint,
    parseScoreInput,
    plural,
    type ScoreFieldInfo,
} from '@pixo/core';
import {
    ArrowDown,
    ArrowUp,
    CircleAlert,
    FlaskConical,
    Lock,
    Pin,
    PinOff,
    Sparkles,
} from 'lucide-vue-next';
import { computed, nextTick, ref } from 'vue';

import {
    PxBanner,
    PxButton,
    PxChip,
    PxIconButton,
    PxInput,
    PxModal,
    PxPopover,
    PxSegmented,
    PxSpinner,
} from '../ui';
import ValueEffortMatrix from './ValueEffortMatrix.vue';

// Бэклог (экран 5, M6): очередь по формуле, граница спринта, правка критериев в ячейке, закрепление.
const {
    backlog,
    columns,
    framework,
    formula,
    epics,
    canEdit,
    ai,
    whatIf = false,
    changes = 0,
    shifts = new Map<string, number>(),
    axes = null,
    points = [],
} = defineProps<{
    backlog: Backlog;
    columns: ScoreFieldInfo[];
    framework: Framework;
    /** «Охват × Влияние × Уверенность ÷ Усилия». */
    formula: string;
    epics: { id: string; label: string }[];
    canEdit: boolean;
    /** Оценки от ИИ через локального агента (P-29). */
    ai: {
        count: number;
        candidates: number;
        agents: AgentKind[];
        agent: AgentKind | null;
        busy: boolean;
        reasons: { task: string; reason: string; similar: string[] }[];
    };
    /** «Что если» (BL-7): черновик в памяти. */
    whatIf?: boolean;
    /** Сколько изменений в черновике. */
    changes?: number;
    /** Сдвиг мест относительно очереди без черновика: путь → +вверх / −вниз. */
    shifts?: ReadonlyMap<string, number>;
    /** Матрица «Ценность × усилия» (BL-6); `null` — у формулы её нет. */
    axes?: MatrixAxes | null;
    points?: MatrixPoint[];
}>();

const emit = defineEmits<{
    open: [path: string];
    value: [path: string, field: string, value: number | null];
    pin: [path: string, reason: string];
    unpin: [path: string];
    framework: [framework: Exclude<Framework, 'custom'>];
    assemble: [sprint: string, paths: string[]];
    suggest: [];
    confirmAll: [];
    agent: [kind: AgentKind];
    values: [path: string, values: Record<string, number>];
    startWhatIf: [];
    applyWhatIf: [];
    resetWhatIf: [];
    capacity: [capacity: number | null];
}>();

const view = defineModel<'table' | 'matrix'>('view', { default: 'table' });
/** Закреплять, собирать спринт и звать агента — не в черновике. */
const canAct = computed(() => canEdit && !whatIf);

const draftCapacity = ref('');
function submitCapacity(): void {
    const text = draftCapacity.value.trim().replace(',', '.');
    const number = text === '' ? null : Number(text);
    emit('capacity', number !== null && Number.isFinite(number) && number > 0 ? number : null);
}
function startDraft(): void {
    draftCapacity.value = backlog.sprint ? String(backlog.sprint.capacity) : '';
    emit('startWhatIf');
}

const showReasons = ref(false);
const aiTitle = computed(() =>
    ai.count > 0
        ? `${ai.count} ${plural(ai.count, 'оценка', 'оценки', 'оценок')} от ИИ`
        : 'Оценки от ИИ',
);

const epic = defineModel<string | null>('epic', { required: true });

const FRAMEWORKS: { id: Exclude<Framework, 'custom'>; label: string }[] = [
    { id: 'rice', label: 'RICE' },
    { id: 'wsjf', label: 'WSJF' },
    { id: 'ice', label: 'ICE' },
];
const frameworkName = computed(() =>
    framework === 'custom' ? 'своей формуле' : framework.toUpperCase(),
);
const others = computed(() => FRAMEWORKS.filter((f) => f.id !== framework));

const subtitle = computed(() => {
    const parts = [`Очередь по ${frameworkName.value}`];
    if (backlog.sprint) parts.push(`ёмкость спринта ${backlog.sprint.capacity} SP`);
    return parts.join(' · ');
});

/** Строки с местом в полном бэклоге — граница спринта рисуется по нему и при фильтре. */
const shown = computed(() =>
    backlog.rows
        .map((row, index) => ({ row, index }))
        .filter(({ row }) => epic.value === null || row.epic === epic.value),
);
const boundaryBefore = computed(() => {
    const sprint = backlog.sprint;
    if (!sprint) return null;
    return shown.value.find(({ index }) => index >= sprint.boundary)?.row.path ?? '';
});

const FIT_NOTE: Record<string, string> = {
    over: 'Не влезает в спринт',
    'no-estimate': 'Нет оценки в SP — в спринт не попадает',
    blocked: 'Ждёт задачу вне спринта',
};
function fitNote(row: BacklogRow, index: number): string | null {
    if (!backlog.sprint || index >= backlog.sprint.boundary || row.fit === 'in' || !row.fit)
        return null;
    return FIT_NOTE[row.fit] ?? null;
}

// Правка ячейки: Enter или уход фокуса — сохранить, Esc — отменить, пусто — очистить.
const editing = ref<{ path: string; field: string } | null>(null);
const draft = ref('');
const error = ref<string | null>(null);
const inputs = ref<Record<string, { focus: () => void } | null>>({});

function cellKey(path: string, field: string): string {
    return `${path}\n${field}`;
}

async function startEdit(row: BacklogRow, field: ScoreFieldInfo): Promise<void> {
    if (!canEdit) return;
    const current = row.values[field.id];
    editing.value = { path: row.path, field: field.id };
    draft.value = current ? formatScoreValue(field, current.value) : '';
    error.value = null;
    await nextTick();
    inputs.value[cellKey(row.path, field.id)]?.focus();
}

function commit(field: ScoreFieldInfo): void {
    const target = editing.value;
    if (!target || target.field !== field.id) return;
    if (draft.value.trim() === '') {
        emit('value', target.path, field.id, null);
        editing.value = null;
        return;
    }
    const parsed = parseScoreInput(field, draft.value);
    if ('error' in parsed) {
        error.value = parsed.error;
        return;
    }
    emit('value', target.path, field.id, parsed.value);
    editing.value = null;
}

function cancel(): void {
    editing.value = null;
    error.value = null;
}

function hint(field: ScoreFieldInfo): string {
    if (field.enum) return field.enum.map((v) => formatScoreValue(field, v)).join(', ');
    const parts: string[] = [];
    if (field.min !== undefined) parts.push(`от ${formatScoreValue(field, field.min)}`);
    if (field.max !== undefined) parts.push(`до ${formatScoreValue(field, field.max)}`);
    return parts.join(' ') || 'число';
}

// «Собрать спринт»: задачам выше границы ставится `sprint` (M4 п. 2).
const toAdd = computed(() => {
    const id = backlog.sprint?.id;
    return id ? backlog.rows.filter((r) => r.fit === 'in' && r.sprint !== id) : [];
});
const assembling = ref(false);
function submitAssemble(): void {
    if (backlog.sprint)
        emit(
            'assemble',
            backlog.sprint.id,
            toAdd.value.map((r) => r.path),
        );
    assembling.value = false;
}

// Закрепление — с обязательной причиной.
const pinning = ref<BacklogRow | null>(null);
const reason = ref('');
const pinOpen = computed({
    get: () => pinning.value !== null,
    set: (open: boolean) => {
        if (!open) pinning.value = null;
    },
});
function startPin(row: BacklogRow): void {
    pinning.value = row;
    reason.value = '';
}
function submitPin(): void {
    if (!pinning.value || !reason.value.trim()) return;
    emit('pin', pinning.value.path, reason.value.trim());
    pinning.value = null;
}

/** Пояснение к зависимостям: поднятый блокер, иначе первая задача, которая ждёт другую. */
const dependencyNote = computed(() => {
    const raised = backlog.rows.find((r) => r.raisedBy);
    if (raised) {
        return `${raised.label} стоит выше своего балла: её ждёт ${raised.raisedBy}, а блокер всегда выше задачи, которую держит.`;
    }
    const waiting = backlog.rows.find((r) => r.after);
    return waiting
        ? `${waiting.label} блокируется ${waiting.after}, поэтому ${waiting.after} стоит выше.`
        : null;
});

const warnings = computed(() =>
    backlog.warnings.map((w) =>
        w.kind === 'cycle'
            ? `Цикл в зависимостях: ${w.tasks.join(', ')}. Между ними порядок — по баллу.`
            : `${w.task} закреплена выше своего блокера ${w.blocker}.`,
    ),
);
</script>

<template>
    <div class="backlog">
        <div class="backlog__head">
            <div class="backlog__heading">
                <h1 class="backlog__title">Бэклог</h1>
                <span class="backlog__subtitle">{{ subtitle }}</span>
            </div>
            <PxButton
                v-if="canAct && backlog.sprint"
                :disabled="toAdd.length === 0"
                :title="toAdd.length === 0 ? 'Все задачи выше границы уже в спринте' : undefined"
                @click="assembling = true"
            >
                Собрать спринт {{ backlog.sprint.id }}
            </PxButton>
        </div>

        <div class="backlog__filters">
            <PxSegmented
                v-model="view"
                label="Вид бэклога"
                :options="[
                    { value: 'table', label: 'Таблица' },
                    { value: 'matrix', label: 'Ценность × усилия' },
                ]"
            />
            <span
                v-if="epics.length > 0"
                class="backlog__divider"
                aria-hidden="true"
            />
            <PxChip
                v-if="epics.length > 0"
                selectable
                :selected="epic === null"
                @update:selected="epic = null"
            >
                Все эпики
            </PxChip>
            <PxChip
                v-for="item in epics"
                :key="item.id"
                selectable
                :selected="epic === item.id"
                @update:selected="(on) => (epic = on ? item.id : null)"
            >
                {{ item.label }}
            </PxChip>
            <span class="backlog__spacer" />
            <PxButton
                v-if="canEdit && !whatIf"
                variant="secondary"
                size="sm"
                @click="startDraft"
            >
                <template #icon>
                    <FlaskConical
                        :size="16"
                        :stroke-width="2"
                        aria-hidden="true"
                    />
                </template>
                Что если
            </PxButton>
        </div>

        <div
            v-if="whatIf"
            class="backlog__draft"
            role="region"
            aria-label="Черновик «Что если»"
        >
            <FlaskConical
                class="backlog__draft-icon"
                :size="20"
                :stroke-width="1.8"
                aria-hidden="true"
            />
            <span class="backlog__draft-text">
                <strong>Черновик «Что если».</strong>
                Оценки, формула и ёмкость меняются только здесь — в файлы ничего не пишется, пока не
                нажмёте «Применить». Изменений: {{ changes }}.
            </span>
            <form
                v-if="backlog.sprint"
                class="backlog__draft-capacity"
                @submit.prevent="submitCapacity"
            >
                <PxInput
                    v-model="draftCapacity"
                    size="sm"
                    label="Ёмкость спринта, SP"
                    @focusout="submitCapacity"
                />
            </form>
            <div class="backlog__draft-actions">
                <PxButton
                    size="sm"
                    :disabled="changes === 0"
                    @click="emit('applyWhatIf')"
                >
                    Применить
                </PxButton>
                <PxButton
                    size="sm"
                    variant="ghost"
                    @click="emit('resetWhatIf')"
                >
                    Сбросить
                </PxButton>
            </div>
        </div>

        <PxBanner
            v-for="warning in warnings"
            :key="warning"
            tone="warning"
        >
            {{ warning }}
        </PxBanner>

        <div class="backlog__body">
            <section
                class="backlog__table-card"
                aria-label="Очередь задач"
            >
                <template v-if="view === 'matrix'">
                    <ValueEffortMatrix
                        v-if="axes && points.length > 0"
                        :points="
                            points.filter(
                                (p) =>
                                    epic === null ||
                                    backlog.rows.find((r) => r.path === p.path)?.epic === epic,
                            )
                        "
                        :axes="axes"
                        :can-edit="canEdit"
                        @move="(path, values) => emit('values', path, values)"
                        @open="(path) => emit('open', path)"
                    />
                    <p
                        v-else
                        class="backlog__empty"
                    >
                        {{
                            axes
                                ? 'Нет задач со всеми оценками для матрицы — заполните их в таблице.'
                                : 'Матрица «Ценность × усилия» есть для RICE и WSJF.'
                        }}
                    </p>
                </template>
                <div
                    v-else
                    class="backlog__scroll"
                >
                    <table class="backlog__table">
                        <thead>
                            <tr>
                                <th
                                    scope="col"
                                    class="backlog__place"
                                >
                                    #
                                </th>
                                <th
                                    scope="col"
                                    class="backlog__task-head"
                                >
                                    Задача
                                </th>
                                <th
                                    v-for="field in columns"
                                    :key="field.id"
                                    scope="col"
                                    class="backlog__num"
                                >
                                    {{ field.label }}
                                </th>
                                <th
                                    scope="col"
                                    class="backlog__num"
                                >
                                    Балл
                                </th>
                                <th
                                    scope="col"
                                    class="backlog__num"
                                >
                                    SP
                                </th>
                                <th
                                    v-if="canAct"
                                    scope="col"
                                    class="backlog__actions"
                                >
                                    <span class="backlog__hidden">Закрепление</span>
                                </th>
                            </tr>
                        </thead>
                        <tbody>
                            <template
                                v-for="{ row, index } in shown"
                                :key="row.path"
                            >
                                <tr
                                    v-if="boundaryBefore === row.path"
                                    class="backlog__boundary"
                                >
                                    <td :colspan="columns.length + (canAct ? 5 : 4)">
                                        <div class="backlog__boundary-line">
                                            <span>Граница спринта {{ backlog.sprint?.id }}</span>
                                            <span
                                                class="backlog__dash"
                                                aria-hidden="true"
                                            />
                                            <span>
                                                {{ backlog.sprint?.used }} из
                                                {{ backlog.sprint?.capacity }} SP
                                            </span>
                                        </div>
                                    </td>
                                </tr>
                                <tr class="backlog__row">
                                    <td class="backlog__place">
                                        <Pin
                                            v-if="row.pin"
                                            class="backlog__pin-icon"
                                            :size="16"
                                            :stroke-width="2"
                                            aria-label="Закреплена"
                                        />
                                        <template v-else>{{ row.position }}</template>
                                        <span
                                            v-if="shifts.get(row.path)"
                                            class="backlog__shift"
                                            :class="
                                                (shifts.get(row.path) ?? 0) > 0
                                                    ? 'backlog__shift--up'
                                                    : 'backlog__shift--down'
                                            "
                                            :aria-label="
                                                (shifts.get(row.path) ?? 0) > 0
                                                    ? `Поднялась на ${shifts.get(row.path)}`
                                                    : `Опустилась на ${-(shifts.get(row.path) ?? 0)}`
                                            "
                                        >
                                            <ArrowUp
                                                v-if="(shifts.get(row.path) ?? 0) > 0"
                                                :size="12"
                                                :stroke-width="2.4"
                                                aria-hidden="true"
                                            />
                                            <ArrowDown
                                                v-else
                                                :size="12"
                                                :stroke-width="2.4"
                                                aria-hidden="true"
                                            />
                                            {{ Math.abs(shifts.get(row.path) ?? 0) }}
                                        </span>
                                    </td>
                                    <td class="backlog__task">
                                        <div class="backlog__task-body">
                                            <button
                                                type="button"
                                                class="backlog__open"
                                                @click="emit('open', row.path)"
                                            >
                                                <span class="backlog__label">{{ row.label }}</span>
                                                <span class="backlog__name">
                                                    {{ row.title || 'Без названия' }}
                                                </span>
                                            </button>
                                            <span
                                                v-if="row.pin"
                                                class="backlog__note"
                                            >
                                                <Pin
                                                    :size="14"
                                                    :stroke-width="1.8"
                                                    aria-hidden="true"
                                                />
                                                Закреплена: {{ row.pin.reason }}
                                            </span>
                                            <span
                                                v-if="row.raisedBy"
                                                class="backlog__note backlog__note--raised"
                                            >
                                                <CircleAlert
                                                    :size="14"
                                                    :stroke-width="1.8"
                                                    aria-hidden="true"
                                                />
                                                Поднята из-за {{ row.raisedBy }}
                                            </span>
                                            <span
                                                v-if="row.after"
                                                class="backlog__note backlog__note--after"
                                            >
                                                <Lock
                                                    :size="14"
                                                    :stroke-width="1.8"
                                                    aria-hidden="true"
                                                />
                                                Идёт после {{ row.after }}
                                            </span>
                                            <span
                                                v-if="row.score === null && !row.pin"
                                                class="backlog__note"
                                            >
                                                Нужна оценка
                                            </span>
                                            <span
                                                v-if="fitNote(row, index)"
                                                class="backlog__note"
                                            >
                                                {{ fitNote(row, index) }}
                                            </span>
                                        </div>
                                    </td>
                                    <td
                                        v-for="field in columns"
                                        :key="field.id"
                                        class="backlog__num backlog__cell"
                                    >
                                        <form
                                            v-if="
                                                editing?.path === row.path &&
                                                editing.field === field.id
                                            "
                                            class="backlog__edit"
                                            @submit.prevent="commit(field)"
                                            @keydown.esc.prevent="cancel"
                                        >
                                            <PxInput
                                                :ref="
                                                    (el) =>
                                                        (inputs[cellKey(row.path, field.id)] =
                                                            el as { focus: () => void } | null)
                                                "
                                                v-model="draft"
                                                size="sm"
                                                :label="`${field.label} — ${row.label}`"
                                                hide-label
                                                :hint="error ? undefined : hint(field)"
                                                :error="error ?? undefined"
                                                @focusout="commit(field)"
                                            />
                                        </form>
                                        <button
                                            v-else-if="canEdit"
                                            type="button"
                                            class="backlog__value"
                                            :aria-label="`${field.label} — ${row.label}: ${row.values[field.id] ? formatScoreValue(field, row.values[field.id]!.value) : 'нет'}. Изменить`"
                                            @click="startEdit(row, field)"
                                        >
                                            <span
                                                v-if="row.values[field.id]?.ai"
                                                class="backlog__ai"
                                                title="Оценку предложил ИИ, ждёт подтверждения"
                                            >
                                                <Sparkles
                                                    :size="14"
                                                    :stroke-width="1.8"
                                                    aria-hidden="true"
                                                />
                                                {{
                                                    formatScoreValue(
                                                        field,
                                                        row.values[field.id]!.value,
                                                    )
                                                }}
                                            </span>
                                            <template v-else-if="row.values[field.id]">
                                                {{
                                                    formatScoreValue(
                                                        field,
                                                        row.values[field.id]!.value,
                                                    )
                                                }}
                                            </template>
                                            <template v-else>—</template>
                                        </button>
                                        <span
                                            v-else-if="row.values[field.id]?.ai"
                                            class="backlog__ai"
                                            title="Оценку предложил ИИ, ждёт подтверждения"
                                        >
                                            <Sparkles
                                                :size="14"
                                                :stroke-width="1.8"
                                                aria-hidden="true"
                                            />
                                            {{
                                                formatScoreValue(field, row.values[field.id]!.value)
                                            }}
                                        </span>
                                        <template v-else-if="row.values[field.id]">
                                            {{
                                                formatScoreValue(field, row.values[field.id]!.value)
                                            }}
                                        </template>
                                        <template v-else>—</template>
                                    </td>
                                    <td class="backlog__num backlog__score">
                                        {{ row.score === null ? '—' : formatScore(row.score) }}
                                    </td>
                                    <td class="backlog__num backlog__sp">
                                        {{ row.estimate ?? '—' }}
                                    </td>
                                    <td
                                        v-if="canAct"
                                        class="backlog__actions"
                                    >
                                        <PxIconButton
                                            v-if="row.pin"
                                            :label="`Открепить ${row.label}`"
                                            @click="emit('unpin', row.path)"
                                        >
                                            <PinOff
                                                :size="16"
                                                :stroke-width="1.8"
                                                aria-hidden="true"
                                            />
                                        </PxIconButton>
                                        <PxIconButton
                                            v-else
                                            :label="`Закрепить ${row.label}`"
                                            @click="startPin(row)"
                                        >
                                            <Pin
                                                :size="16"
                                                :stroke-width="1.8"
                                                aria-hidden="true"
                                            />
                                        </PxIconButton>
                                    </td>
                                </tr>
                            </template>
                            <tr
                                v-if="boundaryBefore === ''"
                                class="backlog__boundary"
                            >
                                <td :colspan="columns.length + (canAct ? 5 : 4)">
                                    <div class="backlog__boundary-line">
                                        <span>Граница спринта {{ backlog.sprint?.id }}</span>
                                        <span
                                            class="backlog__dash"
                                            aria-hidden="true"
                                        />
                                        <span>
                                            {{ backlog.sprint?.used }} из
                                            {{ backlog.sprint?.capacity }} SP
                                        </span>
                                    </div>
                                </td>
                            </tr>
                        </tbody>
                    </table>
                    <p
                        v-if="shown.length === 0"
                        class="backlog__empty"
                    >
                        Открытых задач нет.
                    </p>
                </div>
            </section>

            <aside class="backlog__aside">
                <section class="backlog__card">
                    <h2 class="backlog__card-title">Формула</h2>
                    <div class="backlog__formula">Балл = {{ formula }}</div>
                    <span class="backlog__text">
                        Задача без нужных оценок стоит в конце с меткой «Нужна оценка». Критерии и
                        их допустимые значения — в <code>workspace.yml</code>.
                        <template v-if="!canEdit">
                            Менять оценки и закрепление может лид или администратор.
                        </template>
                    </span>
                    <PxPopover
                        v-if="canEdit"
                        label="Сменить формулу"
                    >
                        <template #default="{ close }">
                            <button
                                v-for="option in others"
                                :key="option.id"
                                type="button"
                                class="backlog__menu-item"
                                @click="
                                    emit('framework', option.id);
                                    close();
                                "
                            >
                                {{ option.label }}
                            </button>
                        </template>
                    </PxPopover>
                </section>
                <section
                    class="backlog__card backlog__card--ai"
                    aria-labelledby="backlog-ai"
                >
                    <div class="backlog__ai-head">
                        <span class="backlog__ai-icon">
                            <Sparkles
                                :size="16"
                                :stroke-width="1.8"
                                aria-hidden="true"
                            />
                        </span>
                        <h2
                            id="backlog-ai"
                            class="backlog__card-title"
                        >
                            {{ aiTitle }}
                        </h2>
                    </div>
                    <span
                        v-if="ai.count > 0"
                        class="backlog__text"
                    >
                        Отмечены в таблице. Агент сравнил задачи с похожими закрытыми и
                        спецификациями. Подтвердите или поправьте значения в ячейках — до этого они
                        помечены как оценки ИИ.
                    </span>
                    <span
                        v-else-if="ai.agents.length > 0"
                        class="backlog__text"
                    >
                        {{ AGENT_LABELS[ai.agent ?? 'claude'] }} оценит задачи без оценок ({{
                            ai.candidates
                        }}): прочитает их, спецификации и похожие закрытые задачи.
                    </span>
                    <span
                        v-if="ai.agents.length === 0"
                        class="backlog__text"
                    >
                        Оценки делает ваш локальный агент — установите Claude Code, Codex CLI или
                        Gemini CLI.
                    </span>
                    <div
                        v-if="canAct"
                        class="backlog__ai-actions"
                    >
                        <PxButton
                            v-if="ai.agents.length > 0"
                            variant="secondary"
                            :disabled="ai.busy || ai.candidates === 0"
                            @click="emit('suggest')"
                        >
                            <template
                                v-if="ai.busy"
                                #icon
                            >
                                <PxSpinner />
                            </template>
                            {{ ai.busy ? 'Агент думает…' : 'Предложить оценки' }}
                        </PxButton>
                        <PxButton
                            v-if="ai.count > 0"
                            variant="secondary"
                            @click="emit('confirmAll')"
                        >
                            Подтвердить все
                        </PxButton>
                        <PxButton
                            v-if="ai.reasons.length > 0"
                            variant="ghost"
                            :aria-expanded="showReasons"
                            @click="showReasons = !showReasons"
                        >
                            Почему так
                        </PxButton>
                    </div>
                    <ul
                        v-if="showReasons && ai.reasons.length > 0"
                        class="backlog__reasons"
                    >
                        <li
                            v-for="item in ai.reasons"
                            :key="item.task"
                        >
                            <strong>{{ item.task }}</strong> — {{ item.reason }}
                            <template v-if="item.similar.length > 0">
                                Похожие: {{ item.similar.join(', ') }}.
                            </template>
                        </li>
                    </ul>
                    <PxPopover
                        v-if="canEdit && ai.agents.length > 1"
                        :label="`Агент: ${AGENT_LABELS[ai.agent ?? 'claude']}`"
                    >
                        <template #default="{ close }">
                            <button
                                v-for="kind in ai.agents"
                                :key="kind"
                                type="button"
                                class="backlog__menu-item"
                                :aria-pressed="kind === ai.agent"
                                @click="
                                    emit('agent', kind);
                                    close();
                                "
                            >
                                {{ AGENT_LABELS[kind] }}
                            </button>
                        </template>
                    </PxPopover>
                </section>
                <section
                    v-if="dependencyNote"
                    class="backlog__card backlog__card--warning"
                >
                    <CircleAlert
                        class="backlog__warning-icon"
                        :size="20"
                        :stroke-width="1.8"
                        aria-hidden="true"
                    />
                    <span class="backlog__warning">
                        <strong class="backlog__warning-title">Зависимости в очереди</strong>
                        <span class="backlog__warning-text">{{ dependencyNote }}</span>
                    </span>
                </section>
            </aside>
        </div>

        <PxModal
            v-model:open="assembling"
            :title="`Собрать спринт ${backlog.sprint?.id ?? ''}`"
        >
            <div class="backlog__form">
                <p class="backlog__text">
                    В спринт войдут задачи выше границы. Те, что уже в спринте, останутся в нём.
                </p>
                <ul class="backlog__assemble">
                    <li
                        v-for="item in toAdd"
                        :key="item.path"
                    >
                        <strong>{{ item.label }}</strong> {{ item.title }} —
                        {{ item.estimate ?? '—' }} SP
                    </li>
                </ul>
            </div>
            <template #footer>
                <PxButton
                    variant="ghost"
                    @click="assembling = false"
                >
                    Отмена
                </PxButton>
                <PxButton @click="submitAssemble">Добавить {{ toAdd.length }}</PxButton>
            </template>
        </PxModal>

        <PxModal
            v-model:open="pinOpen"
            title="Закрепить задачу"
        >
            <form
                id="backlog-pin"
                class="backlog__form"
                @submit.prevent="submitPin"
            >
                <PxInput
                    v-model="reason"
                    label="Причина"
                    placeholder="Срок аудита 15 ноября"
                    :hint="`${pinning?.label ?? ''} встанет над очередью — последней среди закреплённых.`"
                />
            </form>
            <template #footer>
                <PxButton
                    variant="ghost"
                    @click="pinning = null"
                >
                    Отмена
                </PxButton>
                <PxButton
                    type="submit"
                    form="backlog-pin"
                    :disabled="!reason.trim()"
                >
                    Закрепить
                </PxButton>
            </template>
        </PxModal>
    </div>
</template>

<style scoped>
.backlog {
    display: flex;
    flex-direction: column;
    gap: var(--space-24);
}

.backlog__head {
    display: flex;
    flex-wrap: wrap;
    gap: var(--space-16);
    align-items: flex-end;
    justify-content: space-between;
}

.backlog__assemble {
    display: flex;
    flex-direction: column;
    gap: var(--space-8);
    padding-left: var(--space-20);
    margin: 0;
    font: var(--text-small);
    color: var(--text-strong);
}

.backlog__divider {
    width: var(--line);
    height: var(--space-28);
    background: var(--border);
}

.backlog__spacer {
    flex: 1;
}

.backlog__draft {
    display: flex;
    flex-wrap: wrap;
    gap: var(--space-12) var(--space-16);
    align-items: center;
    padding: var(--space-16) var(--space-20);
    background: var(--primary-tint);
    border: var(--line) solid var(--primary-soft);
    border-radius: var(--radius-20);
}

.backlog__draft-icon {
    flex-shrink: 0;
    color: var(--primary);
}

.backlog__draft-text {
    flex: 1 1 var(--search-w);
    font: var(--text-small);
    color: var(--text-strong);
}

.backlog__draft-capacity {
    width: var(--backlog-cell-edit);
}

.backlog__draft-actions {
    display: flex;
    gap: var(--space-8);
}

.backlog__shift {
    display: inline-flex;
    gap: var(--nudge);
    align-items: center;
    margin-left: var(--space-4);
    font: var(--text-caption);
    font-weight: 800;
}

.backlog__shift--up {
    color: var(--success-text);
}

.backlog__shift--down {
    color: var(--danger-text);
}

.backlog__heading {
    display: flex;
    flex-direction: column;
    gap: var(--space-6);
}

.backlog__title {
    margin: 0;
    font: var(--text-page-title);
    color: var(--ink);
    letter-spacing: var(--tracking-page-title);
}

.backlog__subtitle {
    font: var(--text-small);
    color: var(--text-muted);
}

.backlog__filters {
    display: flex;
    flex-wrap: wrap;
    gap: var(--space-12);
    align-items: center;
}

.backlog__body {
    display: flex;
    flex-wrap: wrap;
    gap: var(--space-20);
    align-items: flex-start;
}

.backlog__table-card {
    flex: 999 1 var(--backlog-table-min);
    min-width: 0;
    overflow: hidden;
    background: var(--surface);
    border: var(--line) solid var(--border);
    border-radius: var(--radius-24);
}

.backlog__scroll {
    overflow-x: auto;
}

.backlog__table {
    width: 100%;
    font-variant-numeric: tabular-nums;
    border-collapse: collapse;
}

.backlog__table th {
    padding: var(--space-12) var(--space-14);
    font: var(--text-caption);
    font-weight: 700;
    color: var(--text-muted);
    white-space: nowrap;
    background: var(--surface-subtle-2);
}

.backlog__table td {
    padding: var(--space-12) var(--space-14);
    font: var(--text-body);
    font-weight: 700;
    color: var(--ink);
    white-space: nowrap;
    border-top: var(--line) solid var(--divider);
}

.backlog__table .backlog__place {
    width: var(--space-32);
    font-weight: 800;
    color: var(--text-muted);
    text-align: left;
}

.backlog__pin-icon {
    display: block;
    color: var(--text-muted);
}

.backlog__task-head {
    text-align: left;
}

.backlog__table .backlog__task {
    min-width: var(--backlog-task-min);
    white-space: normal;
}

.backlog__task-body {
    display: flex;
    flex-direction: column;
    gap: var(--space-4);
}

.backlog__open {
    display: flex;
    flex-direction: column;
    gap: var(--space-4);
    align-items: flex-start;
    padding: 0;
    text-align: left;
    cursor: pointer;
    background: transparent;
    border: 0;
}

.backlog__open:focus-visible {
    outline: var(--line-bold) solid var(--primary);
    outline-offset: var(--line-bold);
}

.backlog__label {
    font: var(--text-caption);
    font-weight: 800;
    color: var(--text-muted);
}

.backlog__name {
    font: var(--text-body);
    font-weight: 700;
    color: var(--ink);
}

.backlog__open:hover .backlog__name {
    color: var(--primary);
}

.backlog__note {
    display: flex;
    gap: var(--space-4);
    align-items: center;
    font: var(--text-caption);
    font-weight: 700;
    color: var(--text-muted);
}

.backlog__note--after {
    color: var(--danger-text);
}

.backlog__note--raised {
    color: var(--warning-text);
}

.backlog__table .backlog__num {
    text-align: right;
}

.backlog__table .backlog__score {
    font: var(--text-card-title);
    font-weight: 800;
}

.backlog__table .backlog__sp {
    color: var(--text-2);
}

.backlog__value {
    min-width: var(--control-sm);
    min-height: var(--control-sm);
    padding: var(--space-4) var(--space-6);
    font: inherit;
    color: inherit;
    text-align: right;
    cursor: pointer;
    background: transparent;
    border: var(--line) dashed transparent;
    border-radius: var(--radius-8);
}

.backlog__value:hover,
.backlog__value:focus-visible {
    border-color: var(--primary-muted);
    outline: none;
}

.backlog__edit {
    width: var(--backlog-cell-edit);
    margin-left: auto;
    white-space: normal;
}

.backlog__ai {
    display: inline-flex;
    gap: var(--space-4);
    align-items: center;
    padding: var(--space-4) var(--space-8);
    color: var(--primary-hover);
    background: var(--primary-tint);
    border-radius: var(--radius-8);
}

.backlog__actions {
    width: var(--control-sm);
}

.backlog__hidden {
    position: absolute;
    width: var(--line);
    height: var(--line);
    overflow: hidden;
    clip-path: inset(50%);
}

.backlog__table .backlog__boundary td {
    padding: 0;
}

.backlog__boundary-line {
    display: flex;
    gap: var(--space-12);
    align-items: center;
    padding: var(--space-10) var(--space-14);
    font: var(--text-caption);
    font-weight: 800;
    color: var(--primary-hover);
    background: var(--primary-soft);
}

.backlog__dash {
    flex: 1;
    height: 0;
    border-top: var(--line-bold) dashed var(--primary-muted);
}

.backlog__empty {
    padding: var(--space-24);
    margin: 0;
    font: var(--text-small);
    color: var(--text-muted);
    text-align: center;
}

.backlog__aside {
    display: flex;
    flex: 1 1 var(--doc-panel);
    flex-direction: column;
    gap: var(--space-20);
    max-width: var(--doc-panel);
}

.backlog__card {
    display: flex;
    flex-direction: column;
    gap: var(--space-14);
    padding: var(--space-24);
    background: var(--surface);
    border: var(--line) solid var(--border);
    border-radius: var(--radius-24);
}

.backlog__card-title {
    margin: 0;
    font: var(--text-card-title);
    color: var(--ink);
    letter-spacing: var(--tracking-card-title);
}

.backlog__formula {
    padding: var(--space-14) var(--space-16);
    font: var(--text-body);
    font-weight: 700;
    color: var(--ink);
    background: var(--surface-subtle);
    border-radius: var(--radius-16);
}

.backlog__text {
    font: var(--text-small);
    color: var(--text-2);
}

.backlog__menu-item {
    padding: var(--space-8) var(--space-10);
    font: var(--text-small);
    font-weight: 600;
    color: var(--text-strong);
    text-align: left;
    cursor: pointer;
    background: transparent;
    border: 0;
    border-radius: var(--radius-8);
}

.backlog__menu-item:hover,
.backlog__menu-item:focus-visible {
    background: var(--surface-subtle);
}

.backlog__card--ai {
    gap: var(--space-12);
    background: var(--primary-tint);
    border-color: var(--primary-soft);
}

.backlog__ai-head {
    display: flex;
    gap: var(--space-10);
    align-items: center;
}

.backlog__ai-icon {
    display: inline-flex;
    flex-shrink: 0;
    align-items: center;
    justify-content: center;
    width: var(--space-32);
    height: var(--space-32);
    color: var(--on-primary);
    background: var(--primary);
    border-radius: var(--radius-pill);
}

.backlog__ai-actions {
    display: flex;
    flex-wrap: wrap;
    gap: var(--space-8);
}

.backlog__reasons {
    display: flex;
    flex-direction: column;
    gap: var(--space-8);
    padding-left: var(--space-20);
    margin: 0;
    font: var(--text-small);
    color: var(--text-2);
}

.backlog__card--warning {
    flex-direction: row;
    gap: var(--space-12);
    align-items: flex-start;
    padding: var(--space-20) var(--space-24);
    border-color: var(--warning-border);
}

.backlog__warning-icon {
    flex-shrink: 0;
    color: var(--warning-icon);
}

.backlog__warning {
    display: flex;
    flex-direction: column;
    gap: var(--space-4);
}

.backlog__warning-title {
    font: var(--text-body);
    font-weight: 800;
    color: var(--warning-dark);
}

.backlog__warning-text {
    font: var(--text-small);
    color: var(--warning-text);
}

.backlog__form {
    display: flex;
    flex-direction: column;
    gap: var(--space-12);
}
</style>
