import { splitMarkdown } from '../format/frontmatter';
import { readFrontmatter } from '../format/quick';
import { parseYaml, serializeYaml } from '../format/yaml';
import { checkScoreValue } from '../schema/task';
import { WORKSPACE_KEY_ORDER } from '../schema/workspace';
import { isTaskPath } from '../tasks/board';
import { setTaskFields } from '../tasks/bulk';
import { queueKey, taskLabel } from '../tasks/numbering';
import type { StatusInfo } from '../tasks/status';
import { cachedFormula } from './formula';
import { buildQueue, type QueueWarning } from './queue';
import { type Prioritization, priorityScore } from './score';
import { sprintCut } from './sprint';

/** Экран бэклога (M6, экран 5): очередь с критериями, граница спринта, правка оценок. */

export type Framework = 'rice' | 'wsjf' | 'ice' | 'custom';

export interface ScoreFieldInfo {
    id: string;
    label: string;
    min?: number;
    max?: number;
    enum?: number[];
    /** Доли (все допустимые значения в 0…1) показываются процентами: 0.8 → «80 %». */
    percent: boolean;
}

type FieldDef = Omit<ScoreFieldInfo, 'percent'>;

/** Критерии встроенных фреймворков; подписи — если в workspace.yml их нет. */
export const FRAMEWORK_FIELDS: Record<Exclude<Framework, 'custom'>, FieldDef[]> = {
    rice: [
        { id: 'reach', label: 'Охват', min: 0 },
        { id: 'impact', label: 'Влияние', enum: [0.25, 0.5, 1, 2, 3] },
        { id: 'confidence', label: 'Уверенность', enum: [0.5, 0.8, 1] },
        { id: 'effort', label: 'Усилия', min: 0.5 },
    ],
    ice: [
        { id: 'impact', label: 'Влияние', enum: [0.25, 0.5, 1, 2, 3] },
        { id: 'confidence', label: 'Уверенность', enum: [0.5, 0.8, 1] },
        { id: 'ease', label: 'Лёгкость', min: 1, max: 10 },
    ],
    wsjf: [
        { id: 'business_value', label: 'Ценность', enum: [1, 2, 3, 5, 8, 13, 20] },
        { id: 'time_criticality', label: 'Срочность', enum: [1, 2, 3, 5, 8, 13, 20] },
        { id: 'risk_reduction', label: 'Снижение рисков', enum: [1, 2, 3, 5, 8, 13, 20] },
        { id: 'job_size', label: 'Размер работы', enum: [1, 2, 3, 5, 8, 13, 20] },
    ],
};

/** Как считается балл — строкой для панели «Формула». */
const FRAMEWORK_SHAPE: Record<Exclude<Framework, 'custom'>, (l: string[]) => string> = {
    rice: (l) => `${l[0]} × ${l[1]} × ${l[2]} ÷ ${l[3]}`,
    ice: (l) => `${l[0]} × ${l[1]} × ${l[2]}`,
    wsjf: (l) => `(${l[0]} + ${l[1]} + ${l[2]}) ÷ ${l[3]}`,
};

export interface PrioritizationConfig {
    framework: Framework;
    formula: string | null;
    /** Все критерии из `prioritization.fields`. */
    fields: ScoreFieldInfo[];
    /** Критерии, которые входят в балл, — колонки таблицы. */
    columns: ScoreFieldInfo[];
    /** Ёмкость спринта по умолчанию (`sprints.capacity_sp`). */
    capacity: number | null;
}

function isPercent(field: FieldDef): boolean {
    if (field.enum) return field.enum.every((v) => v > 0 && v <= 1);
    return field.max !== undefined && field.max <= 1 && (field.min ?? 0) >= 0;
}

function info(field: FieldDef): ScoreFieldInfo {
    return { ...field, percent: isPercent(field) };
}

function numberList(value: unknown): number[] | undefined {
    return Array.isArray(value) && value.every((v) => typeof v === 'number') ? value : undefined;
}

