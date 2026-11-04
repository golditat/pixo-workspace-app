<script setup lang="ts">
import { ago, type MemberRow, plural, type Role, ROLE_LABELS, ROLES } from '@pixo/core';
import type { MatrixCell, MatrixRow } from '@pixo/policy';
import { AlertTriangle, Check, Folder, GitPullRequest, Lock, Plus, X } from 'lucide-vue-next';
import { computed, ref } from 'vue';

import { PxAvatar, PxBanner, PxButton, PxInput, PxModal, PxPopover, PxSegmented } from '../ui';
import type { HostingChecks } from './hosting';

// Экран 7 «Участники и доступ»: кто что видит — решает GitLab, кто что меняет — роли в access.yml.
// Любая смена роли — MR в access.yml на утверждение админа.
const {
    rows,
    matrix,
    checks,
    hasCodeOwners,
    hasPolicyCi,
    workspaceName,
    sections,
    sectionMembers,
    membersUrl,
    canPropose,
    canApprove,
    me,
    error = null,
    now = Date.now(),
} = defineProps<{
    rows: MemberRow[];
    matrix: MatrixRow[];
    checks: HostingChecks | null;
    hasCodeOwners: boolean;
    hasPolicyCi: boolean;
    workspaceName: string;
    sections: { path: string; repo: string }[];
    sectionMembers: (repo: string) => number;
    membersUrl: string | null;
    canPropose: boolean;
    canApprove: boolean;
    me: string;
    error?: string | null;
    now?: number;
}>();

const emit = defineEmits<{
    role: [login: string, role: Role | null];
    approve: [number: number];
    invite: [login: string, role: Role];
    editRoles: [];
}>();

const filter = ref<'all' | 'leads' | 'none'>('all');
const withoutRole = computed(() =>
    rows.filter((r) => r.role === null && r.hosting !== null && !r.pending),
);
const shown = computed(() =>
    rows.filter((row) =>
        filter.value === 'leads'
            ? row.role === 'admin' || row.role === 'lead'
            : filter.value === 'none'
              ? row.role === null
              : true,
    ),
);
const pending = computed(() =>
    rows.filter((r) => r.pending).map((r) => ({ row: r, mr: r.pending! })),
);

const cards = computed(() => [
    {
        ok: checks?.mainProtected ?? false,
        title: checks?.mainProtected ? 'Ветка main защищена' : 'Ветка main не защищена',
        text: checks?.mainProtected ? 'агенты и боты только через MR' : 'настройте защиту в GitLab',
    },
    {
        ok: hasPolicyCi && (checks?.pipelineRequired ?? false),
        title: hasPolicyCi ? 'policy-check обязателен' : 'policy-check не подключён',
        text: hasPolicyCi
            ? checks?.pipelineRequired
                ? 'на каждый MR и push'
                : 'включите «мёрдж после зелёного пайплайна»'
            : 'нет задания в .gitlab-ci.yml',
    },
    {
        ok: hasCodeOwners,
        title: hasCodeOwners ? 'CODEOWNERS настроен' : 'Нет CODEOWNERS',
        text: hasCodeOwners
            ? checks?.codeOwnerApproval
                ? 'служебные файлы — через админа'
                : 'утверждение code owners — GitLab Premium'
            : 'служебные файлы без владельцев',
    },
    withoutRole.value.length > 0
        ? {
              ok: false,
              title: `${withoutRole.value.length} ${plural(withoutRole.value.length, 'участник', 'участника', 'участников')} без роли`,
              text: 'есть в GitLab, нет в access.yml',
          }
        : { ok: true, title: 'У всех есть роль', text: 'все участники GitLab — в access.yml' },
]);

function activity(row: MemberRow): string {
    if (row.activity === null) return '—';
    return now - row.activity < 60_000 ? 'сейчас' : ago(row.activity, now);
}

