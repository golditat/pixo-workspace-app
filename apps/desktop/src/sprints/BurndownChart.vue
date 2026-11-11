<script setup lang="ts">
import { type Burndown, dayMonth } from '@pixo/core';
import { computed } from 'vue';

// Burndown спринта (M4): остаток SP по дням и идеальная линия. Размеры — в единицах viewBox.
const { burndown } = defineProps<{ burndown: Burndown }>();

const W = 640;
const H = 220;
const PAD = { left: 40, right: 16, top: 16, bottom: 28 };

const max = computed(() =>
    Math.max(1, burndown.total, ...burndown.days.map((d) => d.remaining ?? 0)),
);
const step = computed(() =>
    burndown.days.length > 1 ? (W - PAD.left - PAD.right) / (burndown.days.length - 1) : 0,
);
function x(i: number): number {
    return PAD.left + i * step.value;
}
function y(value: number): number {
    return PAD.top + (1 - value / max.value) * (H - PAD.top - PAD.bottom);
}

const ideal = computed(() => burndown.days.map((d, i) => `${x(i)},${y(d.ideal)}`).join(' '));
const fact = computed(() =>
    burndown.days
        .map((d, i) => (d.remaining === null ? null : `${x(i)},${y(d.remaining)}`))
        .filter((p): p is string => p !== null)
        .join(' '),
);
const lastFact = computed(() => {
    const days = burndown.days;
    for (let i = days.length - 1; i >= 0; i -= 1) {
        const r = days[i]?.remaining;
        if (r !== null && r !== undefined) return { i, value: r };
    }
    return null;
});
const ticks = computed(() => [0, Math.round(max.value / 2), max.value]);
/** Подписи дат — первая, последняя и примерно каждая неделя. */
const labels = computed(() =>
    burndown.days
        .map((d, i) => ({ i, text: dayMonth(d.date) }))
        .filter(({ i }) => i === 0 || i === burndown.days.length - 1 || i % 7 === 0),
);

function sp(value: number): string {
    return String(Math.round(value * 10) / 10).replace('.', ',');
}

const summary = computed(() => {
    const last = lastFact.value;
    if (!last) return `Спринт ещё не начался. Всего ${sp(burndown.total)} SP.`;
    const day = burndown.days[last.i];
    return `Осталось ${sp(last.value)} из ${sp(burndown.total)} SP на ${dayMonth(day?.date ?? '')}, по плану — ${sp(day?.ideal ?? 0)}.`;
});
</script>

<template>
    <figure class="burndown">
        <svg
            class="burndown__svg"
            :viewBox="`0 0 ${W} ${H}`"
            role="img"
            :aria-label="`Burndown. ${summary}`"
        >
            <g class="burndown__grid">
                <line
                    v-for="tick in ticks"
                    :key="tick"
                    :x1="PAD.left"
                    :x2="W - PAD.right"
                    :y1="y(tick)"
                    :y2="y(tick)"
                />
            </g>
            <text
                v-for="tick in ticks"
                :key="`t${tick}`"
                class="burndown__axis"
                :x="PAD.left - 8"
                :y="y(tick) + 4"
                text-anchor="end"
            >
                {{ tick }}
            </text>
            <text
                v-for="label in labels"
                :key="`d${label.i}`"
                class="burndown__axis"
                :x="x(label.i)"
                :y="H - 8"
                :text-anchor="
                    label.i === 0
                        ? 'start'
                        : label.i === burndown.days.length - 1
                          ? 'end'
                          : 'middle'
                "
            >
                {{ label.text }}
            </text>
            <polyline
                class="burndown__ideal"
                :points="ideal"
            />
            <polyline
                v-if="fact"
                class="burndown__fact"
                :points="fact"
            />
            <circle
                v-if="lastFact"
                class="burndown__dot"
                :cx="x(lastFact.i)"
                :cy="y(lastFact.value)"
                r="4"
            />
        </svg>
        <figcaption class="burndown__caption">
            <span class="burndown__legend">
                <span
                    class="burndown__swatch burndown__swatch--fact"
                    aria-hidden="true"
                />
                Осталось
            </span>
            <span class="burndown__legend">
                <span
                    class="burndown__swatch burndown__swatch--ideal"
                    aria-hidden="true"
                />
                Идеально
            </span>
            <span class="burndown__summary">{{ summary }}</span>
        </figcaption>
    </figure>
</template>

<style scoped>
.burndown {
    display: flex;
    flex-direction: column;
    gap: var(--space-12);
    margin: 0;
}

.burndown__svg {
    width: 100%;
    height: auto;
}

.burndown__grid line {
    stroke: var(--divider);
    stroke-width: 1;
}

.burndown__axis {
    font: var(--text-caption);
    fill: var(--text-muted);
}

.burndown__ideal {
    fill: none;
    stroke: var(--chart-2);
    stroke-dasharray: 6 6;
    stroke-width: 2;
}

.burndown__fact {
    fill: none;
    stroke: var(--chart-1);
    stroke-linejoin: round;
    stroke-width: 3;
}

.burndown__dot {
    fill: var(--chart-1);
}

.burndown__caption {
    display: flex;
    flex-wrap: wrap;
    gap: var(--space-16);
    align-items: center;
    font: var(--text-small);
    color: var(--text-2);
}

.burndown__legend {
    display: inline-flex;
    gap: var(--space-6);
    align-items: center;
    font-weight: 700;
}

.burndown__swatch {
    width: var(--space-16);
    height: 0;
    border-top: var(--line-bold) solid var(--chart-1);
}

.burndown__swatch--ideal {
    border-top-style: dashed;
    border-top-color: var(--chart-2);
}

.burndown__summary {
    margin-left: auto;
}
</style>
