<script setup lang="ts">
import { FileText, Plus, Trash2 } from 'lucide-vue-next';
import { ref } from 'vue';

import AppHeader from '../layout/AppHeader.vue';
import AppRail from '../layout/AppRail.vue';
import type { SectionId } from '../layout/sections';
import {
    PxAvatar,
    PxBadge,
    PxBanner,
    PxButton,
    PxCard,
    PxChip,
    PxEmptyState,
    PxIconButton,
    PxInput,
    PxKbd,
    PxModal,
    PxSegmented,
} from '../ui';
import ShowcaseSection from './ShowcaseSection.vue';

// Все данные на витрине выдуманные.
const mode = ref<'view' | 'markdown'>('view');
const title = ref('');
const filterMine = ref(true);
const filterOverdue = ref(false);
const modalOpen = ref(false);
const bannerVisible = ref(true);
const section = ref<SectionId>('docs');
const query = ref('');
</script>

<template>
    <main class="showcase">
        <header class="showcase__head">
            <p class="showcase__overline">Pixo Workspace</p>
            <h1 class="showcase__title">Витрина компонентов</h1>
            <p class="showcase__lead">
                Px-компоненты на токенах ДС PixoPro. Страница есть только в dev-сборке.
            </p>
        </header>

        <ShowcaseSection
            title="PxButton"
            note="Одна primary на экран, карточку или модалку."
        >
            <PxButton>Создать документ</PxButton>
            <PxButton variant="secondary">Отмена</PxButton>
            <PxButton variant="outline">
                <template #icon>
                    <Plus
                        :size="18"
                        :stroke-width="2"
                        aria-hidden="true"
                    />
                </template>
                Добавить
            </PxButton>
            <PxButton variant="danger">
                <template #icon>
                    <Trash2
                        :size="18"
                        :stroke-width="2"
                        aria-hidden="true"
                    />
                </template>
                Удалить
            </PxButton>
            <PxButton variant="ghost">Вся история</PxButton>
            <PxButton loading>Сохраняем</PxButton>
            <PxButton disabled>Недоступно</PxButton>
            <PxButton size="sm">Компактная</PxButton>
            <PxButton size="lg">Крупная</PxButton>
        </ShowcaseSection>

        <ShowcaseSection title="PxIconButton">
            <PxIconButton label="Создать документ">
                <Plus
                    :size="18"
                    :stroke-width="2"
                    aria-hidden="true"
                />
            </PxIconButton>
            <PxIconButton
                label="Создать документ"
                variant="outline"
            >
                <Plus
                    :size="18"
                    :stroke-width="2"
                    aria-hidden="true"
                />
            </PxIconButton>
            <PxIconButton
                label="Документы"
                size="md"
                active
            >
                <FileText
                    :size="22"
                    :stroke-width="2"
                    aria-hidden="true"
                />
            </PxIconButton>
        </ShowcaseSection>

        <ShowcaseSection title="PxInput">
            <div class="showcase__field">
                <PxInput
                    v-model="title"
                    label="Название документа"
                    placeholder="Например, Выплаты через СБП"
                    hint="Станет именем файла"
                />
            </div>
            <div class="showcase__field">
                <PxInput
                    model-value="docs/../secret"
                    label="Путь"
                    error="Путь не может выходить за пределы пространства"
                />
            </div>
            <div class="showcase__field">
                <PxInput
                    model-value="main"
                    label="Ветка"
                    disabled
                />
            </div>
        </ShowcaseSection>

        <ShowcaseSection title="PxSegmented">
            <PxSegmented
                v-model="mode"
                label="Режим документа"
                :options="[
                    { value: 'view', label: 'Просмотр' },
                    { value: 'markdown', label: 'Markdown' },
                ]"
            />
        </ShowcaseSection>

        <ShowcaseSection title="PxChip">
            <PxChip>#выплаты</PxChip>
            <PxChip>#сбп</PxChip>
            <PxChip
                v-model:selected="filterMine"
                selectable
            >
                Мои задачи
            </PxChip>
            <PxChip
                v-model:selected="filterOverdue"
                selectable
            >
                Просроченные
            </PxChip>
        </ShowcaseSection>

        <ShowcaseSection
            title="PxBadge"
            note="Тон задаёт вызывающий; карта статусов задач появится в core."
        >
            <PxBadge tone="primary">К работе</PxBadge>
            <PxBadge tone="success">В работе</PxBadge>
            <PxBadge tone="violet">На ревью</PxBadge>
            <PxBadge tone="warning">Заблокировано</PxBadge>
            <PxBadge tone="danger">Конфликт</PxBadge>
            <PxBadge>Готово</PxBadge>
        </ShowcaseSection>

        <ShowcaseSection title="PxAvatar">
            <PxAvatar
                name="Иван Петров"
                size="sm"
            />
            <PxAvatar name="Мария Смирнова" />
            <PxAvatar
                name="Анна Кузнецова"
                size="lg"
            />
            <PxAvatar
                name="Агент сводок"
                kind="agent"
            />
        </ShowcaseSection>

        <ShowcaseSection title="PxCard">
            <PxCard
                variant="list"
                class="showcase__card"
            >
                <PxBadge tone="success">В работе</PxBadge>
                <p class="showcase__card-title">Выплаты исполнителям через СБП</p>
                <PxCard variant="subtle">
                    <span class="showcase__muted">TASK-0142 · Иван Петров</span>
                </PxCard>
            </PxCard>
        </ShowcaseSection>

        <ShowcaseSection title="PxBanner">
            <div class="showcase__stack">
                <PxBanner
                    v-if="bannerVisible"
                    title="Есть неотправленные изменения"
                    closable
                    @close="bannerVisible = false"
                >
                    Они уйдут в репозиторий при следующей синхронизации.
                </PxBanner>
                <PxBanner tone="success">Синхронизировано 2 минуты назад.</PxBanner>
                <PxBanner
                    tone="warning"
                    title="Нет связи с репозиторием"
                >
                    Работаем офлайн, изменения сохраняются локально.
                    <template #action>
                        <PxButton
                            variant="outline"
                            size="sm"
                        >
                            Повторить
                        </PxButton>
                    </template>
                </PxBanner>
                <PxBanner
                    tone="danger"
                    title="Конфликт в документе"
                >
                    Файл изменили одновременно на двух устройствах.
                </PxBanner>
            </div>
        </ShowcaseSection>

        <ShowcaseSection title="PxModal">
            <PxButton @click="modalOpen = true">Открыть модалку</PxButton>
            <PxModal
                v-model:open="modalOpen"
                title="Удалить документ?"
            >
                Документ «Выплаты через СБП» удалится из пространства. Его можно вернуть из истории.
                <template #footer>
                    <PxButton
                        variant="secondary"
                        @click="modalOpen = false"
                    >
                        Отмена
                    </PxButton>
                    <PxButton @click="modalOpen = false">Удалить</PxButton>
                </template>
            </PxModal>
        </ShowcaseSection>

        <ShowcaseSection title="PxEmptyState и PxKbd">
            <PxEmptyState
                class="showcase__wide"
                title="Документов пока нет"
                text="Создайте первый документ или откройте поиск по Ctrl K."
            >
                <template #icon>
                    <FileText
                        :size="24"
                        :stroke-width="2"
                        aria-hidden="true"
                    />
                </template>
                <template #action>
                    <PxButton>Создать документ</PxButton>
                </template>
            </PxEmptyState>
            <PxKbd>Ctrl K</PxKbd>
        </ShowcaseSection>

        <ShowcaseSection title="Каркас: левая полоса и шапка">
            <div class="showcase__frame">
                <AppRail
                    v-model:active="section"
                    user-name="Мария Петрова"
                />
                <div class="showcase__frame-main">
                    <AppHeader
                        v-model:query="query"
                        :breadcrumbs="['docs', 'Выплаты', 'СБП — спецификация']"
                        :pending-changes="2"
                    />
                </div>
            </div>
        </ShowcaseSection>
    </main>
