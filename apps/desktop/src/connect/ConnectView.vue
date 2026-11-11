<script setup lang="ts">
import { FolderGit2, KeyRound, LogIn } from 'lucide-vue-next';
import { computed, onMounted, ref } from 'vue';

import { useConnectStore } from '../stores/connect';
import { PxBanner, PxButton, PxCard, PxInput, PxSpinner } from '../ui';

// Первый запуск (M1, п. 1): вход в GitLab → репозиторий данных → клон. Токен — только в keychain.
const emit = defineEmits<{ connected: [] }>();
const connect = useConnectStore();
const token = ref('');
const query = ref('');

onMounted(() => void connect.init());

/** Страница выпуска токена с нужными правами (GitLab подставит название и scopes). */
const tokenPage = computed(
    () =>
        `${connect.baseUrl.replace(/\/+$/, '')}/-/user_settings/personal_access_tokens?name=Pixo%20Workspace&scopes=api,write_repository`,
);

let timer: ReturnType<typeof setTimeout> | null = null;
function onSearch(): void {
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => void connect.search(query.value), 250);
}

async function submit(): Promise<void> {
    if (await connect.connect()) emit('connected');
}
</script>

<template>
    <div class="connect">
        <PxCard class="connect__card">
            <h1 class="connect__title">Подключите пространство</h1>
            <p class="connect__lead">
                Пространство — это репозиторий данных команды в GitLab: документы, задачи, спринты.
                Приложение работает с его копией на этом компьютере и синхронизирует изменения.
            </p>

            <PxBanner
                v-if="connect.error"
                tone="danger"
            >
                {{ connect.error }}
            </PxBanner>

            <template v-if="connect.step === 'sign-in'">
                <h2 class="connect__step">1. Вход в GitLab</h2>
                <PxInput
                    v-model="connect.baseUrl"
                    label="Адрес GitLab"
                    type="url"
                    hint="gitlab.com или адрес вашего GitLab"
                    @change="connect.init()"
                />
                <template v-if="connect.oauth">
                    <PxButton
                        :loading="connect.busy && connect.device === null"
                        :disabled="connect.busy"
                        @click="connect.signInWithOauth()"
                    >
                        <template #icon>
                            <LogIn
                                :size="18"
                                :stroke-width="2"
                                aria-hidden="true"
                            />
                        </template>
                        Войти через GitLab
                    </PxButton>
                    <div
                        v-if="connect.device"
                        class="connect__device"
                        role="status"
                    >
                        <span>Откройте страницу и введите код:</span>
                        <strong class="connect__code">{{ connect.device.userCode }}</strong>
                        <a
                            :href="
                                connect.device.verificationUriComplete ??
                                connect.device.verificationUri
                            "
                            target="_blank"
                            rel="noopener noreferrer"
                        >
                            {{ connect.device.verificationUri }}
                        </a>
                        <span class="connect__muted">Ждём подтверждения…</span>
                    </div>
                    <span class="connect__or">или</span>
                </template>
                <form
                    class="connect__form"
                    @submit.prevent="connect.signInWithToken(token)"
                >
                    <PxInput
                        v-model="token"
                        label="Токен доступа"
                        type="password"
                        placeholder="glpat-…"
                    />
                    <p class="connect__muted">
                        <a
                            :href="tokenPage"
                            target="_blank"
                            rel="noopener noreferrer"
                        >
                            Выпустить токен в GitLab
                        </a>
                        с правами <code>api</code> и <code>write_repository</code>. Токен хранится
                        только в связке ключей системы.
                    </p>
                    <PxButton
                        type="submit"
                        variant="secondary"
                        :loading="connect.busy"
                        :disabled="!token.trim()"
                    >
                        <template #icon>
                            <KeyRound
                                :size="18"
                                :stroke-width="2"
                                aria-hidden="true"
                            />
                        </template>
                        Войти токеном
                    </PxButton>
                </form>
            </template>

            <template v-else-if="connect.step === 'project' && connect.user">
                <h2 class="connect__step">2. Репозиторий данных</h2>
                <p class="connect__muted">
                    Вы вошли как {{ connect.user.name }} (@{{ connect.user.login }}).
                </p>
                <PxInput
                    v-model="query"
                    label="Найти проект"
                    type="search"
                    placeholder="knowledge"
                    @update:model-value="onSearch"
                />
                <fieldset class="connect__projects">
                    <legend class="visually-hidden">Проект</legend>
                    <p
                        v-if="connect.projects.length === 0"
                        class="connect__muted"
                    >
                        {{ connect.busy ? 'Ищем…' : 'Проектов не нашлось' }}
                    </p>
                    <label
                        v-for="item in connect.projects"
                        :key="item.path"
                        class="connect__project"
                        :class="{ 'connect__project--active': connect.project?.path === item.path }"
                    >
                        <input
                            type="radio"
                            name="project"
                            :checked="connect.project?.path === item.path"
                            @change="connect.choose(item)"
                        />
                        <FolderGit2
                            :size="18"
                            :stroke-width="1.8"
                            aria-hidden="true"
                        />
                        {{ item.path }}
                    </label>
                </fieldset>
                <PxInput
                    v-if="connect.project"
                    v-model="connect.folder"
                    label="Папка на этом компьютере"
                    hint="Сюда приложение склонирует репозиторий"
                />
                <PxButton
                    :disabled="!connect.project || !connect.folder.trim() || connect.busy"
                    @click="submit"
                >
                    Подключить
                </PxButton>
            </template>

            <div
                v-else-if="connect.step === 'cloning'"
                class="connect__cloning"
                role="status"
            >
                <PxSpinner />
                Клонируем {{ connect.project?.path }}…
            </div>
        </PxCard>
    </div>
