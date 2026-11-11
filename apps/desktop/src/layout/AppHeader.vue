<script setup lang="ts">
import { Check, ChevronRight, CircleAlert, RefreshCw, Search, WifiOff } from 'lucide-vue-next';
import { computed, onBeforeUnmount, onMounted, useTemplateRef } from 'vue';

import type { SyncTone } from '../sync/types';
import { PxButton, PxInput, PxKbd } from '../ui';

const {
    breadcrumbs = [],
    pendingChanges = 0,
    syncStatus = '',
    syncTone = 'ok',
    syncing = false,
    syncDisabled = false,
    conflict = false,
} = defineProps<{
    // Путь к открытому документу: последний элемент — сам документ.
    breadcrumbs?: string[];
    // Сколько локальных изменений ждут отправки.
    pendingChanges?: number;
    // «Синхронизировано 2 минуты назад», «Нет сети — работаем локально».
    syncStatus?: string;
    syncTone?: SyncTone;
    syncing?: boolean;
    syncDisabled?: boolean;
    // Есть конфликт — показать кнопку «Решить».
    conflict?: boolean;
}>();

const statusIcon = computed(
    () => ({ none: null, ok: Check, offline: WifiOff, problem: CircleAlert })[syncTone],
);

const query = defineModel<string>('query', { default: '' });

const emit = defineEmits<{ sync: []; resolve: [] }>();

const search = useTemplateRef<InstanceType<typeof PxInput>>('search');

// Ctrl K (⌘K на macOS) ставит курсор в поиск откуда угодно.
function onKeydown(event: KeyboardEvent): void {
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        search.value?.focus();
    }
}

onMounted(() => window.addEventListener('keydown', onKeydown));
onBeforeUnmount(() => window.removeEventListener('keydown', onKeydown));
</script>

<template>
    <header class="app-header">
        <nav
            class="app-header__crumbs"
            aria-label="Путь к документу"
        >
            <template
                v-for="(crumb, index) in breadcrumbs"
                :key="index"
            >
                <ChevronRight
                    v-if="index > 0"
                    :size="14"
                    :stroke-width="1.8"
                    aria-hidden="true"
                />
                <span
                    class="app-header__crumb"
                    :class="{ 'app-header__crumb--current': index === breadcrumbs.length - 1 }"
                    :aria-current="index === breadcrumbs.length - 1 ? 'page' : undefined"
                >
                    {{ crumb }}
                </span>
            </template>
        </nav>
        <slot name="search">
            <PxInput
                ref="search"
                v-model="query"
                class="app-header__search"
                type="search"
                size="sm"
                label="Поиск"
                hide-label
                placeholder="Поиск или вопрос к базе знаний"
            >
                <template #prefix>
                    <Search
                        :size="18"
                        :stroke-width="2"
                        aria-hidden="true"
                    />
                </template>
                <template #suffix>
                    <PxKbd>Ctrl K</PxKbd>
                </template>
            </PxInput>
        </slot>
        <span
            v-if="syncStatus"
            class="app-header__status"
            :class="`app-header__status--${syncTone}`"
            role="status"
        >
            <component
                :is="statusIcon"
                v-if="statusIcon && !syncing"
                :size="14"
                :stroke-width="1.8"
                aria-hidden="true"
            />
            {{ syncStatus }}
        </span>
        <slot name="actions" />
        <PxButton
            v-if="conflict"
            size="sm"
            @click="emit('resolve')"
        >
            Решить
        </PxButton>
        <PxButton
            variant="secondary"
            size="sm"
            :loading="syncing"
            :disabled="syncDisabled"
            @click="emit('sync')"
        >
            <template #icon>
                <RefreshCw
                    :size="18"
                    :stroke-width="2"
                    aria-hidden="true"
                />
            </template>
            Синхронизировать
            <span
                v-if="pendingChanges > 0"
                class="app-header__pending"
                :aria-label="`Изменений к отправке: ${pendingChanges}`"
            >
                {{ pendingChanges }}
            </span>
        </PxButton>
    </header>
</template>

<style scoped>
.app-header {
    display: flex;
    flex: 0 0 var(--header-workspace);
    gap: var(--space-16);
    align-items: center;
    height: var(--header-workspace);
    padding: 0 var(--space-24);
    background: var(--surface);
    border-bottom: var(--line) solid var(--border);
}

.app-header__crumbs {
    display: flex;
    flex: 1 1 auto;
    gap: var(--space-8);
    align-items: center;
    min-width: 0;
    font: var(--text-small);
    font-weight: 600;
    color: var(--text-muted);
}

.app-header__crumb {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
}

.app-header__crumb--current {
    font-weight: 700;
    color: var(--ink);
}

.app-header__search {
    flex: 0 1 var(--search-w);
}

.app-header__status {
    display: flex;
    flex: 0 1 auto;
    gap: var(--space-4);
    align-items: center;
    min-width: 0;
    overflow: hidden;
    font: var(--text-caption);
    font-weight: 600;
    color: var(--text-muted);
    text-overflow: ellipsis;
    white-space: nowrap;
}

.app-header__status--ok svg {
    color: var(--success-text);
}

.app-header__status--offline,
.app-header__status--problem {
    color: var(--warning-text);
}

.app-header__pending {
    padding: 0 var(--space-8);
    font: var(--text-caption);
    font-weight: 800;
    color: var(--primary-hover);
    background: var(--primary-soft);
    border-radius: var(--radius-pill);
}
</style>
