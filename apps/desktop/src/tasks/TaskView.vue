<script setup lang="ts">
import {
    type LinkOption,
    type MemberOption,
    plural,
    type StatusInfo,
    type StatusStep,
    TASK_TYPE_LABELS,
    type TaskCard,
} from '@pixo/core';
import {
    Bot,
    Check,
    ChevronLeft,
    Clock,
    CornerDownRight,
    FileCode,
    FileText,
    GitBranch,
    GitPullRequest,
    Lock,
    Pencil,
} from 'lucide-vue-next';
import { computed, ref } from 'vue';

import { PxAvatar, PxBadge, PxButton, PxCard, PxPopover, PxSpinner } from '../ui';
import CommentEditor from './CommentEditor.vue';
import RichText from './RichText.vue';
import type { ActivityView, TaskCodeView } from './types';

const {
    card,
    label,
    status,
    steps,
    criteria,
    sprintDaysLeft,
    due,
    epic,
    documents,
    blockers,
    activity,
    linkLabel,
    members = [],
    links = [],
    back = null,
    agents = [],
    agentRunning = null,
    code = null,
    taskOptions = [],
    epics = [],
    sprints = [],
} = defineProps<{
    card: TaskCard;
    label: string;
    status: StatusInfo;
    steps: StatusStep[];
    criteria: { done: number; total: number };
    sprintDaysLeft: number | null;
    due: string | null;
    epic: string | null;
    documents: { target: string; path: string; label: string }[];
    blockers: { id: string; path: string | null; title: string; status: StatusInfo }[];
    activity: ActivityView[];
    linkLabel: (target: string) => string;
    members?: readonly MemberOption[];
    links?: readonly LinkOption[];
    // Ссылка назад над карточкой: «Доска», если открыли с доски.
    back?: string | null;
    // Агенты пространства для запуска на задаче (P-33) и тот, что сейчас работает.
    agents?: readonly { name: string; label: string }[];
    agentRunning?: string | null;
    // Код задачи (P-37): последний MR и команда для ветки.
    code?: TaskCodeView | null;
    // Для правки свойств: задачи (родитель/блокер), эпики и спринты пространства.
    taskOptions?: readonly { id: string; path: string; label: string }[];
    epics?: readonly string[];
    sprints?: readonly { id: string; label: string }[];
}>();

const emit = defineEmits<{
    status: [status: string];
    toggle: [index: number];
    comment: [body: string, replyTo?: string];
    edit: [path: string, body: string];
    editTask: [title: string, description: string];
    editProps: [props: {
        type?: string;
        assignee?: string | null;
        epic?: string | null;
        parent?: string | null;
        sprint?: string | null;
        estimate?: number | null;
        due?: string | null;
        blockedBy?: string[] | null;
        tags?: string[] | null;
    }];
    remove: [path: string];
    open: [path: string];
    openLink: [target: string];
    source: [];
    back: [];
    agent: [name: string];
    branch: [command: string];
}>();

const draft = ref('');
function send(body: string): void {
    emit('comment', body);
    draft.value = '';
}

// Ответ, правка и удаление — по одному комментарию за раз.
const replying = ref<string | null>(null);
const replyText = ref('');
const editing = ref<string | null>(null);
const editText = ref('');
const confirming = ref<string | null>(null);

function startReply(stem: string): void {
    editing.value = null;
    replying.value = stem;
    replyText.value = '';
}

function sendReply(stem: string, body: string): void {
    emit('comment', body, stem);
    replying.value = null;
}

function startEdit(path: string, body: string): void {
    replying.value = null;
    editing.value = path;
    editText.value = body;
}

function saveEdit(path: string, body: string): void {
    emit('edit', path, body);
    editing.value = null;
}

function remove(path: string): void {
    emit('remove', path);
    confirming.value = null;
}

function sprintText(days: number): string {
    return days === 0
        ? 'Спринт: последний день'
        : `Спринт: ещё ${days} ${plural(days, 'день', 'дня', 'дней')}`;
}

// Правка названия и описания задачи (этап 2, по итогам пилота): одна форма на всё.
const editingTask = ref(false);
const titleDraft = ref('');
const descriptionDraft = ref('');

function startEditTask(): void {
    titleDraft.value = card.title ?? '';
    descriptionDraft.value = card.description ?? '';
    editingTask.value = true;
}

function saveTask(): void {
    emit('editTask', titleDraft.value, descriptionDraft.value);
    editingTask.value = false;
}

// Правка свойств (этап 2): одна форма на все поля панели «Свойства».
const editingProps = ref(false);
const propsDraft = ref<{
    type: string;
    assignee: string;
    epic: string;
    parent: string;
    sprint: string;
    estimate: string;
    due: string;
    tags: string;
    blockedBy: string[];
}>({ type: '', assignee: '', epic: '', parent: '', sprint: '', estimate: '', due: '', tags: '', blockedBy: [] });