/** «Приглашена · ждёт…» для нового участника, «Роль → «Лид» · ждёт…» для смены роли. */
function pendingText(row: MemberRow): string {
    const mr = row.pending;
    if (!mr) return '';
    const what = row.invited
        ? 'Приглашена'
        : `Роль → «${mr.role ? ROLE_LABELS[mr.role] : 'без роли'}»`;
    return `${what} · ждёт утверждения MR !${mr.number}`;
}

function roleTone(role: Role | null): string {
    return role === 'admin' ? 'primary' : role === 'lead' ? 'success' : 'neutral';
}

function show(cell: MatrixCell): string {
    return cell.kind === 'note' ? cell.text : cell.kind;
}

function choose(login: string, role: Role | null, close: () => void): void {
    close();
    emit('role', login, role);
}

// Приглашение: логин GitLab и роль.
const inviting = ref(false);
const inviteLogin = ref('');
const inviteRole = ref<Role>('developer');
function invite(): void {
    if (!inviteLogin.value.trim()) return;
    emit('invite', inviteLogin.value.trim().replace(/^@/, ''), inviteRole.value);
    inviting.value = false;
    inviteLogin.value = '';
}
</script>

<template>
    <div class="access">
        <div class="access__head">
            <div class="access__heading">
                <h1 class="access__title">Участники и доступ</h1>
                <span class="access__subtitle">
                    Кто что видит, решает GitLab. Кто что может менять — роли в access.yml.
                    Изменения уходят MR на утверждение администратора
                </span>
            </div>
            <PxButton
                :disabled="!canPropose"
                :title="canPropose ? undefined : 'Предлагать изменения доступа может лид или админ'"
                @click="inviting = true"
            >
                <template #icon>
                    <Plus
                        :size="18"
                        :stroke-width="2"
                        aria-hidden="true"
                    />
                </template>
                Пригласить участника
            </PxButton>
        </div>

        <PxBanner
            v-if="error"
            tone="warning"
        >
            {{ error }}
        </PxBanner>

        <ul
            class="access__cards"
            aria-label="Защита пространства"
        >
            <li
                v-for="card in cards"
                :key="card.title"
                class="access__card"
                :class="card.ok ? 'access__card--ok' : 'access__card--warn'"
            >
                <Check
                    v-if="card.ok"
                    :size="20"
                    :stroke-width="2"
                    aria-hidden="true"
                />
                <AlertTriangle
                    v-else
                    :size="20"
                    :stroke-width="2"
                    aria-hidden="true"
                />
                <span class="access__card-text">
                    <strong>{{ card.title }}</strong>
                    <span>{{ card.text }}</span>
                </span>
            </li>
        </ul>

        <div class="access__body">
            <div class="access__main">
                <section
                    class="access__panel"
                    aria-labelledby="access-members"
                >
                    <div class="access__panel-head">
                        <h2
                            id="access-members"
                            class="access__h2"
                        >
                            Участники · {{ rows.length }}
                        </h2>
                        <PxSegmented
                            v-model="filter"
                            label="Кого показать"
                            :options="[
                                { value: 'all', label: 'Все' },
                                { value: 'leads', label: 'Админы и лиды' },
                                { value: 'none', label: `Без роли · ${withoutRole.length}` },
                            ]"
                        />
                    </div>
                    <div class="access__scroll">
                        <table class="access__table">
                            <thead>
                                <tr>
                                    <th scope="col">Участник</th>
                                    <th scope="col">Роль</th>
                                    <th scope="col">Разделы</th>
                                    <th scope="col">GitLab</th>
                                    <th scope="col">Активность</th>
                                </tr>
                            </thead>
                            <tbody>
                                <tr
                                    v-for="row in shown"
                                    :key="row.login"
                                    :class="{
                                        'access__row--warn': row.role === null && !row.pending,
                                    }"
                                >
                                    <td>
                                        <div class="access__person">
                                            <span
                                                v-if="row.role === null && !row.pending"
                                                class="access__nobody"
                                                aria-hidden="true"
                                            >
                                                <AlertTriangle
                                                    :size="16"
                                                    :stroke-width="1.8"
                                                />
                                            </span>
                                            <PxAvatar
                                                v-else
                                                :name="row.name"
                                                size="lg"
                                            />
                                            <span class="access__who">
                                                <strong>{{
                                                    row.role === null && !row.pending
                                                        ? `@${row.login}`
                                                        : row.name
                                                }}</strong>
                                                <span
                                                    v-if="row.role !== null || row.pending"
                                                    class="access__login"
                                                >
                                                    @{{ row.login }}
                                                </span>
                                                <span
                                                    v-if="row.pending"
                                                    class="access__note access__note--warn"
                                                >
                                                    {{ pendingText(row) }}
                                                </span>
                                                <span
                                                    v-else-if="row.role === null"
                                                    class="access__note access__note--warn"
                                                >
                                                    Есть доступ в GitLab, нет роли в access.yml
                                                </span>
                                            </span>
                                        </div>
                                    </td>
                                    <template v-if="row.role === null && !row.pending">
                                        <td colspan="4">
                                            <span class="access__norole">
                                                <span class="access__muted">
                                                    Пока роли нет, policy-check отклоняет все его
                                                    изменения
                                                </span>
                                                <PxPopover
                                                    label="Назначить роль"
                                                    align="end"
                                                >
                                                    <template #default="{ close }">
                                                        <button
                                                            v-for="role in ROLES"
                                                            :key="role"
                                                            type="button"
                                                            class="access__menu-item"
                                                            :disabled="!canPropose"
                                                            @click="choose(row.login, role, close)"
                                                        >
                                                            {{ ROLE_LABELS[role] }}
                                                        </button>
                                                    </template>
                                                </PxPopover>
                                            </span>
                                        </td>
                                    </template>
                                    <template v-else>
                                        <td>
                                            <PxPopover
                                                :label="
                                                    row.role ? ROLE_LABELS[row.role] : 'Без роли'
                                                "
                                                :class="`access__role access__role--${roleTone(row.role)}`"
                                            >
                                                <template #default="{ close }">
                                                    <span class="access__menu-title">
                                                        Роль @{{ row.login }} — через MR
                                                    </span>
                                                    <button
                                                        v-for="role in ROLES"
                                                        :key="role"
                                                        type="button"
                                                        class="access__menu-item"
                                                        :aria-pressed="row.role === role"
                                                        :disabled="!canPropose || row.role === role"
                                                        @click="choose(row.login, role, close)"
                                                    >
                                                        {{ ROLE_LABELS[role] }}
                                                    </button>
                                                    <button
                                                        type="button"
                                                        class="access__menu-item"
                                                        :disabled="!canPropose || row.login === me"
                                                        @click="choose(row.login, null, close)"
                                                    >
                                                        Убрать из access.yml
                                                    </button>
                                                </template>
                                            </PxPopover>
                                        </td>
                                        <td>
                                            <span class="access__sections">
                                                <span
                                                    v-for="section in row.sections"
                                                    :key="section.name"
                                                    class="access__section"
                                                >
                                                    <Lock
                                                        v-if="section.locked"
                                                        :size="14"
                                                        :stroke-width="1.8"
                                                        aria-label="закрытый раздел"
                                                    />
                                                    {{ section.name }}
                                                </span>
                                            </span>
                                        </td>
                                        <td class="access__hosting">{{ row.hosting ?? '—' }}</td>
                                        <td class="access__muted access__activity">
                                            {{ activity(row) }}
                                        </td>
                                    </template>
                                </tr>
                            </tbody>
                        </table>
                    </div>
                </section>

                <section
                    class="access__panel access__panel--padded"
                    aria-labelledby="access-matrix"
                >
                    <div class="access__panel-head access__panel-head--flat">
                        <h2
                            id="access-matrix"
                            class="access__h3"
                        >
                            Что может каждая роль
                        </h2>
                        <PxButton
                            variant="outline"
                            size="sm"
                            :disabled="!canPropose"
                            @click="emit('editRoles')"
                        >
                            Изменить
                        </PxButton>
                    </div>
                    <div class="access__scroll">
                        <table class="access__matrix">
                            <thead>
                                <tr>
                                    <th scope="col">
                                        <span class="visually-hidden">Возможность</span>
                                    </th>
                                    <th scope="col">Админ</th>
                                    <th scope="col">Лид</th>
                                    <th scope="col">Разраб.</th>
                                    <th scope="col">Набл.</th>
                                </tr>
                            </thead>
                            <tbody>
                                <tr
                                    v-for="line in matrix"
                                    :key="line.label"
                                >
                                    <th scope="row">{{ line.label }}</th>
                                    <td
                                        v-for="role in ROLES"
                                        :key="role"
                                    >
                                        <Check
                                            v-if="line.cells[role].kind === 'yes'"
                                            class="access__yes"
                                            :size="18"
                                            :stroke-width="2.5"
                                            aria-label="да"
                                        />
                                        <X
                                            v-else-if="line.cells[role].kind === 'no'"
                                            class="access__no"
                                            :size="16"
                                            :stroke-width="1.8"
                                            aria-label="нет"
                                        />
                                        <span
                                            v-else
                                            class="access__cell-note"
                                        >
                                            {{ show(line.cells[role]) }}
                                        </span>
                                    </td>
                                </tr>
                            </tbody>
                        </table>
                    </div>
                    <span class="access__muted access__caption">
                        Правила хранятся в access.yml, проверяет их policy-check
                    </span>
                </section>
            </div>

            <aside
                class="access__aside"
                aria-label="Утверждения и разделы"
            >
                <section
                    v-if="pending.length > 0"
                    class="access__panel access__panel--padded access__panel--accent"
                    aria-labelledby="access-pending"
                >
                    <h2
                        id="access-pending"
                        class="access__h3 access__h3--icon"
                    >
                        <GitPullRequest
                            :size="18"
                            :stroke-width="2"
                            aria-hidden="true"
                        />
                        {{ canApprove ? 'Ждёт вашего утверждения' : 'Ждёт утверждения админа' }}
                    </h2>
                    <div
                        v-for="{ row, mr } in pending"
                        :key="mr.number"
                        class="access__pending"
                    >
                        <strong>
                            MR !{{ mr.number }} · {{ row.name }} → «{{
                                mr.role ? ROLE_LABELS[mr.role] : 'без роли'
                            }}»
                        </strong>
                        <span class="access__muted">Предложил {{ mr.author }} · access.yml</span>
                        <div class="access__pending-actions">
                            <PxButton
                                v-if="canApprove"
                                variant="outline"
                                size="sm"
                                @click="emit('approve', mr.number)"
                            >
                                Утвердить
                            </PxButton>
                            <a
                                class="access__link"
                                :href="mr.url"
                                target="_blank"
                                rel="noopener noreferrer"
                            >
                                Открыть дифф
                            </a>
                        </div>
                    </div>
                </section>

                <section
                    class="access__panel access__panel--padded"
                    aria-labelledby="access-sections"
                >
                    <h2
                        id="access-sections"
                        class="access__h3"
                    >
                        Разделы
                    </h2>
                    <div class="access__space">
                        <span class="access__space-icon">
                            <Folder
                                :size="20"
                                :stroke-width="2"
                                aria-hidden="true"
                            />
                        </span>
                        <span class="access__space-text">
                            <strong>{{ workspaceName }}</strong>
                            <span class="access__muted">основной · вся команда</span>
                        </span>
                    </div>
                    <div
                        v-for="section in sections"
                        :key="section.repo"
                        class="access__space"
                    >
                        <span class="access__space-icon access__space-icon--locked">
                            <Lock
                                :size="20"
                                :stroke-width="2"
                                aria-hidden="true"
                            />
                        </span>
                        <span class="access__space-text">
                            <strong>{{ section.path }}</strong>
                            <span class="access__muted">
                                {{ section.repo.split('/').at(-1) }} ·
                                {{ sectionMembers(section.repo) }}
                                {{
                                    plural(
                                        sectionMembers(section.repo),
                                        'участник',
                                        'участника',
                                        'участников',
                                    )
                                }}
                                · скрыт от ИИ
                            </span>
                        </span>
                        <a
                            v-if="membersUrl"
                            class="access__link"
                            :href="
                                membersUrl.replace(
                                    /\/[^/]+\/[^/]+\/-\/project_members$/,
                                    `/${section.repo}/-/project_members`,
                                )
                            "
                            target="_blank"
                            rel="noopener noreferrer"
                        >
                            Доступ
                        </a>
                    </div>
                    <button
                        type="button"
                        class="access__add"
                        disabled
                        title="Подключение разделов — в настройках «Общее», следующими задачами"
                    >
                        <Plus
                            :size="16"
                            :stroke-width="1.8"
                            aria-hidden="true"
                        />
                        Подключить репозиторий как раздел
                    </button>
                </section>
            </aside>
        </div>

        <PxModal
            v-model:open="inviting"
            title="Пригласить участника"
        >
            <form
                id="access-invite"
                class="access__form"
                @submit.prevent="invite"
            >
                <PxInput
                    v-model="inviteLogin"
                    label="Логин в GitLab"
                    placeholder="olga-design"
                    hint="Человек получит доступ к проекту (Developer), роль — после утверждения MR в access.yml."
                />
                <fieldset class="access__roles">
                    <legend class="access__legend">Роль</legend>
                    <label
                        v-for="role in ROLES"
                        :key="role"
                        class="access__radio"
                    >
                        <input
                            v-model="inviteRole"
                            type="radio"
                            name="invite-role"
                            :value="role"
                        />
                        {{ ROLE_LABELS[role] }}
                    </label>
                </fieldset>
            </form>
            <template #footer>
                <PxButton
                    variant="ghost"
                    @click="inviting = false"
                >
                    Отмена
                </PxButton>
                <PxButton
                    type="submit"
                    form="access-invite"
                    :disabled="!inviteLogin.trim()"
                >
                    Пригласить
                </PxButton>
            </template>
        </PxModal>
    </div>
