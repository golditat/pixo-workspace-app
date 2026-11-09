<script setup lang="ts">
import {
    formatScoreValue,
    type MatrixAxes,
    matrixMove,
    type MatrixPoint,
    stepValue,
} from '@pixo/core';
import { computed, ref } from 'vue';

// «Ценность × усилия» (M6, BL-6): точка — задача; вправо — больше усилий, вверх — больше ценности.
// Перетаскивание (или стрелки на точке) меняет критерии с округлением до допустимых значений.
const { points, axes, canEdit } = defineProps<{
    points: MatrixPoint[];
    axes: MatrixAxes;
    canEdit: boolean;
}>();

const emit = defineEmits<{
    move: [path: string, values: Record<string, number>];
    open: [path: string];
}>();

// Размеры — в единицах viewBox.
const W = 720;
const H = 440;
const PAD = { left: 56, right: 24, top: 24, bottom: 48 };

const maxX = computed(() => Math.max(1, ...points.map((p) => p.x)) * 1.15);
const maxY = computed(() => Math.max(1, ...points.map((p) => p.y)) * 1.15);
function sx(value: number): number {
    return PAD.left + (value / maxX.value) * (W - PAD.left - PAD.right);
}
function sy(value: number): number {
    return H - PAD.bottom - (value / maxY.value) * (H - PAD.top - PAD.bottom);
}
function fromScreen(px: number, py: number): { x: number; y: number } {
    return {
        x: ((px - PAD.left) / (W - PAD.left - PAD.right)) * maxX.value,
        y: ((H - PAD.bottom - py) / (H - PAD.top - PAD.bottom)) * maxY.value,
    };
}

function median(values: number[]): number {
    const sorted = [...values].sort((a, b) => a - b);
    const mid = Math.floor(sorted.length / 2);
    return sorted.length % 2
        ? (sorted[mid] ?? 0)
        : ((sorted[mid - 1] ?? 0) + (sorted[mid] ?? 0)) / 2;
}
/** Деление на четверти — по медианам: половина задач слева и справа, снизу и сверху. */
const midX = computed(() => median(points.map((p) => p.x)));
const midY = computed(() => median(points.map((p) => p.y)));

/** Круглые деления оси: шаг 1, 2 или 5 × 10ⁿ, около четырёх делений. */
function ticks(max: number): number[] {
    const raw = max / 4;
    const power = 10 ** Math.floor(Math.log10(raw));
    const step = ([1, 2, 5, 10].map((k) => k * power).find((k) => k >= raw) ?? raw) || 1;
    const list: number[] = [];
    for (let v = 0; v <= max + 1e-9; v += step) list.push(Math.round(v * 100) / 100);
    return list;
}
const ticksX = computed(() => ticks(maxX.value));
const ticksY = computed(() => ticks(maxY.value));

/** Сдвиг подписи по вертикали: близкие точки не должны закрывать подписи друг друга. */
const LINE = 16;
const labelShift = computed(() => {
    const shift = new Map<string, number>();
    const placed: { x: number; y: number }[] = [];
    for (const point of [...points].sort((a, b) => b.y - a.y || a.x - b.x)) {
        const x = sx(point.x);
        let y = sy(point.y);
        const base = y;
        while (placed.some((p) => Math.abs(p.x - x) < 90 && Math.abs(p.y - y) < LINE)) y += LINE;
        placed.push({ x, y });
        shift.set(point.path, y - base);
    }
    return shift;
});

function valueText(point: MatrixPoint): string {
    return `${axes.x.label} ${formatScoreValue(axes.x, point.x)}, ценность ${Math.round(point.y)}`;
}