function startEditProps(): void {
    propsDraft.value = {
        type: card.type,
        assignee: card.assignee ?? '',
        epic: card.epic ?? '',
        parent: card.parent ?? '',
        sprint: card.sprint ?? '',
        estimate: card.estimate === null ? '' : String(card.estimate),
        due: card.due ?? '',
        tags: card.tags.join(', '),
        blockedBy: [...card.blockedBy],
    };
    editingProps.value = true;
}

function toggleBlockerDraft(id: string): void {
    const list = propsDraft.value.blockedBy;
    propsDraft.value.blockedBy = list.includes(id)
        ? list.filter((item) => item !== id)
        : [...list, id];
}

function saveProps(): void {
    const estimate = propsDraft.value.estimate.trim();
    emit('editProps', {
        type: propsDraft.value.type,
        assignee: propsDraft.value.assignee || null,
        epic: propsDraft.value.epic || null,
        parent: propsDraft.value.parent || null,
        sprint: propsDraft.value.sprint || null,
        estimate: estimate === '' ? null : Number(estimate),
        due: propsDraft.value.due || null,
        blockedBy: propsDraft.value.blockedBy,
        tags: propsDraft.value.tags
            .split(',')
            .map((tag) => tag.trim())
            .filter((tag) => tag !== ''),
    });
    editingProps.value = false;
}

/** Родитель текущей задачи: карточка, если она в пространстве. */
const parentCard = computed(() =>
    card.parent ? taskOptions.find((option) => option.id === card.parent) ?? null : null,
);
</script>