</template>

<style scoped>
.access {
    display: flex;
    flex-direction: column;
    gap: var(--space-24);
}

.access__head {
    display: flex;
    flex-wrap: wrap;
    gap: var(--space-16);
    align-items: flex-end;
    justify-content: space-between;
}

.access__heading {
    display: flex;
    flex-direction: column;
    gap: var(--space-6);
}

.access__title {
    margin: 0;
    font: var(--text-page-title);
    color: var(--ink);
    letter-spacing: var(--tracking-page-title);
}

.access__subtitle {
    max-width: 72ch;
    font: var(--text-small);
    color: var(--text-muted);
}

.access__cards {
    display: flex;
    flex-wrap: wrap;
    gap: var(--space-12);
    padding: 0;
    margin: 0;
    list-style: none;
}

.access__card {
    display: flex;
    flex: 1 1 var(--access-card);
    gap: var(--space-12);
    align-items: flex-start;
    padding: var(--space-16);
    border: var(--line) solid;
    border-radius: var(--radius-16);
}

.access__card--ok {
    color: var(--success-text);
    background: var(--success-bg);
    border-color: var(--success-border);
}

.access__card--warn {
    color: var(--warning-text);
    background: var(--warning-bg);
    border-color: var(--warning-border);
}

.access__card-text {
    display: flex;
    flex-direction: column;
    gap: var(--nudge);
    font: var(--text-tag);
    font-weight: 500;
}