// Перетаскивание: точка едет за курсором, на отпускании — ближайшие допустимые значения.
const svg = ref<SVGSVGElement | null>(null);
const dragging = ref<{ path: string; x: number; y: number } | null>(null);
function toViewBox(event: PointerEvent): { x: number; y: number } {
    const box = svg.value?.getBoundingClientRect();
    if (!box || box.width === 0) return { x: 0, y: 0 };
    return {
        x: ((event.clientX - box.left) / box.width) * W,
        y: ((event.clientY - box.top) / box.height) * H,
    };
}
function onDown(event: PointerEvent, point: MatrixPoint): void {
    if (!canEdit || event.button !== 0) return;
    (event.currentTarget as Element).setPointerCapture?.(event.pointerId);
    const at = toViewBox(event);
    dragging.value = { path: point.path, x: at.x, y: at.y };
}
function onMove(event: PointerEvent): void {
    if (!dragging.value) return;
    const at = toViewBox(event);
    dragging.value = { ...dragging.value, x: at.x, y: at.y };
}
function onUp(event: PointerEvent, point: MatrixPoint): void {
    const drag = dragging.value;
    dragging.value = null;
    if (!drag) return;
    const start = { x: sx(point.x), y: sy(point.y) };
    const at = toViewBox(event);
    // Щелчок без сдвига — открыть задачу.
    if (Math.hypot(at.x - start.x, at.y - start.y) < 4) {
        emit('open', point.path);
        return;
    }
    const target = fromScreen(at.x, at.y);
    const values = matrixMove(point, axes, {
        x: Math.max(0, target.x),
        y: Math.max(0, target.y),
    });
    if (Object.keys(values).length > 0) emit('move', point.path, values);
}
function position(point: MatrixPoint): { x: number; y: number } {
    const drag = dragging.value;
    return drag && drag.path === point.path ? drag : { x: sx(point.x), y: sy(point.y) };
}

// Клавиатура: ← → — усилия, ↑ ↓ — ценность, Enter — открыть.
const announce = ref('');
function onKey(event: KeyboardEvent, point: MatrixPoint): void {
    if (event.key === 'Enter') {
        emit('open', point.path);
        return;
    }
    if (!canEdit) return;
    const horizontal = event.key === 'ArrowRight' || event.key === 'ArrowLeft';
    const vertical = event.key === 'ArrowUp' || event.key === 'ArrowDown';
    if (!horizontal && !vertical) return;
    event.preventDefault();
    const field = horizontal ? axes.x : axes.adjust;
    const direction = event.key === 'ArrowRight' || event.key === 'ArrowUp' ? 1 : -1;
    const now = point.values[field.id] as number;
    const next = stepValue(field, now, direction);
    if (next === now) return;
    emit('move', point.path, { [field.id]: next });
    announce.value = `${point.label}: ${field.label} ${formatScoreValue(field, next)}`;
}
</script>

