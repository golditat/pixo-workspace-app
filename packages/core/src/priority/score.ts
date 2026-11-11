import { parseYaml } from '../format/yaml';
import { cachedFormula } from './formula';

/** Фреймворк приоритизации из `workspace.yml prioritization`. */
export interface Prioritization {
    framework: string;
    formula?: string;
    /** Ключи `prioritization.fields` — для имён с дефисом в своей формуле. */
    fields?: string[];
}

export const DEFAULT_PRIORITIZATION: Prioritization = { framework: 'rice' };

/** `prioritization` из workspace.yml; нет — RICE. */
export function workspacePrioritization(workspaceYml: string | null): Prioritization {
    const parsed = workspaceYml ? parseYaml(workspaceYml) : null;
    const raw = parsed?.success ? parsed.file.data.prioritization : undefined;
    if (!raw || typeof raw !== 'object') return DEFAULT_PRIORITIZATION;
    const { framework, formula, fields } = raw as {
        framework?: unknown;
        formula?: unknown;
        fields?: unknown;
    };
    if (typeof framework !== 'string') return DEFAULT_PRIORITIZATION;
    const result: Prioritization = { framework };
    if (typeof formula === 'string') result.formula = formula;
    if (fields && typeof fields === 'object' && !Array.isArray(fields)) {
        result.fields = Object.keys(fields);
    }
    return result;
}

/** Значение критерия: число или `{ value, source: ai }`; иначе — нет значения. */
function value(score: Record<string, unknown>, field: string): number | null {
    const raw = score[field];
    const number =
        typeof raw === 'number'
            ? raw
            : raw &&
                typeof raw === 'object' &&
                typeof (raw as { value?: unknown }).value === 'number'
              ? (raw as { value: number }).value
              : null;
    return number !== null && Number.isFinite(number) ? number : null;
}

function all(score: Record<string, unknown>, fields: string[]): number[] | null {
    const values = fields.map((f) => value(score, f));
    return values.every((v): v is number => v !== null) ? values : null;
}

/**
 * Балл приоритета по формулам M6: RICE = reach × impact × confidence ÷ effort;
 * ICE = impact × confidence × ease; WSJF = (business_value + time_criticality + risk_reduction) ÷ job_size.
 * `custom` — своя формула (`formula.ts`, без `eval`).
 * Нет нужного поля, деление на ноль или формула с ошибкой — `null` («Нужна оценка»).
 */
export function priorityScore(score: unknown, prioritization: Prioritization): number | null {
    if (!score || typeof score !== 'object' || Array.isArray(score)) return null;
    const s = score as Record<string, unknown>;
    switch (prioritization.framework) {
        case 'rice': {
            const v = all(s, ['reach', 'impact', 'confidence', 'effort']);
            return v && v[3] !== 0 ? ((v[0] ?? 0) * (v[1] ?? 0) * (v[2] ?? 0)) / (v[3] ?? 1) : null;
        }
        case 'ice': {
            const v = all(s, ['impact', 'confidence', 'ease']);
            return v ? (v[0] ?? 0) * (v[1] ?? 0) * (v[2] ?? 0) : null;
        }
        case 'wsjf': {
            const v = all(s, ['business_value', 'time_criticality', 'risk_reduction', 'job_size']);
            return v && v[3] !== 0 ? ((v[0] ?? 0) + (v[1] ?? 0) + (v[2] ?? 0)) / (v[3] ?? 1) : null;
        }
        case 'custom': {
            const formula = prioritization.formula
                ? cachedFormula(prioritization.formula, prioritization.fields)
                : null;
            return formula ? formula.evaluate((field) => value(s, field)) : null;
        }
        default:
            return null;
    }
}

/** Подпись фреймворка для подсказки у балла: «Балл приоритета RICE». */
export function frameworkLabel(prioritization: Prioritization): string {
    return prioritization.framework === 'custom'
        ? 'своя формула'
        : prioritization.framework.toUpperCase();
}
