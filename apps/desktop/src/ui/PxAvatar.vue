<script setup lang="ts">
import { Sparkles } from 'lucide-vue-next';
import { computed } from 'vue';

import { initials } from './initials';

// Человек — инициалы на primary-soft; агент — иконка на primary (ИИ в семействе primary).
const {
    name,
    size = 'md',
    kind = 'person',
} = defineProps<{
    name: string;
    size?: 'sm' | 'md' | 'lg';
    kind?: 'person' | 'agent';
}>();

const letters = computed(() => initials(name));
const iconSize = computed(() => ({ sm: 14, md: 16, lg: 20 })[size]);
</script>

<template>
    <span
        class="px-avatar"
        :class="[`px-avatar--${size}`, `px-avatar--${kind}`]"
        role="img"
        :aria-label="name"
        :title="name"
    >
        <Sparkles
            v-if="kind === 'agent'"
            :size="iconSize"
            :stroke-width="1.8"
            aria-hidden="true"
        />
        <template v-else>{{ letters }}</template>
    </span>
</template>

<style scoped>
.px-avatar {
    display: inline-flex;
    flex-shrink: 0;
    align-items: center;
    justify-content: center;
    width: var(--avatar-md);
    height: var(--avatar-md);
    font: var(--text-avatar);
    border-radius: var(--radius-pill);
}

.px-avatar--sm {
    width: var(--avatar-sm);
    height: var(--avatar-sm);
}

.px-avatar--lg {
    width: var(--avatar-lg);
    height: var(--avatar-lg);
    font: var(--text-avatar-lg);
}

.px-avatar--person {
    color: var(--primary-hover);
    background: var(--primary-soft);
}

.px-avatar--agent {
    color: var(--on-primary);
    background: var(--primary);
}
</style>