/** `prioritization` и `sprints.capacity_sp` из workspace.yml; нет раздела — RICE. */
export function prioritizationConfig(workspaceYml: string | null): PrioritizationConfig {
    const parsed = workspaceYml ? parseYaml(workspaceYml) : null;
    const data = parsed?.success ? parsed.file.data : {};
    const raw = (data.prioritization ?? {}) as Record<string, unknown>;
    const framework: Framework = ['rice', 'wsjf', 'ice', 'custom'].includes(raw.framework as string)
        ? (raw.framework as Framework)
        : 'rice';
    const formula = typeof raw.formula === 'string' ? raw.formula : null;

    const declared = raw.fields && typeof raw.fields === 'object' ? raw.fields : {};
    const fields: ScoreFieldInfo[] = Object.entries(declared as Record<string, unknown>).map(
        ([id, value]) => {
            const v = (value && typeof value === 'object' ? value : {}) as Record<string, unknown>;
            const def: FieldDef = { id, label: typeof v.label === 'string' ? v.label : id };
            if (typeof v.min === 'number') def.min = v.min;
            if (typeof v.max === 'number') def.max = v.max;
            const list = numberList(v.enum);
            if (list) def.enum = list;
            return info(def);
        },
    );
    const byId = new Map(fields.map((f) => [f.id, f]));
    const ids =
        framework === 'custom'
            ? (cachedFormula(formula ?? '', [...byId.keys()])?.fields ?? [])
            : FRAMEWORK_FIELDS[framework].map((f) => f.id);
    const defaults = new Map(
        Object.values(FRAMEWORK_FIELDS)
            .flat()
            .map((f) => [f.id, f]),
    );
    const columns = ids.map((id) => byId.get(id) ?? info(defaults.get(id) ?? { id, label: id }));

    const sprints = (data.sprints ?? {}) as Record<string, unknown>;
    const capacity =
        typeof sprints.capacity_sp === 'number' && sprints.capacity_sp > 0
            ? sprints.capacity_sp
            : null;
    return { framework, formula, fields, columns, capacity };
}

/** Для расчёта балла (`priorityScore`). */
export function toPrioritization(config: PrioritizationConfig): Prioritization {
    const result: Prioritization = {
        framework: config.framework,
        fields: config.fields.map((f) => f.id),
    };
    if (config.formula !== null) result.formula = config.formula;
    return result;
}

/** «Охват × Влияние × Уверенность ÷ Усилия»; своя формула — с подписями вместо имён полей. */
export function formulaText(config: PrioritizationConfig): string {
    const labels = config.columns.map((c) => c.label);
    if (config.framework !== 'custom') return FRAMEWORK_SHAPE[config.framework](labels);
    const formula = config.formula ?? '';
    const names = config.columns.map((c) => c.id).sort((a, b) => b.length - a.length);
    if (names.length === 0) return formula;
    const label = new Map(config.columns.map((c) => [c.id, c.label]));
    const pattern = new RegExp(
        `(?<![a-z0-9_-])(${names.map((n) => n.replace(/[-]/g, '\\-')).join('|')})(?![a-z0-9_])`,
        'g',
    );
    return formula
        .replace(pattern, (name) => label.get(name) ?? name)
        .replace(/\s*\*\s*/g, ' × ')
        .replace(/\s*\/\s*/g, ' ÷ ');
}

/**
 * Сменить фреймворк в workspace.yml. Недостающие критерии добавляются с подписями по умолчанию,
 * прежние остаются — иначе оценки в задачах перестанут проходить схему. `null` — файл не разобрать.
 */
export function switchFramework(
    workspaceYml: string,
    framework: Exclude<Framework, 'custom'>,
): string | null {
    const parsed = parseYaml(workspaceYml);
    if (!parsed.success) return null;
    const data = { ...parsed.file.data };
    const before = (data.prioritization ?? {}) as Record<string, unknown>;
    const fields = {
        ...((before.fields && typeof before.fields === 'object' ? before.fields : {}) as Record<
            string,
            unknown
        >),
    };
    for (const { id, ...def } of FRAMEWORK_FIELDS[framework]) {
        if (!Object.hasOwn(fields, id)) fields[id] = def;
    }
    data.prioritization = { ...before, framework, fields };
    return serializeYaml({ ...parsed.file, data }, WORKSPACE_KEY_ORDER);
}

/** Значение критерия в ячейке: «80 %», «0,25», «400». */
export function formatScoreValue(field: ScoreFieldInfo, value: number): string {
    const shown = field.percent ? Math.round(value * 1000) / 10 : value;
    const text = String(shown).replace('.', ',');
    return field.percent ? `${text} %` : text;
}