<template>
    <div class="task-view">
        <button
            v-if="back"
            type="button"
            class="task-view__back"
            @click="emit('back')"
        >
            <ChevronLeft
                :size="16"
                :stroke-width="1.8"
                aria-hidden="true"
            />
            {{ back }}
        </button>
        <div class="task-view__main">
            <PxCard class="task-view__section">
                <div class="task-view__meta">
                    <span class="task-view__id">{{ label }}</span>
                    <span class="task-view__type">{{
                        TASK_TYPE_LABELS[card.type] ?? card.type
                    }}</span>
                    <PxBadge :tone="status.tone">{{ status.label }}</PxBadge>
                    <span
                        v-if="agentRunning"
                        class="task-view__agent-running"
                        role="status"
                    >
                        <PxSpinner />
                        {{ agentRunning }} работает…
                    </span>
                    <PxPopover
                        v-else-if="agents.length > 0"
                        class="task-view__agents"
                        label="Агент"
                        align="end"
                    >
                        <template #icon>
                            <Bot
                                :size="16"
                                :stroke-width="1.8"
                                aria-hidden="true"
                            />
                        </template>
                        <template #default="{ close }">
                            <span class="task-view__menu-title">Запустить на задаче</span>
                            <button
                                v-for="agent in agents"
                                :key="agent.name"
                                type="button"
                                class="task-view__menu-item"
                                @click="
                                    emit('agent', agent.name);
                                    close();
                                "
                            >
                                {{ agent.label }}
                            </button>
                        </template>
                    </PxPopover>
                    <PxButton
                        class="task-view__source"
                        :class="{ 'task-view__source--after': agentRunning || agents.length > 0 }"
                        variant="ghost"
                        size="sm"
                        @click="emit('source')"
                    >
                        <template #icon>
                            <FileCode
                                :size="16"
                                :stroke-width="1.8"
                                aria-hidden="true"
                            />
                        </template>
                        Markdown
                    </PxButton>
                </div>
                <template v-if="editingTask">
                    <form
                        class="task-view__edit"
                        @submit.prevent="saveTask"
                    >
                        <label
                            class="task-view__edit-label"
                            for="task-title"
                        >Название</label>
                        <input
                            id="task-title"
                            v-model="titleDraft"
                            class="task-view__edit-title"
                            type="text"
                            required
                        />
                        <label
                            class="task-view__edit-label"
                            for="task-description"
                        >Описание</label>
                        <textarea
                            id="task-description"
                            v-model="descriptionDraft"
                            class="task-view__edit-description"
                            rows="6"
                            placeholder="Что сделать и почему; ссылки на документы в двойных скобках [[…]]"
                        />
                        <div class="task-view__edit-actions">
                            <PxButton
                                type="submit"
                                size="sm"
                            >
                                Сохранить
                            </PxButton>
                            <PxButton
                                variant="ghost"
                                size="sm"
                                @click="editingTask = false"
                            >
                                Отмена
                            </PxButton>
                        </div>
                    </form>
                </template>
                <template v-else>
                    <div class="task-view__title-row">
                        <h1 class="task-view__title">
                            {{ card.title || 'Без названия' }}
                        </h1>
                        <button
                            type="button"
                            class="task-view__edit-button"
                            aria-label="Изменить название и описание"
                            title="Изменить название и описание"
                            @click="startEditTask"
                        >
                            <Pencil
                                :size="16"
                                :stroke-width="1.8"
                                aria-hidden="true"
                            />
                            Изменить
                        </button>
                    </div>
                </template>
                <ol
                    class="task-view__steps"
                    aria-label="Статус задачи"
                >
                    <li
                        v-for="(step, index) in steps"
                        :key="step.id"
                        class="task-view__step"
                        :class="`task-view__step--${step.state}`"
                    >
                        <span
                            v-if="index > 0"
                            class="task-view__step-line"
                            aria-hidden="true"
                        />
                        <button
                            type="button"
                            class="task-view__step-button"
                            :aria-current="step.state === 'current' ? 'step' : undefined"
                            :disabled="!step.allowed"
                            :title="
                                step.allowed || step.state === 'current'
                                    ? undefined
                                    : 'Переход запрещён правилами пространства'
                            "
                            @click="emit('status', step.id)"
                        >
                            <span
                                class="task-view__step-dot"
                                aria-hidden="true"
                            >
                                <Check
                                    v-if="step.state === 'done'"
                                    :size="16"
                                    :stroke-width="3"
                                />
                                <template v-else>{{ index + 1 }}</template>
                            </span>
                            {{ step.label }}
                        </button>
                    </li>
                </ol>
                <div class="task-view__facts">
                    <span
                        v-if="criteria.total > 0"
                        class="task-view__fact"
                    >
                        <Check
                            :size="16"
                            :stroke-width="1.8"
                            aria-hidden="true"
                        />
                        Критерии: {{ criteria.done }} из {{ criteria.total }}
                    </span>
                    <span
                        v-if="sprintDaysLeft !== null"
                        class="task-view__fact"
                    >
                        <Clock
                            :size="16"
                            :stroke-width="1.8"
                            aria-hidden="true"
                        />
                        {{ sprintText(sprintDaysLeft) }}
                    </span>
                    <a
                        v-if="code?.chip"
                        class="task-view__fact task-view__fact--link"
                        :href="code.chip.url ?? undefined"
                        target="_blank"
                        rel="noreferrer"
                    >
                        <GitPullRequest
                            :size="16"
                            :stroke-width="1.8"
                            aria-hidden="true"
                        />
                        {{ code.chip.text }}
                    </a>
                    <button
                        v-if="code"
                        type="button"
                        class="task-view__fact task-view__fact--button"
                        :title="code.branch"
                        @click="emit('branch', code.branch)"
                    >
                        <GitBranch
                            :size="16"
                            :stroke-width="1.8"
                            aria-hidden="true"
                        />
                        Создать ветку
                    </button>
                </div>
            </PxCard>

            <PxCard
                v-if="!editingTask"
                class="task-view__section"
            >
                <h2 class="task-view__h2">Описание</h2>
                <p
                    v-if="card.description"
                    class="task-view__text"
                >
                    <RichText
                        :text="card.description"
                        :link-label="linkLabel"
                        @open-link="(target) => emit('openLink', target)"
                    />
                </p>
                <p
                    v-else
                    class="task-view__empty"
                >
                    Описания пока нет.
                </p>
                <template v-if="card.criteria.length > 0">
                    <h3 class="task-view__h3">Критерии приёмки</h3>
                    <div class="task-view__criteria">
                        <label
                            v-for="(item, index) in card.criteria"
                            :key="index"
                            class="task-view__criterion"
                        >
                            <input
                                type="checkbox"
                                class="task-view__checkbox"
                                :checked="item.done"
                                @change="emit('toggle', index)"
                            />
                            {{ item.text }}
                        </label>
                    </div>
                </template>
                <template v-if="documents.length > 0">
                    <h3 class="task-view__h3">Документы</h3>
                    <div class="task-view__docs">
                        <button
                            v-for="doc in documents"
                            :key="doc.path"
                            type="button"
                            class="task-view__doc"
                            @click="emit('open', doc.path)"
                        >
                            <FileText
                                :size="16"
                                :stroke-width="1.8"
                                aria-hidden="true"
                            />
                            {{ doc.label }}
                        </button>
                    </div>
                </template>
            </PxCard>

            <PxCard class="task-view__section">
                <h2 class="task-view__h2">Активность</h2>
                <ul
                    v-if="activity.length > 0"
                    class="task-view__feed"
                    aria-label="Лента активности"
                >
                    <li
                        v-for="item in activity"
                        :key="item.key"
                        class="task-view__event"
                    >
                        <PxAvatar
                            :name="item.name"
                            :kind="item.agent ? 'agent' : 'person'"
                        />
                        <div class="task-view__event-body">
                            <span class="task-view__event-head">
                                {{ item.name }}
                                <span class="task-view__event-time">
                                    · {{ item.when
                                    }}<template v-if="item.comment?.edited"> · изменён</template>
                                </span>
                            </span>
                            <span
                                v-if="item.comment?.replyTo"
                                class="task-view__reply-to"
                            >
                                <CornerDownRight
                                    :size="14"
                                    :stroke-width="1.8"
                                    aria-hidden="true"
                                />
                                в ответ {{ item.comment.replyTo }}
                            </span>
                            <template v-if="item.comment">
                                <CommentEditor
                                    v-if="editing === item.comment.path"
                                    v-model="editText"
                                    label="Изменить комментарий"
                                    submit-label="Сохранить"
                                    hide-label
                                    cancelable
                                    :members="members"
                                    :links="links"
                                    @submit="(body) => saveEdit(item.comment!.path, body)"
                                    @cancel="editing = null"
                                />
                                <div
                                    v-else
                                    class="task-view__bubble"
                                    :class="{ 'task-view__bubble--agent': item.agent }"
                                >
                                    <RichText
                                        :text="item.text"
                                        :link-label="linkLabel"
                                        @open-link="(target) => emit('openLink', target)"
                                    />
                                </div>
                                <div
                                    v-if="confirming === item.comment.path"
                                    class="task-view__confirm"
                                    role="group"
                                    aria-label="Удалить комментарий?"
                                >
                                    Удалить комментарий?
                                    <PxButton
                                        variant="danger"
                                        size="sm"
                                        @click="remove(item.comment.path)"
                                    >
                                        Удалить
                                    </PxButton>
                                    <PxButton
                                        variant="ghost"
                                        size="sm"
                                        @click="confirming = null"
                                    >
                                        Отмена
                                    </PxButton>
                                </div>
                                <div
                                    v-else-if="editing !== item.comment.path"
                                    class="task-view__comment-actions"
                                >
                                    <button
                                        type="button"
                                        class="task-view__action"
                                        @click="startReply(item.comment.stem)"
                                    >
                                        Ответить
                                    </button>
                                    <template v-if="item.comment.canManage">
                                        <button
                                            type="button"
                                            class="task-view__action"
                                            @click="startEdit(item.comment.path, item.comment.body)"
                                        >
                                            Изменить
                                        </button>
                                        <button
                                            type="button"
                                            class="task-view__action"
                                            @click="confirming = item.comment.path"
                                        >
                                            Удалить
                                        </button>
                                    </template>
                                </div>
                                <CommentEditor
                                    v-if="replying === item.comment.stem"
                                    v-model="replyText"
                                    :label="`Ответ ${item.name}`"
                                    submit-label="Ответить"
                                    hide-label
                                    cancelable
                                    :members="members"
                                    :links="links"
                                    @submit="(body) => sendReply(item.comment!.stem, body)"
                                    @cancel="replying = null"
                                />
                            </template>
                            <a
                                v-else-if="item.kind === 'code' && item.url"
                                class="task-view__change task-view__change--code"
                                :href="item.url"
                                target="_blank"
                                rel="noreferrer"
                            >
                                {{ item.text }}
                            </a>
                            <span
                                v-else
                                class="task-view__change"
                            >
                                {{ item.text }}
                            </span>
                        </div>
                    </li>
                </ul>
                <CommentEditor
                    v-model="draft"
                    label="Комментарий"
                    submit-label="Отправить комментарий"
                    :members="members"
                    :links="links"
                    @submit="send"
                />
            </PxCard>
        </div>

        <aside
            class="task-view__aside"
            aria-label="Свойства задачи"
        >
            <PxCard class="task-view__props">
                <div class="task-view__props-head">
                    <h2 class="task-view__h4">Свойства</h2>
                    <button
                        v-if="!editingProps"
                        type="button"
                        class="task-view__edit-button"
                        @click="startEditProps"
                    >
                        <Pencil
                            :size="14"
                            :stroke-width="1.8"
                            aria-hidden="true"
                        />
                        Изменить
                    </button>
                </div>
                <form
                    v-if="editingProps"
                    class="task-view__props-form"
                    @submit.prevent="saveProps"
                >
                    <label class="task-view__field">
                        Тип
                        <select
                            v-model="propsDraft.type"
                            class="task-view__field-input"
                        >
                            <option value="feature">фича</option>
                            <option value="bug">баг</option>
                            <option value="chore">техдолг</option>
                        </select>
                    </label>
                    <label class="task-view__field">
                        Исполнитель
                        <select
                            v-model="propsDraft.assignee"
                            class="task-view__field-input"
                        >
                            <option value="">—</option>
                            <option
                                v-for="member in members"
                                :key="member.login"
                                :value="member.login"
                            >
                                {{ member.login }}
                            </option>
                        </select>
                    </label>
                    <label class="task-view__field">
                        Эпик
                        <select
                            v-model="propsDraft.epic"
                            class="task-view__field-input"
                        >
                            <option value="">—</option>
                            <option
                                v-for="option in epics"
                                :key="option"
                                :value="option"
                            >
                                {{ option }}
                            </option>
                            <option
                                v-if="propsDraft.epic && !epics.includes(propsDraft.epic)"
                                :value="propsDraft.epic"
                            >
                                {{ propsDraft.epic }}
                            </option>
                        </select>
                    </label>
                    <label class="task-view__field">
                        Часть задачи (подзадача)
                        <select
                            v-model="propsDraft.parent"
                            class="task-view__field-input"
                        >
                            <option value="">— самостоятельная</option>
                            <option
                                v-for="option in taskOptions"
                                :key="option.id"
                                :value="option.id"
                            >
                                {{ option.label }}
                            </option>
                        </select>
                    </label>
                    <label class="task-view__field">
                        Спринт
                        <select
                            v-model="propsDraft.sprint"
                            class="task-view__field-input"
                        >
                            <option value="">—</option>
                            <option
                                v-for="option in sprints"
                                :key="option.id"
                                :value="option.id"
                            >
                                {{ option.label }}
                            </option>
                            <option
                                v-if="propsDraft.sprint && !sprints.some((s) => s.id === propsDraft.sprint)"
                                :value="propsDraft.sprint"
                            >
                                {{ propsDraft.sprint }}
                            </option>
                        </select>
                    </label>
                    <label class="task-view__field">
                        Оценка (SP)
                        <input
                            v-model="propsDraft.estimate"
                            class="task-view__field-input"
                            type="number"
                            min="0"
                            step="1"
                        />
                    </label>
                    <label class="task-view__field">
                        Срок
                        <input
                            v-model="propsDraft.due"
                            class="task-view__field-input"
                            type="date"
                        />
                    </label>
                    <label class="task-view__field">
                        Теги (через запятую)
                        <input
                            v-model="propsDraft.tags"
                            class="task-view__field-input"
                            type="text"
                            placeholder="выплаты, срочно"
                        />
                    </label>
                    <fieldset
                        v-if="taskOptions.length > 0"
                        class="task-view__field"
                    >
                        <legend>Блокируется задачами</legend>
                        <label
                            v-for="option in taskOptions"
                            :key="option.id"
                            class="task-view__field-check"
                        >
                            <input
                                type="checkbox"
                                :checked="propsDraft.blockedBy.includes(option.id)"
                                @change="toggleBlockerDraft(option.id)"
                            />
                            {{ option.label }}
                        </label>
                    </fieldset>
                    <div class="task-view__edit-actions">
                        <PxButton
                            type="submit"
                            size="sm"
                        >
                            Сохранить
                        </PxButton>
                        <PxButton
                            variant="ghost"
                            size="sm"
                            @click="editingProps = false"
                        >
                            Отмена
                        </PxButton>
                    </div>
                </form>
                <dl
                    v-else
                    class="task-view__list"
                >
                    <div class="task-view__prop">
                        <dt>Тип</dt>
                        <dd>{{ TASK_TYPE_LABELS[card.type] ?? card.type }}</dd>
                    </div>
                    <div class="task-view__prop">
                        <dt>Исполнитель</dt>
                        <dd>
                            <template v-if="card.assignee">
                                <PxAvatar
                                    :name="card.assignee"
                                    size="sm"
                                />
                                {{ card.assignee }}
                            </template>
                            <template v-else>—</template>
                        </dd>
                    </div>
                    <div class="task-view__prop">
                        <dt>Эпик</dt>
                        <dd>{{ epic ?? '—' }}</dd>
                    </div>
                    <div class="task-view__prop">
                        <dt>Часть задачи</dt>
                        <dd>
                            <button
                                v-if="parentCard"
                                type="button"
                                class="task-view__parent-link"
                                @click="emit('open', parentCard.path)"
                            >
                                {{ parentCard.label }}
                            </button>
                            <template v-else>—</template>
                        </dd>
                    </div>
                    <div class="task-view__prop">
                        <dt>Спринт</dt>
                        <dd>{{ card.sprint ?? '—' }}</dd>
                    </div>
                    <div class="task-view__prop">
                        <dt>Оценка</dt>
                        <dd>{{ card.estimate === null ? '—' : `${card.estimate} SP` }}</dd>
                    </div>
                    <div class="task-view__prop">
                        <dt>Срок</dt>
                        <dd>{{ due ?? '—' }}</dd>
                    </div>
                </dl>
            </PxCard>
            <PxCard
                v-if="blockers.length > 0"
                class="task-view__section task-view__blockers"
            >
                <h2 class="task-view__h4">
                    <Lock
                        class="task-view__lock"
                        :size="18"
                        :stroke-width="2"
                        aria-hidden="true"
                    />
                    Блокируется
                </h2>
                <button
                    v-for="blocker in blockers"
                    :key="blocker.id"
                    type="button"
                    class="task-view__blocker"
                    :disabled="blocker.path === null"
                    @click="blocker.path && emit('open', blocker.path)"
                >
                    <span class="task-view__blocker-text">
                        <span class="task-view__id">{{ blocker.id }}</span>
                        <span class="task-view__blocker-title">
                            {{ blocker.title || 'Задача не найдена' }}
                        </span>
                    </span>
                    <PxBadge
                        v-if="blocker.path"
                        :tone="blocker.status.tone"
                    >
                        {{ blocker.status.label }}
                    </PxBadge>
                </button>
            </PxCard>
        </aside>
    </div>
