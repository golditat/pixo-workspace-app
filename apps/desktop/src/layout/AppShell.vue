<script setup lang="ts">
// Каркас окна: полоса разделов слева, колонка раздела (дерево файлов — P-10), шапка и контент.
// Свод дерева — узкая полоса с кнопкой возврата (по итогам пилота: дерево не свернуть).
const { narrow = false } = defineProps<{ narrow?: boolean }>();

defineSlots<{
    rail?: () => unknown;
    sidebar?: () => unknown;
    header?: () => unknown;
    default?: () => unknown;
}>();
</script>

<template>
    <div class="app-shell">
        <slot name="rail" />
        <aside
            v-if="$slots.sidebar"
            class="app-shell__sidebar"
            :class="{ 'app-shell__sidebar--narrow': narrow }"
            aria-label="Файлы"
        >
            <slot name="sidebar" />
        </aside>
        <div class="app-shell__main">
            <slot name="header" />
            <main class="app-shell__content">
                <slot />
            </main>
        </div>
    </div>
</template>

<style scoped>
.app-shell {
    display: flex;
    height: 100%;
    min-height: 0;
}

.app-shell__sidebar {
    display: flex;
    flex: 0 0 var(--sidebar-files);
    flex-direction: column;
    padding: var(--space-16) var(--space-12);
    overflow: auto;
    background: var(--surface);
    border-right: var(--line) solid var(--border);
}

.app-shell__sidebar--narrow {
    flex: 0 0 auto;
    padding: var(--space-8);
}

.app-shell__main {
    display: flex;
    flex: 1;
    flex-direction: column;
    min-width: 0;
}

.app-shell__content {
    flex: 1;
    min-height: 0;
    padding: var(--space-24);
    overflow: auto;
}
</style>
