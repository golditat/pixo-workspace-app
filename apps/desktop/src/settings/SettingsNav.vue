<script setup lang="ts">
// Разделы настроек пространства (M10). Готовы «Участники и доступ» (P-22) и «Агенты» (P-36);
// остальные — следующими задачами плана, пока неактивны.
import type { SettingsTab } from '../layout/sections';

const READY: readonly string[] = ['access', 'agents'];

const active = defineModel<SettingsTab>('active', { required: true });

const ITEMS = [
    { id: 'general', label: 'Общее' },
    { id: 'statuses', label: 'Статусы и типы' },
    { id: 'priority', label: 'Приоритизация' },
    { id: 'access', label: 'Участники и доступ' },
    { id: 'agents', label: 'Агенты' },
    { id: 'integrations', label: 'Интеграции' },
] as const;
</script>

<template>
    <nav
        class="settings-nav"
        aria-label="Разделы настроек"
    >
        <span class="settings-nav__title">Настройки</span>
        <button
            v-for="item in ITEMS"
            :key="item.id"
            type="button"
            class="settings-nav__item"
            :class="{ 'settings-nav__item--active': item.id === active }"
            :aria-current="item.id === active ? 'page' : undefined"
            :disabled="!READY.includes(item.id)"
            :title="READY.includes(item.id) ? undefined : 'Появится в следующих версиях'"
            @click="active = item.id as SettingsTab"
        >
            {{ item.label }}
        </button>
        <span class="settings-nav__spacer" />
        <p class="settings-nav__note">
            Настройки — это файлы workspace.yml, access.yml и agents/. Сохранение открывает MR на
            утверждение администратора.
        </p>
    </nav>
</template>

<style scoped>
.settings-nav {
    display: flex;
    flex-direction: column;
    gap: var(--nudge);
    height: 100%;
    padding: var(--space-24) var(--space-12);
}

.settings-nav__title {
    padding: 0 var(--space-14) var(--space-12);
    font: var(--text-overline);
    color: var(--text-muted);
    letter-spacing: var(--tracking-overline);
    text-transform: uppercase;
}

.settings-nav__item {
    display: flex;
    align-items: center;
    height: var(--control-sm);
    padding: 0 var(--space-14);
    font: var(--text-body);
    font-weight: 600;
    color: var(--text-2);
    text-align: left;
    cursor: pointer;
    background: transparent;
    border: 0;
    border-radius: var(--radius-12);
}

.settings-nav__item:disabled {
    color: var(--text-disabled);
    cursor: default;
}

.settings-nav__item--active {
    font-weight: 800;
    color: var(--primary-hover);
    background: var(--primary-soft);
}

.settings-nav__spacer {
    flex: 1;
}

.settings-nav__note {
    padding: var(--space-14);
    margin: var(--space-16) var(--space-4) 0;
    font: var(--text-caption);
    color: var(--text-muted);
    background: var(--surface-subtle);
    border-radius: var(--radius-16);
}
</style>