/** Балл в таблице: целое, если больше 10, иначе один знак. */
export function formatScore(score: number): string {
    const rounded = Math.abs(score) >= 10 ? Math.round(score) : Math.round(score * 10) / 10;
    return String(rounded).replace('.', ',');
}

/** Ввод в ячейку → число; проценты можно вводить и «80», и «80 %», и «0,8». */
export function parseScoreInput(
    field: ScoreFieldInfo,
    raw: string,
): { value: number } | { error: string } {
    const text = raw.trim().replace(/\s/g, '');
    const percent = text.endsWith('%');
    const number = Number(text.replace('%', '').replace(',', '.'));
    if (text === '' || text === '%' || !Number.isFinite(number)) return { error: 'Введите число' };
    const value = field.percent && (percent || number > 1) ? number / 100 : number;
    const problem = checkScoreValue(field, value);
    return problem
        ? { error: `${field.label}: ${field.percent ? percentProblem(field, problem) : problem}` }
        : { value: Math.round(value * 1e6) / 1e6 };
}

function percentProblem(field: ScoreFieldInfo, problem: string): string {
    if (!field.enum) return problem;
    return `допустимо одно из ${field.enum.map((v) => formatScoreValue(field, v)).join(', ')}`;
}

/** Записать критерий человеком: `null` — убрать. Значение от ИИ после правки — уже не от ИИ. */
export function setScoreValue(
    text: string,
    field: string,
    value: number | null,
    now: number = Date.now(),
): string {
    const data = splitMarkdown(text).yaml === null ? null : readFrontmatter(text)?.data;
    if (!data) return text;
    const score = {
        ...(data.score && typeof data.score === 'object' && !Array.isArray(data.score)
            ? (data.score as Record<string, unknown>)
            : {}),
    };
    if (value === null) delete score[field];
    else score[field] = value;
    return setTaskFields(text, { score: Object.keys(score).length > 0 ? score : undefined }, now);
}

/** Закрепить (`rank`, причина обязательна) или открепить (`null`). */
export function setTaskPin(
    text: string,
    pin: { rank: number; reason: string } | null,
    now: number = Date.now(),
): string {
    if (pin && !pin.reason.trim()) return text;
    return setTaskFields(
        text,
        { pin: pin ? { rank: pin.rank, reason: pin.reason.trim() } : undefined },
        now,
    );
}

export interface BacklogValue {
    value: number;
    /** Предложено ИИ и ждёт подтверждения (`source: ai`). */
    ai: boolean;
}

export interface BacklogRow {
    path: string;
    id: string | null;
    label: string;
    title: string;
    epic: string | null;
    sprint: string | null;
    /** Место среди незакреплённых, с 1; у закреплённой — `null`. */
    position: number | null;
    pin: { rank: number; reason: string } | null;
    values: Record<string, BacklogValue | null>;
    score: number | null;
    estimate: number | null;
    /** «Поднята из-за TASK-…». */
    raisedBy: string | null;
    /** «Идёт после TASK-…» — ближайший блокер выше в очереди. */
    after: string | null;
    /** Попадает ли в спринт и почему нет; задача другого спринта — `null`. */
    fit: 'in' | 'over' | 'no-estimate' | 'blocked' | null;
}

export interface Backlog {
    rows: BacklogRow[];
    warnings: QueueWarning[];
    /** Спринт, для которого считается граница. */
    sprint: { id: string; capacity: number; used: number; boundary: number } | null;
}

function str(value: unknown): string | null {
    return typeof value === 'string' && value !== '' ? value : null;
}