</template>

<style scoped>
.task-view {
    display: flex;
    flex-wrap: wrap;
    gap: var(--space-20);
    align-items: flex-start;
}

.task-view__back {
    display: inline-flex;
    flex: 0 0 100%;
    gap: var(--space-6);
    align-items: center;
    max-width: max-content;
    padding: 0;
    font: var(--text-small);
    font-weight: 700;
    color: var(--primary);
    cursor: pointer;
    background: transparent;
    border: 0;
}

.task-view__back:hover {
    color: var(--primary-hover);
}

.task-view__main {
    display: flex;
    flex: 999 1 var(--task-main-min);
    flex-direction: column;
    gap: var(--space-20);
    min-width: 0;
}

.task-view__aside {
    display: flex;
    flex: 1 1 var(--task-aside-min);
    flex-direction: column;
    gap: var(--space-20);
    min-width: 0;
    max-width: var(--task-aside);
}

.task-view__section {
    display: flex;
    flex-direction: column;
    gap: var(--space-20);
}

.task-view__meta {
    display: flex;
    flex-wrap: wrap;
    gap: var(--space-12);
    align-items: center;
}

.task-view__source {
    margin-left: auto;
}

.task-view__agents,
.task-view__agent-running {
    margin-left: auto;
}

.task-view__source--after {
    margin-left: 0;
}

