<script setup lang="ts">
const { title, note = undefined } = defineProps<{
    title: string;
    note?: string;
}>();

defineSlots<{ default?: () => unknown }>();
</script>

<template>
    <section
        class="showcase-section"
        :aria-label="title"
    >
        <h2 class="showcase-section__title">{{ title }}</h2>
        <p
            v-if="note"
            class="showcase-section__note"
        >
            {{ note }}
        </p>
        <div class="showcase-section__body">
            <slot />
        </div>
    </section>
</template>

<style scoped>
.showcase-section {
    display: flex;
    flex-direction: column;
    gap: var(--space-12);
    padding: var(--space-24);
    background: var(--surface);
    border: var(--line) solid var(--border);
    border-radius: var(--radius-24);
}

.showcase-section__title {
    margin: 0;
    font: var(--text-card-section);
    color: var(--ink);
    letter-spacing: var(--tracking-card-section);
}

.showcase-section__note {
    margin: 0;
    font: var(--text-small);
    color: var(--text-muted);
}

.showcase-section__body {
    display: flex;
    flex-wrap: wrap;
    gap: var(--space-16);
    align-items: center;
}
</style>