function num(value: unknown): number | null {
    return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

/** Спринт для границы: активный, иначе ближайший запланированный; ёмкость — его или по умолчанию. */
export function planningSprint(
    sprints: ReadonlyMap<string, string>,
    capacityDefault: number | null,
): { id: string; capacity: number | null } | null {
    let planned: { id: string; start: string; capacity: number | null } | null = null;
    for (const [path, text] of sprints) {
        const data = readFrontmatter(text)?.data;
        if (!data) continue;
        const id = str(data.id) ?? path.slice(path.lastIndexOf('/') + 1, -3);
        const own = num(data.capacity_sp);
        const capacity = own !== null && own > 0 ? own : capacityDefault;
        if (data.status === 'active') return { id, capacity };
        const start = str(data.start) ?? '9999';
        if (data.status === 'planned' && (!planned || start < planned.start)) {
            planned = { id, start, capacity };
        }
    }
    return planned && { id: planned.id, capacity: planned.capacity };
}

/**
 * Бэклог: открытые задачи (не `final`, без `duplicate_of`) в порядке очереди, значения критериев,
 * балл и граница спринта.
 */
export function buildBacklog(
    texts: ReadonlyMap<string, string>,
    options: {
        statuses: readonly StatusInfo[];
        config: PrioritizationConfig;
        sprint: { id: string; capacity: number | null } | null;
    },
): Backlog {
    const finals = new Set(options.statuses.filter((s) => s.final).map((s) => s.id));
    const prioritization = toPrioritization(options.config);
    const rows = new Map<string, BacklogRow>();
    const blockers = new Map<string, string[]>();
    for (const [path, text] of texts) {
        if (!isTaskPath(path)) continue;
        const data = readFrontmatter(text)?.data;
        if (!data) continue;
        if (finals.has(str(data.status) ?? 'backlog') || str(data.duplicate_of)) continue;
        const id = str(data.id);
        const key = id ?? path;
        if (rows.has(key)) continue;
        const score = (data.score && typeof data.score === 'object' ? data.score : {}) as Record<
            string,
            unknown
        >;
        const values: Record<string, BacklogValue | null> = {};
        for (const column of options.config.columns) {
            const raw = score[column.id];
            const value =
                typeof raw === 'number'
                    ? { value: raw, ai: false }
                    : raw &&
                        typeof raw === 'object' &&
                        typeof (raw as { value?: unknown }).value === 'number'
                      ? {
                            value: (raw as { value: number }).value,
                            ai: (raw as { source?: unknown }).source === 'ai',
                        }
                      : null;
            values[column.id] = value;
        }
        const pin = data.pin as { rank?: unknown; reason?: unknown } | undefined;
        const rank = pin && typeof pin === 'object' ? num(pin.rank) : null;
        rows.set(key, {
            path,
            id,
            label: taskLabel(data.id),
            title: str(data.title) ?? '',
            epic: str(data.epic),
            sprint: str(data.sprint),
            position: null,
            pin: rank !== null && rank > 0 ? { rank, reason: str(pin?.reason) ?? '' } : null,
            values,
            score: priorityScore(data.score, prioritization),
            estimate: num(data.estimate),
            raisedBy: null,
            after: null,
            fit: null,
        });
        blockers.set(
            key,
            Array.isArray(data.blocked_by) ? data.blocked_by.map((b) => queueKey(String(b))) : [],
        );
    }

    const queue = buildQueue(
        [...rows].map(([key, row]) => ({
            id: key,
            score: row.score,
            pin: row.pin,
            blockedBy: blockers.get(key) ?? [],
            estimate: row.estimate,
        })),
    );
    const position = new Map(queue.entries.map((e) => [e.id, e.position]));
    let n = 0;
    const ordered = queue.entries.map((entry) => {
        const row = rows.get(entry.id) as BacklogRow;
        row.position = row.pin ? null : (n += 1);
        row.raisedBy = entry.raisedBy;
        row.after =
            entry.blockedBy
                .slice()
                .sort((a, b) => (position.get(b) ?? 0) - (position.get(a) ?? 0))[0] ?? null;
        return row;
    });

    let sprint: Backlog['sprint'] = null;
    const capacity = options.sprint?.capacity ?? null;
    if (options.sprint && capacity !== null) {
        // Задачи других спринтов место не занимают и в расчёт не входят.
        const target = options.sprint.id;
        const candidates = queue.entries
            .map((entry, index) => ({ entry, index }))
            .filter(({ index }) => {
                const own = (ordered[index] as BacklogRow).sprint;
                return own === null || own === target;
            });
        const cut = sprintCut(
            candidates.map((c) => c.entry),
            capacity,
        );
        cut.items.forEach((item, i) => {
            (ordered[(candidates[i] as { index: number }).index] as BacklogRow).fit = item.fit;
        });
        const last = cut.boundary > 0 ? (candidates[cut.boundary - 1]?.index ?? -1) : -1;
        sprint = { id: target, capacity, used: cut.used, boundary: last + 1 };
    }
    return { rows: ordered, warnings: queue.warnings, sprint };
}