</template>

<style scoped>
.showcase {
    display: flex;
    flex-direction: column;
    gap: var(--space-20);
    max-width: var(--container-app);
    padding: var(--space-32) var(--space-48);
    margin: 0 auto;
}

.showcase__head {
    display: flex;
    flex-direction: column;
    gap: var(--space-8);
}

.showcase__overline {
    margin: 0;
    font: var(--text-overline);
    color: var(--text-muted);
    letter-spacing: var(--tracking-overline);
    text-transform: uppercase;
}

.showcase__title {
    margin: 0;
    font: var(--text-page-title);
    color: var(--ink);
    letter-spacing: var(--tracking-page-title);
}

.showcase__lead {
    margin: 0;
    font: var(--text-body);
    color: var(--text-2);
}

.showcase__field {
    flex: 1 1 0;
    align-self: flex-start;
    min-width: 0;
}

.showcase__stack,
.showcase__wide {
    flex: 1 1 100%;
}

.showcase__stack {
    display: flex;
    flex-direction: column;
    gap: var(--space-12);
}

.showcase__card {
    flex: 0 1 var(--sidebar-summary);
}

.showcase__card-title {
    margin: 0;
    font: var(--text-card-title);
    color: var(--ink);
    letter-spacing: var(--tracking-card-title);
}

.showcase__muted {
    font: var(--text-caption);
    color: var(--text-muted);
}

.showcase__frame {
    display: flex;
    flex: 1 1 100%;
    height: calc(var(--rail-w) * 6);
    overflow: hidden;
    background: var(--bg-page);
    border: var(--line) solid var(--border);
    border-radius: var(--radius-16);
}

.showcase__frame-main {
    display: flex;
    flex: 1;
    flex-direction: column;
    min-width: 0;
}
</style>
