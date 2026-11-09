<script setup lang="ts">
import { lineDiff } from '@pixo/core';
import { computed } from 'vue';

import type { Proposal } from '../stores/launch';
import { PxBadge, type PxBadgeTone, PxButton, PxModal } from '../ui';

// Черновик агента (P-33): что он предлагает изменить и почему. Применить — коммит, отменить — без следа.
const { proposal, applying = false } = defineProps<{
    proposal: Proposal | null;
    applying?: boolean;
}>();

const emit = defineEmits<{ apply: []; discard: [] }>();

const open = computed({
    get: () => proposal !== null,
    set: (value) => {
        if (!value) emit('discard');
    },
});

const DECISION: Record<string, { label: string; tone: PxBadgeTone }> = {
    auto: { label: 'можно', tone: 'success' },
    review: { label: 'на утверждение', tone: 'warning' },
    deny: { label: 'отклонено', tone: 'danger' },
};

/** Изменённые строки с одной строкой контекста; пропуски — «…». */
function excerpt(before: string | null, after: string): { kind: string; text: string }[] {
    const lines = lineDiff(before ?? '', after);
    const keep = new Set<number>();
    lines.forEach((line, index) => {
        if (line.kind === 'same') return;
        for (let i = index - 1; i <= index + 1; i += 1) keep.add(i);
    });
    const out: { kind: string; text: string }[] = [];
    let gap = false;
    lines.forEach((line, index) => {
        if (!keep.has(index)) {
            gap = true;
            return;
        }
        if (gap && out.length > 0) out.push({ kind: 'gap', text: '…' });
        gap = false;
        out.push(line);
    });
    return out;
}

const changes = computed(() =>
    (proposal?.changes ?? []).map((change) => ({
        ...change,
        lines: excerpt(change.before, change.after),
    })),
);

function mark(kind: string): string {
    return kind === 'del' ? '−' : kind === 'add' ? '+' : ' ';
}
</script>

<template>
    <PxModal
        v-model:open="open"
        :title="proposal ? `Предложения: ${proposal.agent.label}` : ''"
        size="lg"
    >
        <p
            v-if="proposal?.summary"
            class="proposals__summary"
        >
            {{ proposal.summary }}
        </p>
        <p
            v-if="changes.length === 0"
            class="proposals__empty"
        >
            Агент ничего не предлагает изменить.
        </p>
        <template v-else>
            <p class="proposals__hint">
                Пока вы не нажали «Применить», файлы не изменены. Применённое уйдёт синхронизацией;
                что не разрешено вашей роли — на утверждение.
            </p>
            <section
                v-for="change in changes"
                :key="change.path"
                class="proposals__file"
                :aria-label="change.path"
            >
                <h3 class="proposals__path">
                    {{ change.path }}
                    <span
                        v-if="change.before === null"
                        class="proposals__new"
                        >новый файл</span
                    >
                </h3>
                <ul class="proposals__entries">
                    <li
                        v-for="(entry, index) in change.entries"
                        :key="index"
                        class="proposals__entry"
                    >
                        <PxBadge :tone="DECISION[entry.decision]?.tone ?? 'neutral'">
                            {{ DECISION[entry.decision]?.label ?? entry.decision }}
                        </PxBadge>
                        <span class="proposals__action">{{ entry.action }}</span>
                        <span class="proposals__why">{{ entry.why }}</span>
                    </li>
                </ul>
                <pre class="proposals__diff"><span
                        v-for="(line, index) in change.lines"
                        :key="index"
                        class="proposals__line"
                        :class="`proposals__line--${line.kind}`"
                    >{{ mark(line.kind) }} {{ line.text }}
</span></pre>
            </section>
        </template>
        <section
            v-if="proposal && proposal.denied.length > 0"
            class="proposals__denied"
            aria-label="Отклонено правилами"
        >
            <h3 class="proposals__path">Отклонено правилами</h3>
            <ul class="proposals__entries">
                <li
                    v-for="(entry, index) in proposal.denied"
                    :key="index"
                    class="proposals__entry"
                >
                    <PxBadge tone="danger">отклонено</PxBadge>
                    <span class="proposals__action">{{ entry.action }} · {{ entry.path }}</span>
                    <span class="proposals__why">{{ entry.reason }}</span>
                </li>
            </ul>
        </section>
        <template #footer>
            <PxButton
                variant="ghost"
                @click="emit('discard')"
            >
                Отменить
            </PxButton>
            <PxButton
                :disabled="changes.length === 0"
                :loading="applying"
                @click="emit('apply')"
            >
                Применить
            </PxButton>
        </template>
    </PxModal>
</template>

<style scoped>
.proposals__summary {
    margin: 0 0 var(--space-12);
    font: var(--text-body);
    color: var(--text-strong);
    white-space: pre-line;
}

.proposals__empty,
.proposals__hint {
    margin: 0 0 var(--space-16);
    font: var(--text-small);
    color: var(--text-2);
}

.proposals__file,
.proposals__denied {
    margin-bottom: var(--space-16);
}

.proposals__path {
    display: flex;
    gap: var(--space-8);
    align-items: center;
    margin: 0 0 var(--space-8);
    font: var(--text-small);
    font-weight: 700;
    color: var(--text-strong);
    overflow-wrap: anywhere;
}

.proposals__new {
    font: var(--text-caption);
    color: var(--text-2);
}

.proposals__entries {
    display: grid;
    gap: var(--space-8);
    padding: 0;
    margin: 0 0 var(--space-8);
    list-style: none;
}

.proposals__entry {
    display: flex;
    flex-wrap: wrap;
    gap: var(--space-8);
    align-items: baseline;
    font: var(--text-small);
}

.proposals__action {
    font: var(--text-caption);
    color: var(--text-2);
}

.proposals__why {
    flex-basis: 100%;
    color: var(--text-strong);
}

.proposals__diff {
    max-height: var(--compare-max);
    padding: var(--space-12);
    margin: 0;
    overflow: auto;
    font: var(--text-small);
    white-space: pre-wrap;
    background: var(--surface-subtle);
    border-radius: var(--radius-12);
}

.proposals__line {
    display: block;
    color: var(--text-strong);
}

.proposals__line--gap {
    color: var(--text-2);
}

.proposals__line--del {
    color: var(--danger-text);
    background: var(--danger-bg);
}

.proposals__line--add {
    color: var(--success-text);
    background: var(--success-bg);
}
</style>