</template>

<style scoped>
.connect {
    display: flex;
    justify-content: center;
    padding: var(--space-48) var(--space-24);
}

.connect__card {
    display: flex;
    flex-direction: column;
    gap: var(--space-16);
    width: 100%;
    max-width: var(--connect-w);
}

.connect__title {
    margin: 0;
    font: var(--text-detail-title);
    color: var(--ink);
    letter-spacing: var(--tracking-detail-title);
}

.connect__lead {
    margin: 0;
    font: var(--text-body);
    color: var(--text-2);
}

.connect__step {
    margin: var(--space-8) 0 0;
    font: var(--text-card-title);
    color: var(--ink);
}

.connect__muted {
    margin: 0;
    font: var(--text-small);
    color: var(--text-muted);
}

.connect__or {
    font: var(--text-caption);
    color: var(--text-muted);
    text-align: center;
}

.connect__form {
    display: flex;
    flex-direction: column;
    gap: var(--space-12);
}

.connect__device {
    display: flex;
    flex-direction: column;
    gap: var(--space-6);
    padding: var(--space-16);
    font: var(--text-small);
    background: var(--primary-tint);
    border-radius: var(--radius-16);
}

.connect__code {
    font: var(--text-stat-value);
    color: var(--ink);
    letter-spacing: var(--tracking-stat-value);
}

.connect__projects {
    display: flex;
    flex-direction: column;
    gap: var(--space-4);
    max-height: var(--connect-list-h);
    padding: 0;
    margin: 0;
    overflow-y: auto;
    border: 0;
}

.connect__project {
    display: flex;
    gap: var(--space-10);
    align-items: center;
    min-height: var(--control-sm);
    padding: 0 var(--space-12);
    font: var(--text-small);
    font-weight: 600;
    color: var(--text-strong);
    cursor: pointer;
    border-radius: var(--radius-12);
}

.connect__project:hover {
    background: var(--surface-subtle);
}

.connect__project--active {
    background: var(--primary-tint);
}

.connect__cloning {
    display: flex;
    gap: var(--space-12);
    align-items: center;
    font: var(--text-body);
    color: var(--text-2);
}
</style>
