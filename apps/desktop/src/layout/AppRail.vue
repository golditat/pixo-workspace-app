<script setup lang="ts">
import { SlidersVertical } from 'lucide-vue-next';

import { PxAvatar, PxIconButton } from '../ui';
import { MAIN_SECTIONS, type SectionId } from './sections';

const { userName } = defineProps<{
    userName: string;
}>();

const active = defineModel<SectionId>('active', { required: true });
</script>

<template>
    <nav
        class="app-rail"
        aria-label="Разделы"
    >
        <div
            class="app-rail__logo"
            aria-hidden="true"
        >
            P
        </div>
        <PxIconButton
            v-for="section in MAIN_SECTIONS"
            :key="section.id"
            size="md"
            :label="section.label"
            :active="active === section.id"
            :aria-current="active === section.id ? 'page' : undefined"
            @click="active = section.id"
        >
            <component
                :is="section.icon"
                :size="22"
                :stroke-width="2"
                aria-hidden="true"
            />
        </PxIconButton>
        <div class="app-rail__spacer" />
        <PxIconButton
            size="md"
            label="Настройки пространства"
            :active="active === 'settings'"
            :aria-current="active === 'settings' ? 'page' : undefined"
            @click="active = 'settings'"
        >
            <SlidersVertical
                :size="22"
                :stroke-width="2"
                aria-hidden="true"
            />
        </PxIconButton>
        <PxAvatar
            :name="userName"
            size="lg"
        />
    </nav>
</template>

<style scoped>
.app-rail {
    display: flex;
    flex: 0 0 var(--rail-w);
    flex-direction: column;
    gap: var(--space-8);
    align-items: center;
    width: var(--rail-w);
    padding: var(--space-16) 0;
    background: var(--surface);
    border-right: var(--line) solid var(--border);
}

.app-rail__logo {
    display: flex;
    align-items: center;
    justify-content: center;
    width: var(--rail-logo);
    height: var(--rail-logo);
    margin-bottom: var(--space-16);
    font: var(--text-logo);
    color: var(--on-primary);
    background: var(--primary);
    border-radius: var(--radius-12);
}

.app-rail__spacer {
    flex: 1;
}
</style>
