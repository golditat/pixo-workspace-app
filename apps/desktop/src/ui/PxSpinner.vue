<script setup lang="ts">
// Единственная бесконечная анимация, которую разрешает ДС.
</script>

<template>
    <span
        class="px-spinner"
        aria-hidden="true"
    />
</template>

<style scoped>
.px-spinner {
    display: inline-block;
    flex-shrink: 0;
    width: var(--spinner);
    height: var(--spinner);
    border: var(--line-bold) solid currentcolor;
    border-right-color: transparent;
    border-radius: var(--radius-pill);
    animation: px-spin 0.8s linear infinite;
}

@keyframes px-spin {
    to {
        transform: rotate(360deg);
    }
}
</style>