.access__card-text strong {
    font: var(--text-small);
    font-weight: 800;
    color: var(--ink);
}

.access__body {
    display: flex;
    flex-wrap: wrap;
    gap: var(--space-20);
    align-items: flex-start;
}

.access__main {
    display: flex;
    flex: 999 1 var(--task-main-min);
    flex-direction: column;
    gap: var(--space-20);
    min-width: 0;
}

.access__aside {
    display: flex;
    flex: 1 1 var(--task-aside-min);
    flex-direction: column;
    gap: var(--space-20);
    max-width: var(--task-aside);
}

.access__panel {
    overflow: hidden;
    background: var(--surface);
    border: var(--line) solid var(--border);
    border-radius: var(--radius-24);
}

.access__panel--padded {
    display: flex;
    flex-direction: column;
    gap: var(--space-12);
    padding: var(--space-24);
}

.access__panel--accent {
    border-color: var(--primary-muted);
}

.access__panel-head {
    display: flex;
    flex-wrap: wrap;
    gap: var(--space-12);
    align-items: center;
    justify-content: space-between;
    padding: var(--space-20) var(--space-24);
}

.access__panel-head--flat {
    padding: 0;
}

.access__h2 {
    margin: 0;
    font: var(--text-card-section);
    color: var(--ink);
    letter-spacing: var(--tracking-card-section);
}

