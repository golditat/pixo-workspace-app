import { parseYaml } from '../format/yaml';

/** Фреймворк приоритизации из `workspace.yml prioritization`. */
export interface Prioritization {
    framework: string;
    formula?: string;
}

export const DEFAULT_PRIORITIZATION: Prioritization = { framework: 'rice' };

/** `prioritization` из workspace.yml; нет — RICE. */
export function workspacePrioritization(workspaceYml: string | null): Prioritization {
    const parsed = workspaceYml ? parseYaml(workspaceYml) : null;
    const raw = parsed?.success ? parsed.file.data.prioritization : undefined;
    if (!raw || typeof raw !== 'object') return DEFAULT_PRIORITIZATION;
    const { framework, formula } = raw as { framework?: unknown; formula?: unknown };
    if (typeof framework !== 'string') return DEFAULT_PRIORITIZATION;
    return typeof formula === 'string' ? { framework, formula } : { framework };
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
 * Нет нужного поля или деление на ноль — `null` («Нужна оценка»).
 * `custom` (безопасный парсер формулы) и очередь с зависимостями — задача P-26; пока `null`.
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