.task-view__agent-running {
    display: inline-flex;
    gap: var(--space-8);
    align-items: center;
    font: var(--text-small);
    color: var(--text-2);
}

.task-view__menu-title {
    padding: var(--space-4) var(--space-10);
    font: var(--text-overline);
    color: var(--text-muted);
    letter-spacing: var(--tracking-overline);
    text-transform: uppercase;
}

.task-view__menu-item {
    display: flex;
    align-items: center;
    min-height: var(--control-sm);
    padding: var(--space-6) var(--space-10);
    font: var(--text-small);
    color: var(--text-strong);
    text-align: left;
    cursor: pointer;
    background: none;
    border: 0;
    border-radius: var(--radius-8);
}

.task-view__menu-item:hover,
.task-view__menu-item:focus-visible {
    background: var(--surface-subtle);
}

.task-view__id {
    font: var(--text-tag);
    font-weight: 800;
    color: var(--text-muted);
}

.task-view__type {
    padding: var(--space-4) var(--space-8);
    font: var(--text-caption);
    font-weight: 700;
    color: var(--text-2);
    background: var(--bg-page);
    border-radius: var(--radius-8);
}

.task-view__title-row {
    display: flex;
    gap: var(--space-12);
    align-items: baseline;
}

.task-view__title {
    margin: 0;
    font: var(--text-detail-title);
    color: var(--ink);
    letter-spacing: var(--tracking-detail-title);
}

