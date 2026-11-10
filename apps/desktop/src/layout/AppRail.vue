<script setup lang="ts">
import { SlidersVertical } from 'lucide-vue-next';

import { PxAvatar, PxIconButton } from '../ui';
import { MAIN_SECTIONS, type SectionId } from './sections';

const { userName, counts = {} } = defineProps<{
    userName: string;
    // Счётчики на иконках разделов: сколько предложений агентов ждёт решения (P-35).
    counts?: Partial<Record<SectionId, number>>;
}>();

function label(id: SectionId, text: string): string {
    const n = counts[id] ?? 0;
    return n > 0 ? `${text}, ждут решения: ${n}` : text;
}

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
        <span
            v-for="section in MAIN_SECTIONS"
            :key="section.id"
            class="app-rail__item"
        >
            <PxIconButton
                size="md"
                :label="label(section.id, section.label)"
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
            <span
                v-if="(counts[section.id] ?? 0) > 0"
                class="app-rail__count"
                aria-hidden="true"
            >
                {{ (counts[section.id] ?? 0) > 99 ? '99+' : counts[section.id] }}
            </span>
        </span>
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

.app-rail__item {
    position: relative;
    display: inline-flex;
}

.app-rail__count {
    position: absolute;
    top: calc(-1 * var(--space-4));
    right: calc(-1 * var(--space-4));
    min-width: var(--space-20);
    padding: 0 var(--space-6);
    font: var(--text-caption);
    font-weight: 800;
    color: var(--on-primary);
    text-align: center;
    pointer-events: none;
    background: var(--primary);
    border: var(--line-bold) solid var(--surface);
    border-radius: var(--radius-pill);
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
