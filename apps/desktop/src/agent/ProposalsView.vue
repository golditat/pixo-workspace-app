<script setup lang="ts">
import {
    acceptanceRate,
    AGENT_MODE_LABELS,
    type AgentMode,
    agentMode,
    ago,
    type CommitInfo,
    type ProposalRecord,
    proposalTitle,
    triggerText,
    type WorkspaceAgent,
} from '@pixo/core';
import { Bot, Check, CircleX, History, Pencil } from 'lucide-vue-next';
import { computed, ref } from 'vue';

import { PxBadge, type PxBadgeTone, PxButton, PxEmptyState, PxModal, PxSegmented } from '../ui';
import { excerpt, mark } from './diff';

// Экран 6 «Предложения агентов» (P-35). Агенты работают локально (решение 09.11), поэтому
// предложение — черновик запуска, а не PR: «Принять» — коммит с трейлером Agent:, «Поправить» —
// коммит и правка файла, «Отклонить» — черновик не записывается.
const {
    proposals,
    agents,
    team = [],
    deciding = null,
    now = Date.now(),
} = defineProps<{
    proposals: readonly ProposalRecord[];
    agents: readonly WorkspaceAgent[];
    // Коммиты агентов в пространстве — у всей команды (журнал).
    team?: readonly CommitInfo[];
    deciding?: string | null;
    now?: number;
}>();

const emit = defineEmits<{
    accept: [id: string];
    edit: [id: string];
    reject: [id: string];
    restore: [id: string];
    journal: [];
}>();

type Tab = 'pending' | 'accepted' | 'rejected';
const tab = ref<Tab>('pending');
const side = ref<'agents' | 'policies'>('agents');
const journalOpen = ref(false);

const lists = computed(() => ({
    pending: proposals.filter((p) => p.status === 'pending'),
    accepted: proposals.filter((p) => p.status === 'accepted' || p.status === 'edited'),
    rejected: proposals.filter((p) => p.status === 'rejected'),
}));

const tabs = computed(() => [
    { value: 'pending' as const, label: `Ждут решения · ${lists.value.pending.length}` },
    { value: 'accepted' as const, label: 'Принятые' },
    { value: 'rejected' as const, label: 'Отклонённые' },
]);

const cards = computed(() =>
    lists.value[tab.value].map((record) => ({
        record,
        title: proposalTitle(record),
        when: ago(Date.parse(record.created), now),
        files: record.changes.map((change) => ({
            path: change.path,
            created: change.before === null,
            entries: change.entries,
            lines: excerpt(change.before, change.after),
        })),
    })),
);

const DECISION: Record<string, { label: string; tone: PxBadgeTone }> = {
    auto: { label: 'можно', tone: 'success' },
    review: { label: 'на утверждение', tone: 'warning' },
    deny: { label: 'отклонено', tone: 'danger' },
};

const MODE_TONE: Record<AgentMode, 'success' | 'warning' | 'neutral'> = {
    auto: 'success',
    review: 'warning',
    read: 'neutral',
};

const agentRows = computed(() =>
    agents.map((agent) => {
        const mode = agentMode(agent.config);
        return {
            name: agent.name,
            label: agent.label,
            when: triggerText(agent.config),
            mode: AGENT_MODE_LABELS[mode],
            tone: MODE_TONE[mode],
            policy: Object.entries(agent.config.policy).map(([action, decision]) => ({
                action,
                decision,
            })),
        };
    }),
);