.task-view__edit-button {
    display: inline-flex;
    gap: var(--space-4);
    align-items: center;
    padding: 0;
    font: var(--text-caption);
    font-weight: 700;
    color: var(--text-muted);
    cursor: pointer;
    background: transparent;
    border: 0;
}

.task-view__edit-button:hover,
.task-view__edit-button:focus-visible {
    color: var(--primary);
}

.task-view__edit {
    display: flex;
    flex-direction: column;
    gap: var(--space-8);
}

.task-view__edit-label {
    font: var(--text-small);
    font-weight: 600;
    color: var(--text-muted);
}

.task-view__edit-title,
.task-view__edit-description {
    padding: var(--space-10) var(--space-12);
    font: var(--text-body);
    color: var(--ink);
    background: var(--surface);
    border: var(--line) solid var(--border);
    border-radius: var(--radius-12);
}

.task-view__edit-description {
    resize: vertical;
    font-family: inherit;
}

.task-view__edit-title:focus,
.task-view__edit-description:focus {
    border-color: var(--primary);
    outline: none;
}

.task-view__edit-actions {
    display: flex;
    gap: var(--space-12);
}

.task-view__steps {
    display: flex;
    flex-wrap: wrap;
    gap: var(--space-12);
    align-items: center;
    padding: 0;
    margin: 0;
    list-style: none;
}

