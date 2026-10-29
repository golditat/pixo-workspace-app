<script setup lang="ts">
defineSlots<{ default?: () => unknown }>();
</script>

<template>
    <kbd class="px-kbd"><slot /></kbd>
</template>

<style scoped>
.px-kbd {
    flex-shrink: 0;
    padding: var(--space-4) var(--space-8);
    font: var(--text-caption);
    font-weight: 700;
    color: var(--text-2);
    white-space: nowrap;
    background: var(--bg-page);
    border-radius: var(--radius-8);
}
</style>