.access__h3 {
    margin: 0;
    font: var(--text-card-title);
    color: var(--ink);
}

.access__h3--icon {
    display: flex;
    gap: var(--space-8);
    align-items: center;
}

.access__h3--icon svg {
    color: var(--primary);
}

.access__scroll {
    overflow-x: auto;
}

.access__table {
    width: 100%;
    border-collapse: collapse;
}

.access__table th {
    padding: var(--space-12) var(--space-10);
    font: var(--text-tag);
    color: var(--text-muted);
    text-align: left;
    white-space: nowrap;
    background: var(--surface-subtle-2);
}

.access__table td {
    padding: var(--space-14) var(--space-10);
    vertical-align: middle;
    border-top: var(--line) solid var(--divider);
}

.access__row--warn td {
    background: var(--warning-bg-2);
}

.access__person {
    display: flex;
    gap: var(--space-10);
    align-items: center;
}

.access__nobody {
    box-sizing: border-box;
    display: flex;
    flex: 0 0 auto;
    align-items: center;
    justify-content: center;
    width: var(--avatar-lg);
    height: var(--avatar-lg);
    color: var(--warning-text);
    border: var(--line-bold) dashed var(--warning-border);
    border-radius: var(--radius-pill);
}

.access__who {
    display: flex;
    flex-direction: column;
    gap: var(--nudge);
}