.task-view__step {
    display: flex;
    flex: 0 1 auto;
    gap: var(--space-12);
    align-items: center;
}

.task-view__step:not(:first-child) {
    flex: 1 1 auto;
}

.task-view__step-line {
    flex: 1 1 var(--space-24);
    min-width: var(--space-16);
    height: var(--line-bold);
    background: var(--border);
}

.task-view__step--done .task-view__step-line,
.task-view__step--current .task-view__step-line {
    background: var(--success);
}

.task-view__step-button {
    display: flex;
    gap: var(--space-10);
    align-items: center;
    padding: 0;
    font: var(--text-small);
    font-weight: 700;
    color: var(--ink);
    white-space: nowrap;
    cursor: pointer;
    background: transparent;
    border: 0;
    border-radius: var(--radius-pill);
}

.task-view__step-button:disabled {
    cursor: default;
}

.task-view__step-dot {
    display: flex;
    flex: 0 0 auto;
    align-items: center;
    justify-content: center;
    width: var(--step);
    height: var(--step);
    font: var(--text-tag);
    font-weight: 800;
    color: var(--on-primary);
    background: var(--success);
    border-radius: var(--radius-pill);
}

.task-view__step--current .task-view__step-button {
    font-weight: 800;
}

.task-view__step--current .task-view__step-dot {
    background: var(--primary);
    box-shadow: 0 0 0 var(--step-ring) var(--primary-soft);
}

.task-view__step--next .task-view__step-button {
    font-weight: 600;
    color: var(--text-muted);
}

.task-view__step--next .task-view__step-dot {
    color: var(--text-muted);
    background: var(--surface);
    border: var(--line-bold) dashed var(--border-dashed);
}

.task-view__step-button:not(:disabled):hover {
    color: var(--primary);
}

.task-view__facts {
    display: flex;
    flex-wrap: wrap;
    gap: var(--space-8);
}

.task-view__fact {
    display: inline-flex;
    gap: var(--space-6);
    align-items: center;
    padding: var(--space-8) var(--space-12);
    font: var(--text-tag);
    color: var(--text-2);
    background: var(--surface-subtle);
    border-radius: var(--radius-pill);
}

.task-view__fact--link,
.task-view__fact--button {
    color: var(--primary-hover);
    text-decoration: none;
    cursor: pointer;
    border: 0;
}

.task-view__fact--link:hover,
.task-view__fact--button:hover,
.task-view__fact--link:focus-visible,
.task-view__fact--button:focus-visible {
    background: var(--primary-soft);
}

.task-view__change--code {
    color: var(--primary-hover);
    text-decoration: none;
}

.task-view__change--code:hover {
    text-decoration: underline;
}

.task-view__h2 {
    margin: 0;
    font: var(--text-card-section);
    color: var(--ink);
    letter-spacing: var(--tracking-card-section);
}

.task-view__h3,
.task-view__h4 {
    display: flex;
    gap: var(--space-8);
    align-items: center;
    margin: 0;
    font: var(--text-card-title);
    color: var(--ink);
}

.task-view__text {
    max-width: 72ch;
    margin: 0;
    font: var(--text-body-lg);
    white-space: pre-line;
}

.task-view__empty {
    margin: 0;
    font: var(--text-small);
    color: var(--text-muted);
}

.task-view__criteria {
    display: flex;
    flex-direction: column;
    gap: var(--space-10);
}

.task-view__criterion {
    display: flex;
    gap: var(--space-10);
    align-items: flex-start;
    font: var(--text-body);
}

.task-view__checkbox {
    flex: 0 0 auto;
    width: var(--checkbox);
    height: var(--checkbox);
    margin: var(--nudge) 0 0;
    accent-color: var(--primary);
}

.task-view__docs {
    display: flex;
    flex-wrap: wrap;
    gap: var(--space-8);
}

.task-view__doc {
    display: inline-flex;
    gap: var(--space-8);
    align-items: center;
    height: var(--control-sm);
    padding: 0 var(--space-14);
    font: var(--text-small);
    font-weight: 700;
    color: var(--text-strong);
    cursor: pointer;
    background: var(--surface);
    border: var(--line) solid var(--border);
    border-radius: var(--radius-12);
}