const MONTHS = [
    'Январь',
    'Февраль',
    'Март',
    'Апрель',
    'Май',
    'Июнь',
    'Июль',
    'Август',
    'Сентябрь',
    'Октябрь',
    'Ноябрь',
    'Декабрь',
];
const month = computed(() => {
    const date = new Date(now);
    const key = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`;
    return { label: MONTHS[date.getMonth()] ?? '', rate: acceptanceRate(proposals, key) };
});

const rateText = computed(() => {
    const { clean, decided } = month.value.rate;
    const count = decided > 0 ? ` (${clean} из ${decided})` : '';
    return `Принято без правок${count}; цель гейта 3 — не меньше 70 %`;
});

/** Журнал моих запусков: каждое действие workspace-mcp с решением, новые сверху. */
const journal = computed(() =>
    proposals
        .flatMap((record) =>
            [...record.changes.flatMap((c) => c.entries), ...record.denied].map((entry) => ({
                ...entry,
                agent: record.agentLabel,
                status: record.status,
            })),
        )
        .sort((a, b) => (a.time < b.time ? 1 : a.time > b.time ? -1 : 0)),
);

const OUTCOME: Record<string, string> = {
    pending: 'ждёт решения',
    accepted: 'принято',
    edited: 'принято с правками',
    rejected: 'отклонено',
};

const agentLabels = computed(() => new Map(agents.map((a) => [a.name, a.label])));

function openJournal(): void {
    journalOpen.value = true;
    emit('journal');
}

function time(value: string): string {
    const date = new Date(value);
    return Number.isNaN(date.getTime())
        ? value
        : date.toLocaleString('ru-RU', { dateStyle: 'short', timeStyle: 'short' });
}
</script>

<template>
    <div class="proposals">
        <div class="proposals__heading">
            <h1 class="proposals__title">Предложения агентов</h1>
            <span class="proposals__subtitle">
                Агент работает на вашем компьютере и ничего не меняет сам. Принять — записать
                изменения одним коммитом; что не разрешено вашей роли, синхронизация отправит на
                утверждение
            </span>
        </div>
        <PxSegmented
            v-model="tab"
            :options="tabs"
            label="Предложения"
        />
        <div class="proposals__layout">
            <div class="proposals__list">
                <PxEmptyState
                    v-if="cards.length === 0"
                    :title="
                        tab === 'pending'
                            ? 'Предложений нет'
                            : tab === 'accepted'
                              ? 'Принятых пока нет'
                              : 'Отклонённых нет'
                    "
                    :text="
                        tab === 'pending'
                            ? 'Запустите агента на карточке задачи или на доске — его предложения появятся здесь.'
                            : undefined
                    "
                >
                    <template #icon>
                        <Bot
                            :size="24"
                            :stroke-width="2"
                            aria-hidden="true"
                        />
                    </template>
                </PxEmptyState>
                <article
                    v-for="card in cards"
                    :key="card.record.id"
                    class="proposals__card"
                    :aria-label="`${card.record.agentLabel}: ${card.title}`"
                >
                    <div class="proposals__meta">
                        <span
                            class="proposals__avatar"
                            aria-hidden="true"
                        >
                            <Bot
                                :size="18"
                                :stroke-width="2"
                            />
                        </span>
                        <span class="proposals__who">
                            <span class="proposals__agent">{{ card.record.agentLabel }}</span>
                            <span class="proposals__when">{{ card.when }}</span>
                        </span>
                    </div>
                    <div class="proposals__text">
                        <h2 class="proposals__card-title">{{ card.title }}</h2>
                        <p
                            v-if="card.record.summary"
                            class="proposals__summary"
                        >
                            {{ card.record.summary }}
                        </p>
                    </div>
                    <section
                        v-for="file in card.files"
                        :key="file.path"
                        class="proposals__file"
                        :aria-label="file.path"
                    >
                        <div class="proposals__path">
                            {{ file.path }}
                            <span
                                v-if="file.created"
                                class="proposals__new"
                                >новый файл</span
                            >
                        </div>
                        <ul
                            v-if="file.entries.length > 0"
                            class="proposals__entries"
                        >
                            <li
                                v-for="(entry, index) in file.entries"
                                :key="index"
                                class="proposals__entry"
                            >
                                <PxBadge :tone="DECISION[entry.decision]?.tone ?? 'neutral'">
                                    {{ DECISION[entry.decision]?.label ?? entry.decision }}
                                </PxBadge>
                                <span class="proposals__action">{{ entry.action }}</span>
                                <span class="proposals__why">{{ entry.why }}</span>
                            </li>
                        </ul>
                        <pre class="proposals__diff"><span
                                v-for="(line, index) in file.lines"
                                :key="index"
                                class="proposals__line"
                                :class="`proposals__line--${line.kind}`"
                            >{{ mark(line.kind) }} {{ line.text }}
</span></pre>
                    </section>
                    <section
                        v-if="card.record.denied.length > 0"
                        class="proposals__denied"
                        aria-label="Отклонено правилами"
                    >
                        <span class="proposals__denied-title">Отклонено правилами</span>
                        <ul class="proposals__entries">
                            <li
                                v-for="(entry, index) in card.record.denied"
                                :key="index"
                                class="proposals__entry"
                            >
                                <PxBadge tone="danger">отклонено</PxBadge>
                                <span class="proposals__action"
                                    >{{ entry.action }} · {{ entry.path }}</span
                                >
                                <span class="proposals__why">{{ entry.reason }}</span>
                            </li>
                        </ul>
                    </section>
                    <div
                        v-if="card.record.status === 'pending'"
                        class="proposals__actions"
                    >
                        <PxButton
                            :loading="deciding === card.record.id"
                            :disabled="deciding !== null && deciding !== card.record.id"
                            @click="emit('accept', card.record.id)"
                        >
                            <template #icon>
                                <Check
                                    :size="18"
                                    :stroke-width="2"
                                    aria-hidden="true"
                                />
                            </template>
                            Принять
                        </PxButton>
                        <PxButton
                            variant="secondary"
                            :disabled="deciding !== null"
                            @click="emit('edit', card.record.id)"
                        >
                            <template #icon>
                                <Pencil
                                    :size="18"
                                    :stroke-width="2"
                                    aria-hidden="true"
                                />
                            </template>
                            Поправить
                        </PxButton>
                        <PxButton
                            variant="ghost"
                            :disabled="deciding !== null"
                            @click="emit('reject', card.record.id)"
                        >
                            Отклонить
                        </PxButton>
                    </div>
                    <div
                        v-else-if="card.record.status === 'rejected'"
                        class="proposals__result"
                        role="status"
                    >
                        <CircleX
                            :size="18"
                            :stroke-width="2"
                            aria-hidden="true"
                        />
                        {{
                            card.record.changes.length > 0
                                ? 'Отклонено: изменения не записаны'
                                : 'Записывать нечего: правила отклонили все действия'
                        }}
                        <span class="proposals__spacer" />
                        <PxButton
                            v-if="card.record.changes.length > 0"
                            variant="ghost"
                            size="sm"
                            @click="emit('restore', card.record.id)"
                        >
                            Вернуть
                        </PxButton>
                    </div>
                    <div
                        v-else
                        class="proposals__result proposals__result--ok"
                        role="status"
                    >
                        <Check
                            :size="18"
                            :stroke-width="2"
                            aria-hidden="true"
                        />
                        {{
                            card.record.status === 'edited'
                                ? 'Принято с правками: коммит с Agent:, файл поправлен вручную'
                                : 'Принято: коммит с Agent:, у всех — после синхронизации'
                        }}
                    </div>
                </article>
            </div>
            <aside class="proposals__side">
                <section
                    class="proposals__panel"
                    aria-label="Агенты пространства"
                >
                    <div class="proposals__panel-head">
                        <h2 class="proposals__panel-title">
                            {{ side === 'agents' ? 'Агенты' : 'Политики' }}
                        </h2>
                        <button
                            type="button"
                            class="proposals__link"
                            @click="side = side === 'agents' ? 'policies' : 'agents'"
                        >
                            {{ side === 'agents' ? 'Политики' : 'Агенты' }}
                        </button>
                    </div>
                    <p
                        v-if="agentRows.length === 0"
                        class="proposals__muted"
                    >
                        Включённых агентов нет — их конфиги лежат в agents/.
                    </p>
                    <template v-if="side === 'agents'">
                        <div
                            v-for="row in agentRows"
                            :key="row.name"
                            class="proposals__agent-row"
                        >
                            <span
                                class="proposals__agent-icon"
                                aria-hidden="true"
                            >
                                <Bot
                                    :size="20"
                                    :stroke-width="2"
                                />
                            </span>
                            <span class="proposals__who">
                                <span class="proposals__agent">{{ row.label }}</span>
                                <span class="proposals__when">{{ row.when }}</span>
                            </span>
                            <PxBadge :tone="row.tone">{{ row.mode }}</PxBadge>
                        </div>
                    </template>
                    <template v-else>
                        <div
                            v-for="row in agentRows"
                            :key="row.name"
                            class="proposals__policy"
                        >
                            <span class="proposals__agent">{{ row.label }}</span>
                            <ul class="proposals__policy-list">
                                <li
                                    v-for="item in row.policy"
                                    :key="item.action"
                                    class="proposals__policy-item"
                                >
                                    <span class="proposals__action">{{ item.action }}</span>
                                    <PxBadge :tone="DECISION[item.decision]?.tone ?? 'neutral'">
                                        {{
                                            item.decision === 'auto'
                                                ? 'сам'
                                                : item.decision === 'review'
                                                  ? 'предлагает'
                                                  : 'нельзя'
                                        }}
                                    </PxBadge>
                                </li>
                            </ul>
                        </div>
                    </template>
                </section>
                <section
                    class="proposals__panel"
                    :aria-label="month.label"
                >
                    <h2 class="proposals__panel-title">{{ month.label }}</h2>
                    <div class="proposals__stat">
                        <span class="proposals__stat-value">{{
                            month.rate.percent === null ? '—' : `${month.rate.percent} %`
                        }}</span>
                        <span class="proposals__stat-label">{{ rateText }}</span>
                    </div>
                    <PxButton
                        variant="secondary"
                        @click="openJournal"
                    >
                        <template #icon>
                            <History
                                :size="18"
                                :stroke-width="2"
                                aria-hidden="true"
                            />
                        </template>
                        Журнал действий
                    </PxButton>
                </section>
            </aside>
        </div>
        <PxModal
            v-model:open="journalOpen"
            title="Журнал действий"
            size="lg"
        >
            <h3 class="proposals__journal-title">Мои запуски</h3>
            <p
                v-if="journal.length === 0"
                class="proposals__muted"
            >
                Запусков пока не было.
            </p>
            <ul
                v-else
                class="proposals__journal"
            >
                <li
                    v-for="(entry, index) in journal"
                    :key="index"
                    class="proposals__journal-item"
                >
                    <span class="proposals__when">{{ time(entry.time) }} · {{ entry.agent }}</span>
                    <span class="proposals__journal-line">
                        <PxBadge :tone="DECISION[entry.decision]?.tone ?? 'neutral'">
                            {{ DECISION[entry.decision]?.label ?? entry.decision }}
                        </PxBadge>
                        <span class="proposals__action">{{ entry.action }} · {{ entry.path }}</span>
                        <span class="proposals__outcome">{{ OUTCOME[entry.status] }}</span>
                    </span>
                    <span class="proposals__why">{{
                        entry.decision === 'deny' ? entry.reason : entry.why
                    }}</span>
                </li>
            </ul>
            <h3 class="proposals__journal-title">Изменения агентов в пространстве</h3>
            <p
                v-if="team.length === 0"
                class="proposals__muted"
            >
                В истории нет коммитов с трейлером Agent:.
            </p>
            <ul
                v-else
                class="proposals__journal"
            >
                <li
                    v-for="commit in team"
                    :key="commit.commit"
                    class="proposals__journal-item"
                >
                    <span class="proposals__when"
                        >{{ ago(commit.time * 1000, now) }} ·
                        {{ agentLabels.get(commit.agent ?? '') ?? commit.agent }} · принял
                        {{ commit.author }}</span
                    >
                    <span class="proposals__why">{{ commit.summary }}</span>
                </li>
            </ul>
        </PxModal>
    </div>
</template>

<style scoped>
.proposals {
    display: flex;
    flex-direction: column;
    gap: var(--space-24);
}

.proposals__heading {
    display: flex;
    flex-direction: column;
    gap: var(--space-6);
}

.proposals__title {
    margin: 0;
    font: var(--text-page-title);
    color: var(--ink);
    letter-spacing: var(--tracking-page-title);
}

.proposals__subtitle,
.proposals__muted {
    margin: 0;
    font: var(--text-small);
    color: var(--text-muted);
}

.proposals__layout {
    display: flex;
    flex-wrap: wrap;
    gap: var(--space-20);
    align-items: flex-start;
}

.proposals__list {
    display: flex;
    flex: 999 1 var(--proposals-main);
    flex-direction: column;
    gap: var(--space-20);
    min-width: 0;
}

.proposals__side {
    display: flex;
    flex: 1 1 var(--proposals-side);
    flex-direction: column;
    gap: var(--space-20);
    max-width: var(--proposals-side-max);
}

.proposals__card,
.proposals__panel {
    display: flex;
    flex-direction: column;
    gap: var(--space-16);
    padding: var(--space-24);
    background: var(--surface);
    border: var(--line) solid var(--border);
    border-radius: var(--radius-24);
}

.proposals__panel {
    gap: var(--space-12);
}

.proposals__meta {
    display: flex;
    gap: var(--space-12);
    align-items: center;
}

.proposals__avatar {
    display: inline-flex;
    flex-shrink: 0;
    align-items: center;
    justify-content: center;
    width: var(--control-sm);
    height: var(--control-sm);
    color: var(--on-primary);
    background: var(--primary);
    border-radius: var(--radius-pill);
}

.proposals__who {
    display: flex;
    flex: 1;
    flex-direction: column;
    gap: var(--space-4);
    min-width: 0;
}

.proposals__agent {
    font: var(--text-small);
    font-weight: 800;
    color: var(--ink);
}

.proposals__when {
    font: var(--text-caption);
    color: var(--text-muted);
}

.proposals__text {
    display: flex;
    flex-direction: column;
    gap: var(--space-6);
}

.proposals__card-title,
.proposals__panel-title {
    margin: 0;
    font: var(--text-card-title);
    color: var(--ink);
}

.proposals__summary {
    max-width: 72ch;
    margin: 0;
    font: var(--text-body);
    color: var(--text-2);
    white-space: pre-line;
}

.proposals__file,
.proposals__denied {
    overflow: hidden;
    border: var(--line) solid var(--border);
    border-radius: var(--radius-16);
}

.proposals__path,
.proposals__denied-title {
    display: flex;
    gap: var(--space-8);
    align-items: center;
    padding: var(--space-8) var(--space-14);
    font: var(--text-caption);
    font-weight: 700;
    color: var(--text-muted);
    overflow-wrap: anywhere;
    background: var(--surface-subtle-2);
    border-bottom: var(--line) solid var(--divider);
}

.proposals__new {
    font-weight: 600;
    color: var(--text-2);
}

.proposals__entries {
    display: grid;
    gap: var(--space-8);
    padding: var(--space-12) var(--space-14);
    margin: 0;
    list-style: none;
    border-bottom: var(--line) solid var(--divider);
}

.proposals__denied .proposals__entries {
    border-bottom: 0;
}

.proposals__entry {
    display: flex;
    flex-wrap: wrap;
    gap: var(--space-8);
    align-items: baseline;
    font: var(--text-small);
}

.proposals__action {
    font: var(--text-caption);
    color: var(--text-2);
    overflow-wrap: anywhere;
}

.proposals__why {
    flex-basis: 100%;
    font: var(--text-small);
    color: var(--text-strong);
}

.proposals__diff {
    max-height: var(--compare-max);
    padding: var(--space-8) 0;
    margin: 0;
    overflow: auto;
    font: var(--text-small);
    white-space: pre-wrap;
}

.proposals__line {
    display: block;
    padding: var(--space-4) var(--space-14);
    color: var(--text-strong);
}

.proposals__line--gap {
    color: var(--text-2);
}

.proposals__line--del {
    color: var(--danger-text);
    background: var(--danger-bg);
}

.proposals__line--add {
    color: var(--success-text);
    background: var(--success-bg);
}

.proposals__actions {
    display: flex;
    flex-wrap: wrap;
    gap: var(--space-8);
}

.proposals__result {
    display: flex;
    gap: var(--space-10);
    align-items: center;
    padding: var(--space-12) var(--space-16);
    font: var(--text-small);
    font-weight: 700;
    color: var(--text-2);
    background: var(--surface-subtle);
    border-radius: var(--radius-16);
}

.proposals__result--ok {
    color: var(--success-text);
    background: var(--success-bg);
    border: var(--line) solid var(--success-border);
}

.proposals__spacer {
    flex: 1;
}

.proposals__panel-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
}

.proposals__link {
    min-height: var(--control-sm);
    padding: 0 var(--space-8);
    font: var(--text-small);
    font-weight: 700;
    color: var(--primary);
    cursor: pointer;
    background: none;
    border: 0;
    border-radius: var(--radius-8);
}

.proposals__link:hover,
.proposals__link:focus-visible {
    color: var(--primary-hover);
    background: var(--primary-soft);
}

.proposals__agent-row {
    display: flex;
    gap: var(--space-12);
    align-items: center;
    padding-top: var(--space-12);
    border-top: var(--line) solid var(--divider);
}

.proposals__agent-icon {
    display: flex;
    flex-shrink: 0;
    align-items: center;
    justify-content: center;
    width: var(--control-md);
    height: var(--control-md);
    color: var(--primary-hover);
    background: var(--primary-soft);
    border-radius: var(--radius-10);
}

.proposals__policy {
    display: flex;
    flex-direction: column;
    gap: var(--space-8);
    padding-top: var(--space-12);
    border-top: var(--line) solid var(--divider);
}

.proposals__policy-list {
    display: grid;
    gap: var(--space-6);
    padding: 0;
    margin: 0;
    list-style: none;
}

.proposals__policy-item {
    display: flex;
    gap: var(--space-8);
    align-items: center;
    justify-content: space-between;
}

.proposals__stat {
    display: flex;
    flex-direction: column;
    gap: var(--space-4);
}

.proposals__stat-value {
    font: var(--text-stat-value);
    color: var(--ink);
}

.proposals__stat-label {
    font: var(--text-small);
    color: var(--text-2);
}

.proposals__journal-title {
    margin: var(--space-16) 0 var(--space-8);
    font: var(--text-card-section);
    color: var(--ink);
}

.proposals__journal-title:first-child {
    margin-top: 0;
}

.proposals__journal {
    display: grid;
    gap: var(--space-12);
    padding: 0;
    margin: 0;
    list-style: none;
}

.proposals__journal-item {
    display: flex;
    flex-direction: column;
    gap: var(--space-4);
    padding-bottom: var(--space-12);
    border-bottom: var(--line) solid var(--divider);
}

.proposals__journal-line {
    display: flex;
    flex-wrap: wrap;
    gap: var(--space-8);
    align-items: center;
}

.proposals__outcome {
    margin-left: auto;
    font: var(--text-caption);
    color: var(--text-muted);
}
</style>
