import type { BacklogRow, PrioritizationConfig, ScoreFieldInfo } from './backlog';

/**
 * Матрица «Ценность × усилия» (M6, BL-6): по X — усилия, по Y — ценность. RICE: X = effort,
 * Y = reach × impact; WSJF: X = job_size, Y = business_value + time_criticality + risk_reduction.
 * Перетаскивание меняет X-критерий и один критерий ценности (RICE — impact, WSJF —
 * business_value) с округлением до допустимых значений.
 */
export interface MatrixAxes {
    x: ScoreFieldInfo;
    /** Критерии ценности и как их сводить. */
    y: { fields: ScoreFieldInfo[]; op: 'product' | 'sum'; label: string };
    /** Какой критерий ценности меняет перетаскивание по вертикали. */
    adjust: ScoreFieldInfo;
}

const AXES: Record<string, { x: string; y: string[]; op: 'product' | 'sum'; adjust: string }> = {
    rice: { x: 'effort', y: ['reach', 'impact'], op: 'product', adjust: 'impact' },
    wsjf: {
        x: 'job_size',
        y: ['business_value', 'time_criticality', 'risk_reduction'],
        op: 'sum',
        adjust: 'business_value',
    },
};

/** Оси для фреймворка; ICE и своя формула — матрицы нет (`null`). */
export function matrixAxes(config: PrioritizationConfig): MatrixAxes | null {
    const spec = AXES[config.framework];
    if (!spec) return null;
    const field = new Map(config.columns.map((c) => [c.id, c]));
    const x = field.get(spec.x);
    const y = spec.y.map((id) => field.get(id));
    const adjust = field.get(spec.adjust);
    if (!x || !adjust || y.some((f) => !f)) return null;
    const fields = y as ScoreFieldInfo[];
    return {
        x,
        y: {
            fields,
            op: spec.op,
            label: fields.map((f) => f.label).join(spec.op === 'product' ? ' × ' : ' + '),
        },
        adjust,
    };
}

export interface MatrixPoint {
    path: string;
    label: string;
    title: string;
    x: number;
    y: number;
    /** Есть значения от ИИ, ждущие подтверждения. */
    ai: boolean;
    /** Текущие значения критериев матрицы. */
    values: Record<string, number>;
}

function combine(values: number[], op: 'product' | 'sum'): number {
    return op === 'product' ? values.reduce((a, b) => a * b, 1) : values.reduce((a, b) => a + b, 0);
}

/** Точки — задачи, у которых заданы все критерии матрицы. */
export function matrixPoints(rows: readonly BacklogRow[], axes: MatrixAxes): MatrixPoint[] {
    const ids = [axes.x.id, ...axes.y.fields.map((f) => f.id)];
    const points: MatrixPoint[] = [];
    for (const row of rows) {
        const values: Record<string, number> = {};
        let ai = false;
        for (const id of ids) {
            const value = row.values[id];
            if (!value) break;
            values[id] = value.value;
            ai ||= value.ai;
        }
        if (Object.keys(values).length !== ids.length) continue;
        points.push({
            path: row.path,
            label: row.label,
            title: row.title,
            x: values[axes.x.id] as number,
            y: combine(
                axes.y.fields.map((f) => values[f.id] as number),
                axes.y.op,
            ),
            ai,
            values,
        });
    }
    return points;
}

/** Шаг для критерия без перечисления: 0,5 для значений до 10, иначе 1. */
function stepOf(value: number): number {
    return Math.abs(value) < 10 ? 0.5 : 1;
}

/** Ближайшее допустимое значение: из перечисления или по шагу в пределах min…max. */
export function snapValue(field: ScoreFieldInfo, value: number): number {
    if (field.enum && field.enum.length > 0) {
        return field.enum.reduce((best, v) =>
            Math.abs(v - value) < Math.abs(best - value) ? v : best,
        );
    }
    const step = stepOf(value);
    let next = Math.round(value / step) * step;
    if (field.min !== undefined) next = Math.max(field.min, next);
    if (field.max !== undefined) next = Math.min(field.max, next);
    return Math.round(next * 1000) / 1000;
}

/** Соседнее допустимое значение вверх (+1) или вниз (−1) — для клавиатуры. */
export function stepValue(field: ScoreFieldInfo, value: number, direction: 1 | -1): number {
    if (field.enum && field.enum.length > 0) {
        const sorted = [...field.enum].sort((a, b) => a - b);
        const index = sorted.findIndex((v) => v >= value - 1e-9);
        const at = index === -1 ? sorted.length - 1 : index;
        const exact = Math.abs((sorted[at] ?? value) - value) < 1e-9;
        const next = direction > 0 ? (exact ? at + 1 : at) : at - 1;
        return sorted[Math.min(sorted.length - 1, Math.max(0, next))] as number;
    }
    return snapValue(field, value + direction * stepOf(value));
}

/**
 * Новые значения после перетаскивания в точку (x, y): X-критерий — ближайший допустимый к x;
 * критерий ценности подбирается так, чтобы ценность была ближе к y. Неизменённые не входят.
 */
export function matrixMove(
    point: MatrixPoint,
    axes: MatrixAxes,
    target: { x: number; y: number },
): Record<string, number> {
    const changes: Record<string, number> = {};
    const x = snapValue(axes.x, target.x);
    if (x !== point.values[axes.x.id]) changes[axes.x.id] = x;
    const others = axes.y.fields
        .filter((f) => f.id !== axes.adjust.id)
        .map((f) => point.values[f.id] as number);
    const rest = combine(others, axes.y.op);
    const wanted =
        axes.y.op === 'product'
            ? rest === 0
                ? point.values[axes.adjust.id]
                : target.y / rest
            : target.y - rest;
    const adjust = snapValue(axes.adjust, wanted ?? 0);
    if (adjust !== point.values[axes.adjust.id]) changes[axes.adjust.id] = adjust;
    return changes;
}