.task-view__doc svg {
    color: var(--text-muted);
}

.task-view__doc:hover {
    border-color: var(--primary-muted);
}

.task-view__feed {
    display: flex;
    flex-direction: column;
    gap: var(--space-20);
    padding: 0;
    margin: 0;
    list-style: none;
}

.task-view__event {
    display: flex;
    gap: var(--space-12);
    align-items: flex-start;
}

.task-view__event-body {
    display: flex;
    flex: 1;
    flex-direction: column;
    gap: var(--space-6);
    min-width: 0;
}

.task-view__event-head {
    font: var(--text-tag);
    color: var(--ink);
}

.task-view__event-time {
    font-weight: 600;
    color: var(--text-muted);
}

.task-view__bubble {
    padding: var(--space-12) var(--space-16);
    font: var(--text-small);
    color: var(--text-strong);
    white-space: pre-line;
    background: var(--surface-subtle);
    border-radius: var(--radius-16);
}

.task-view__bubble--agent {
    background: var(--primary-tint);
    border: var(--line) solid var(--primary-soft);
}

.task-view__reply-to {
    display: inline-flex;
    gap: var(--space-4);
    align-items: center;
    font: var(--text-caption);
    color: var(--text-muted);
}

.task-view__comment-actions {
    display: flex;
    gap: var(--space-12);
}

.task-view__action {
    padding: 0;
    font: var(--text-caption);
    font-weight: 700;
    color: var(--text-muted);
    cursor: pointer;
    background: transparent;
    border: 0;
}

.task-view__action:hover,
.task-view__action:focus-visible {
    color: var(--primary);
}

.task-view__confirm {
    display: flex;
    flex-wrap: wrap;
    gap: var(--space-8);
    align-items: center;
    font: var(--text-small);
    font-weight: 600;
    color: var(--text-2);
}

.task-view__change {
    font: var(--text-small);
    font-weight: 600;
    color: var(--text-2);
}

.task-view__props {
    display: flex;
    flex-direction: column;
}

.task-view__props-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
}

.task-view__props .task-view__h4 {
    margin-bottom: var(--space-8);
}

.task-view__props-form {
    display: flex;
    flex-direction: column;
    gap: var(--space-10);
}

.task-view__field {
    display: flex;
    flex-direction: column;
    gap: var(--space-4);
    font: var(--text-small);
    font-weight: 600;
    color: var(--text-muted);
}

.task-view__field-input {
    padding: var(--space-8) var(--space-10);
    font: var(--text-small);
    font-weight: 600;
    color: var(--ink);
    background: var(--surface);
    border: var(--line) solid var(--border);
    border-radius: var(--radius-8);
}

.task-view__field-input:focus {
    border-color: var(--primary);
    outline: none;
}

.task-view__field fieldset {
    padding: 0;
    margin: 0;
    border: 0;
    max-height: var(--space-160, 10rem);
    overflow: auto;
}

.task-view__field-check {
    display: flex;
    gap: var(--space-6);
    align-items: center;
    padding: var(--space-4) 0;
    font: var(--text-small);
    font-weight: 600;
    color: var(--ink);
}

.task-view__field legend {
    padding: 0;
}

.task-view__parent-link {
    padding: 0;
    font: var(--text-small);
    font-weight: 700;
    color: var(--primary);
    text-align: right;
    cursor: pointer;
    background: transparent;
    border: 0;
}

.task-view__parent-link:hover {
    text-decoration: underline;
}

.task-view__prop {
    display: flex;
    gap: var(--space-12);
    align-items: center;
    justify-content: space-between;
    padding: var(--space-10) 0;
    border-top: var(--line) solid var(--divider);
}

.task-view__prop dt {
    font: var(--text-small);
    font-weight: 600;
    color: var(--text-muted);
}

.task-view__prop dd {
    display: flex;
    gap: var(--space-8);
    align-items: center;
    margin: 0;
    font: var(--text-small);
    font-weight: 700;
    color: var(--ink);
    text-align: right;
}

.task-view__blockers {
    gap: var(--space-12);
    border-color: var(--danger-border);
}

.task-view__lock {
    color: var(--danger-text);
}

.task-view__blocker {
    display: flex;
    gap: var(--space-8);
    align-items: center;
    justify-content: space-between;
    padding: var(--space-12);
    text-align: left;
    cursor: pointer;
    background: var(--surface-subtle);
    border: 0;
    border-radius: var(--radius-14);
}

.task-view__blocker:not(:disabled):hover {
    background: var(--primary-tint);
}

.task-view__blocker-text {
    display: flex;
    flex-direction: column;
    gap: var(--nudge);
}

.task-view__blocker-title {
    font: var(--text-small);
    font-weight: 700;
    color: var(--ink);
}
</style>