<template>
    <figure class="matrix">
        <svg
            ref="svg"
            class="matrix__svg"
            :viewBox="`0 0 ${W} ${H}`"
            role="group"
            aria-label="Ценность × усилия"
            @pointermove="onMove"
        >
            <rect
                class="matrix__quadrant matrix__quadrant--win"
                :x="PAD.left"
                :y="PAD.top"
                :width="Math.max(0, sx(midX) - PAD.left)"
                :height="Math.max(0, sy(midY) - PAD.top)"
            />
            <line
                class="matrix__mid"
                :x1="sx(midX)"
                :x2="sx(midX)"
                :y1="PAD.top"
                :y2="H - PAD.bottom"
            />
            <line
                class="matrix__mid"
                :x1="PAD.left"
                :x2="W - PAD.right"
                :y1="sy(midY)"
                :y2="sy(midY)"
            />
            <line
                class="matrix__axis"
                :x1="PAD.left"
                :x2="W - PAD.right"
                :y1="H - PAD.bottom"
                :y2="H - PAD.bottom"
            />
            <line
                class="matrix__axis"
                :x1="PAD.left"
                :x2="PAD.left"
                :y1="PAD.top"
                :y2="H - PAD.bottom"
            />
            <text
                class="matrix__corner"
                :x="PAD.left + 10"
                :y="PAD.top + 18"
            >
                Быстрые победы
            </text>
            <text
                class="matrix__corner"
                :x="W - PAD.right - 10"
                :y="PAD.top + 18"
                text-anchor="end"
            >
                Крупные ставки
            </text>
            <text
                class="matrix__corner"
                :x="PAD.left + 10"
                :y="H - PAD.bottom - 10"
            >
                Мелочи
            </text>
            <text
                class="matrix__corner"
                :x="W - PAD.right - 10"
                :y="H - PAD.bottom - 10"
                text-anchor="end"
            >
                Не сейчас
            </text>
            <text
                v-for="tick in ticksX"
                :key="`x${tick}`"
                class="matrix__tick"
                :x="sx(tick)"
                :y="H - PAD.bottom + 18"
                text-anchor="middle"
            >
                {{ String(tick).replace('.', ',') }}
            </text>
            <text
                v-for="tick in ticksY"
                :key="`y${tick}`"
                class="matrix__tick"
                :x="PAD.left - 8"
                :y="sy(tick) + 4"
                text-anchor="end"
            >
                {{ tick }}
            </text>
            <text
                class="matrix__label"
                :x="W - PAD.right"
                :y="H - 8"
                text-anchor="end"
            >
                {{ axes.x.label }} →
            </text>
            <text
                class="matrix__label"
                :x="PAD.left"
                :y="PAD.top - 8"
            >
                ↑ {{ axes.y.label }}
            </text>
            <g
                v-for="point in points"
                :key="point.path"
                class="matrix__point"
                :class="{
                    'matrix__point--ai': point.ai,
                    'matrix__point--drag': dragging?.path === point.path,
                    'matrix__point--edit': canEdit,
                }"
                tabindex="0"
                role="button"
                :aria-label="`${point.label} ${point.title}: ${valueText(point)}.${canEdit ? ' Стрелки меняют оценки, Enter открывает задачу.' : ''}`"
                :transform="`translate(${position(point).x} ${position(point).y})`"
                @pointerdown="onDown($event, point)"
                @pointerup="onUp($event, point)"
                @keydown="onKey($event, point)"
            >
                <title>{{ point.title }} — {{ valueText(point) }}</title>
                <circle r="9" />
                <text
                    class="matrix__name"
                    x="13"
                    :y="4 + (dragging?.path === point.path ? 0 : (labelShift.get(point.path) ?? 0))"
                >
                    {{ point.label }}
                </text>
            </g>
        </svg>
        <figcaption class="matrix__caption">
            Вправо — больше усилий, вверх — больше ценности. Четверти — по медианам.
            <template v-if="canEdit">
                Перетащите точку или выберите её и нажимайте стрелки: значения округляются до
                допустимых.
            </template>
        </figcaption>
        <p
            class="matrix__live"
            aria-live="polite"
        >
            {{ announce }}
        </p>
    </figure>
</template>

<style scoped>
.matrix {
    display: flex;
    flex-direction: column;
    gap: var(--space-12);
    padding: var(--space-20);
    margin: 0;
}

.matrix__svg {
    width: 100%;
    height: auto;
    touch-action: none;
}

.matrix__quadrant--win {
    fill: var(--success-bg);
    opacity: 0.6;
}

.matrix__mid {
    stroke: var(--border);
    stroke-dasharray: 4 4;
    stroke-width: 1;
}

.matrix__axis {
    stroke: var(--divider);
    stroke-width: 1;
}

.matrix__corner {
    font: var(--text-caption);
    font-weight: 800;
    fill: var(--text-muted);
}

.matrix__tick,
.matrix__label {
    font: var(--text-caption);
    fill: var(--text-muted);
}

.matrix__label {
    font-weight: 700;
}

.matrix__point {
    outline: none;
}

.matrix__point--edit {
    cursor: grab;
}

.matrix__point--drag {
    cursor: grabbing;
}

.matrix__point circle {
    fill: var(--chart-1);
    stroke: var(--surface);
    stroke-width: 2;
}

.matrix__point--ai circle {
    fill: var(--chart-3);
}

.matrix__point:focus-visible circle {
    stroke: var(--ink);
    stroke-width: 3;
}

.matrix__name {
    font: var(--text-caption);
    font-weight: 800;
    fill: var(--text-strong);
}

.matrix__caption {
    font: var(--text-small);
    color: var(--text-2);
}

.matrix__live {
    position: absolute;
    width: var(--line);
    height: var(--line);
    overflow: hidden;
    clip-path: inset(50%);
}
</style>
