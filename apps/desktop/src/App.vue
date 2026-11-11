<script setup lang="ts">
import { FORMAT_VERSION } from '@pixo/core';
</script>

<template>
    <main class="app">
        <h1 class="app__title">Pixo Workspace</h1>
        <p class="app__meta">Формат данных v{{ FORMAT_VERSION }}</p>
    </main>
</template>

<style scoped>
.app {
    display: grid;
    place-content: center;
    gap: var(--px-space-2);
    min-height: 100vh;
    font-family: var(--px-font-family);
    color: var(--px-color-text);
    background: var(--px-color-bg);
}

.app__title {
    margin: 0;
    font-size: var(--px-font-size-xl);
}

.app__meta {
    margin: 0;
    color: var(--px-color-text-muted);
}
</style>