.access__who strong {
    font: var(--text-body);
    font-weight: 700;
    color: var(--ink);
}

.access__login {
    font: var(--text-tag);
    white-space: nowrap;
    font-weight: 600;
    color: var(--text-muted);
}

.access__note {
    font: var(--text-caption);
    font-weight: 700;
}

.access__note--warn {
    color: var(--warning-text);
}

.access__muted {
    font: var(--text-small);
    color: var(--text-muted);
}

.access__role :deep(.px-popover__toggle) {
    gap: var(--space-4);
    height: var(--role-chip);
    padding: 0 var(--space-10) 0 var(--space-14);
    font: var(--text-tag);
    font-weight: 800;
    border: 0;
    border-radius: var(--radius-pill);
}

.access__role--primary :deep(.px-popover__toggle) {
    color: var(--primary-hover);
    background: var(--primary-soft);
}

.access__role--success :deep(.px-popover__toggle) {
    color: var(--success-text);
    background: var(--success-bg);
}

.access__role--neutral :deep(.px-popover__toggle) {
    color: var(--text-2);
    background: var(--bg-page);
}

.access__menu-title {
    padding: var(--space-4) var(--space-10);
    font: var(--text-caption);
    color: var(--text-muted);
}

.access__menu-item {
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

.access__menu-item:disabled {
    cursor: default;
}

.access__menu-item:hover:not(:disabled) {
    background: var(--surface-subtle);
}

.access__menu-item[aria-pressed='true'] {
    color: var(--primary-hover);
    background: var(--primary-tint);
}

.access__sections {
    display: flex;
    flex-wrap: wrap;
    gap: var(--space-6);
}

.access__section {
    display: inline-flex;
    white-space: nowrap;
    gap: var(--space-4);
    align-items: center;
    padding: var(--space-4) var(--space-10);
    font: var(--text-caption);
    font-weight: 700;
    color: var(--text-2);
    background: var(--surface-subtle);
    border: var(--line) solid var(--border);
    border-radius: var(--radius-8);
}

.access__norole {
    display: flex;
    gap: var(--space-12);
    align-items: center;
    justify-content: space-between;
}

.access__activity {
    white-space: nowrap;
}

.access__hosting {
    font: var(--text-small);
    font-weight: 700;
    color: var(--text-2);
}

.access__matrix {
    width: 100%;
    border-collapse: collapse;
}

.access__matrix thead th {
    padding: 0 var(--space-8) var(--space-8);
    font: var(--text-caption);
    font-weight: 700;
    color: var(--text-muted);
}

.access__matrix tbody th {
    padding: var(--space-10) var(--space-8) var(--space-10) 0;
    font: var(--text-small);
    font-weight: 600;
    color: var(--text-strong);
    text-align: left;
    border-top: var(--line) solid var(--divider);
}

.access__matrix td {
    padding: var(--space-10) var(--space-8);
    text-align: center;
    border-top: var(--line) solid var(--divider);
}

.access__yes {
    color: var(--success-text);
}

.access__no {
    color: var(--text-disabled);
}

.access__cell-note {
    font: var(--text-caption);
    font-weight: 700;
    color: var(--text-2);
}

.access__caption {
    font: var(--text-caption);
}

.access__pending {
    display: flex;
    flex-direction: column;
    gap: var(--space-4);
}

.access__pending strong {
    font: var(--text-small);
    font-weight: 700;
    color: var(--ink);
}

.access__pending-actions {
    display: flex;
    gap: var(--space-8);
    align-items: center;
    margin-top: var(--space-8);
}

.access__link {
    font: var(--text-small);
    font-weight: 700;
    color: var(--primary);
}

.access__space {
    display: flex;
    gap: var(--space-12);
    align-items: center;
    padding: var(--space-12);
    background: var(--surface-subtle);
    border-radius: var(--radius-14);
}

.access__space-icon {
    display: flex;
    align-items: center;
    justify-content: center;
    width: var(--icon-tile);
    height: var(--icon-tile);
    color: var(--primary-hover);
    background: var(--primary-soft);
    border-radius: var(--radius-10);
}

.access__space-icon--locked {
    color: var(--warning-text);
    background: var(--warning-bg);
}

.access__space-text {
    display: flex;
    flex: 1;
    flex-direction: column;
    gap: var(--nudge);
}

.access__space-text strong {
    font: var(--text-small);
    font-weight: 800;
    color: var(--ink);
}

.access__space-text .access__muted {
    font: var(--text-caption);
}

.access__add {
    display: flex;
    gap: var(--space-6);
    align-items: center;
    justify-content: center;
    height: var(--control-sm);
    font: var(--text-small);
    font-weight: 700;
    color: var(--text-disabled);
    background: transparent;
    border: var(--line) dashed var(--border-dashed);
    border-radius: var(--radius-12);
}

.access__form {
    display: flex;
    flex-direction: column;
    gap: var(--space-16);
}

.access__roles {
    display: flex;
    flex-wrap: wrap;
    gap: var(--space-12);
    padding: 0;
    margin: 0;
    border: 0;
}

.access__legend {
    padding: 0;
    margin-bottom: var(--space-8);
    font: var(--text-small);
    font-weight: 700;
    color: var(--ink);
}

.access__radio {
    display: flex;
    gap: var(--space-6);
    align-items: center;
    font: var(--text-small);
}
</style>
