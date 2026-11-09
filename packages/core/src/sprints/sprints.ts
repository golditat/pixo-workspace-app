import { splitMarkdown } from '../format/frontmatter';
import { createMarkdown, parseMarkdown, serializeMarkdown } from '../format/markdown';
import { readFrontmatter } from '../format/quick';
import { parseYaml } from '../format/yaml';
import { SPRINT_FIELD_ORDER } from '../schema/sprint';
import { isTaskPath } from '../tasks/board';
import { setTaskFields } from '../tasks/bulk';
import { taskLabel } from '../tasks/numbering';
import type { StatusInfo } from '../tasks/status';

/** Спринты (M4): создание, старт, состав, сборка из бэклога, закрытие с итогами. */

export type SprintStatus = 'planned' | 'active' | 'closed';

export interface SprintInfo {
    id: string;
    path: string;
    start: string | null;
    end: string | null;
    goal: string | null;
    /** Своя ёмкость файла; `null` — берётся из workspace.yml. */
    capacity: number | null;
    status: SprintStatus;
}

export interface SprintTask {
    path: string;
    id: string | null;
    label: string;
    title: string;
    status: string;
    estimate: number | null;
    /** Статус закрытый (`final: true`). */
    done: boolean;
}

const SPRINT_PATH = /^sprints\/([^/]+)\.md$/;

function str(value: unknown): string | null {
    return typeof value === 'string' && value !== '' ? value : null;
}

function num(value: unknown): number | null {
    return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

/** Спринты из файлов `sprints/*.md`, по дате начала. Битые файлы пропускаются. */
export function sprintList(texts: ReadonlyMap<string, string>): SprintInfo[] {
    const list: SprintInfo[] = [];
    for (const [path, text] of texts) {
        const match = SPRINT_PATH.exec(path);
        if (!match) continue;
        const data = splitMarkdown(text).yaml === null ? null : readFrontmatter(text)?.data;
        if (!data) continue;
        const status = data.status;
        list.push({
            id: str(data.id) ?? (match[1] as string),
            path,
            start: str(data.start),
            end: str(data.end),
            goal: str(data.goal),
            capacity: num(data.capacity_sp),
            status: status === 'active' || status === 'closed' ? status : 'planned',
        });
    }
    return list.sort(
        (a, b) => (a.start ?? '').localeCompare(b.start ?? '') || a.id.localeCompare(b.id),
    );
}

/** Задачи спринта — у них `sprint: <id>`; черновики тоже. */
export function sprintTasks(
    texts: ReadonlyMap<string, string>,
    sprintId: string,
    statuses: readonly StatusInfo[],
): SprintTask[] {
    const finals = new Set(statuses.filter((s) => s.final).map((s) => s.id));
    const tasks: SprintTask[] = [];
    for (const [path, text] of texts) {
        if (!isTaskPath(path)) continue;
        const data = readFrontmatter(text)?.data;
        if (!data || data.sprint !== sprintId) continue;
        const status = str(data.status) ?? 'backlog';
        tasks.push({
            path,
            id: str(data.id),
            label: taskLabel(data.id),
            title: str(data.title) ?? '',
            status,
            estimate: num(data.estimate),
            done: finals.has(status) || str(data.duplicate_of) !== null,
        });
    }
    return tasks.sort((a, b) => a.label.localeCompare(b.label, 'en', { numeric: true }));
}

/** Сумма SP задач. */
export function sumEstimates(tasks: readonly { estimate: number | null }[]): number {
    return Math.round(tasks.reduce((sum, t) => sum + (t.estimate ?? 0), 0) * 100) / 100;
}

function addDays(date: string, days: number): string {
    const d = new Date(`${date}T00:00:00Z`);
    d.setUTCDate(d.getUTCDate() + days);
    return d.toISOString().slice(0, 10);
}

/** Сегодня по местному времени — `YYYY-MM-DD`. */
export function localDate(now: number = Date.now()): string {
    const d = new Date(now);
    const pad = (n: number) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/** Следующий номер: `<год начала>-S<NN>`; номер продолжается в пределах года, новый год — с S01. */
export function nextSprintId(existing: readonly string[], start: string): string {
    const year = start.slice(0, 4);
    let max = 0;
    for (const id of existing) {
        const match = /^(\d{4})-S(\d+)$/.exec(id);
        if (match && match[1] === year) max = Math.max(max, Number(match[2]));
    }
    return `${year}-S${String(max + 1).padStart(2, '0')}`;
}

export interface NewSprint {
    id: string;
    path: string;
    text: string;
    start: string;
    end: string;
}

/**
 * Новый спринт (M4 п. 1): начало — на следующий день после конца последнего спринта, но не
 * раньше сегодня; длина — `sprints.length_days`; ёмкость — `capacity_sp`; статус `planned`.
 */
export function createSprint(
    texts: ReadonlyMap<string, string>,
    options: { lengthDays: number; capacity: number | null; goal: string; today: string },
): NewSprint {
    const list = sprintList(texts);
    const lastEnd = list
        .map((s) => s.end)
        .filter((e): e is string => e !== null)
        .sort()
        .at(-1);
    const after = lastEnd ? addDays(lastEnd, 1) : options.today;
    const start = after > options.today ? after : options.today;
    const end = addDays(start, Math.max(1, Math.round(options.lengthDays)) - 1);
    const known = new Set([
        ...list.map((s) => s.id),
        ...[...texts.keys()].map((p) => SPRINT_PATH.exec(p)?.[1] ?? ''),
    ]);
    let id = nextSprintId([...known], start);
    while (known.has(id)) id = nextSprintId([...known, id], start);
    const data: Record<string, unknown> = { id, start, end };
    const goal = options.goal.trim();
    if (goal) data.goal = goal;
    if (options.capacity !== null && options.capacity > 0) data.capacity_sp = options.capacity;
    data.status = 'planned';
    const body = goal ? `## Цели\n\n1. ${goal}\n` : '## Цели\n\n';
    const text = serializeMarkdown(createMarkdown(data, body), SPRINT_FIELD_ORDER);
    return { id, path: `sprints/${id}.md`, text, start, end };
}

function setSprintStatus(text: string, status: SprintStatus): string {
    const parsed = parseMarkdown(text);
    if (!parsed.success || parsed.file.data.status === status) return text;
    return serializeMarkdown(
        { ...parsed.file, data: { ...parsed.file.data, status } },
        SPRINT_FIELD_ORDER,
    );
}

/** Ёмкость спринта в его файле (`capacity_sp`). */
export function setSprintCapacity(text: string, capacity: number): string {
    if (splitMarkdown(text).yaml === null) return text;
    const parsed = parseMarkdown(text);
    if (!parsed.success || !(capacity > 0) || parsed.file.data.capacity_sp === capacity)
        return text;
    return serializeMarkdown(
        { ...parsed.file, data: { ...parsed.file.data, capacity_sp: capacity } },
        SPRINT_FIELD_ORDER,
    );
}

/** Начать спринт. Активный спринт один — если уже идёт другой, ошибка. */
export function startSprint(
    texts: ReadonlyMap<string, string>,
    sprintId: string,
): { changes: Map<string, string> } | { error: string } {
    const list = sprintList(texts);
    const sprint = list.find((s) => s.id === sprintId);
    if (!sprint) return { error: `Нет спринта ${sprintId}` };
    if (sprint.status !== 'planned') return { error: `Спринт ${sprintId} уже начат или закрыт` };
    const active = list.find((s) => s.status === 'active');
    if (active) return { error: `Уже идёт спринт ${active.id} — сначала закройте его` };
    const text = texts.get(sprint.path) as string;
    return { changes: new Map([[sprint.path, setSprintStatus(text, 'active')]]) };
}

/** Нагрузка спринта и предупреждение о превышении ёмкости (превышение разрешено, M4 п. 2). */
export function sprintLoad(
    texts: ReadonlyMap<string, string>,
    sprintId: string,
    statuses: readonly StatusInfo[],
    capacity: number | null,
): { planned: number; capacity: number | null; over: boolean; warning: string | null } {
    const planned = sumEstimates(sprintTasks(texts, sprintId, statuses));
    const over = capacity !== null && planned > capacity + 1e-9;
    return {
        planned,
        capacity,
        over,
        warning: over ? `Спринт ${sprintId}: ${planned} из ${capacity} SP — больше ёмкости` : null,
    };
}

/**
 * «Собрать спринт» из бэклога (M4 п. 2, M6): задачам выше границы ставится `sprint`. Задачи
 * спринта, оказавшиеся ниже границы, не убираются — состав меняет человек.
 */
export function assembleSprint(
    texts: ReadonlyMap<string, string>,
    paths: readonly string[],
    sprintId: string,
    now: number = Date.now(),
): Map<string, string> {
    const changes = new Map<string, string>();
    for (const path of paths) {
        const text = texts.get(path);
        if (text === undefined) continue;
        if (readFrontmatter(text)?.data.sprint === sprintId) continue;
        const next = setTaskFields(text, { sprint: sprintId }, now);
        if (next !== text) changes.set(path, next);
    }
    return changes;
}

const SUMMARY_HEADING = /^##\s+Итоги\s*#*\s*$/;
/** Заготовка из шаблона пространства — заменяется итогами. */
const PLACEHOLDER = /^Заполняется после закрытия\.?$/;

/**
 * Итоги — в раздел «## Итоги»: заготовка заменяется, написанное людьми остаётся после итогов.
 * Раздела нет — дописывается в конец.
 */
function withSummary(text: string, summary: string[]): string {
    const { eol } = splitMarkdown(text);
    const lines = text.split(/\r?\n/);
    const bodyStart = text.startsWith('---') ? lines.indexOf('---', 1) + 1 : 0;
    const heading = lines.findIndex((line, i) => i >= bodyStart && SUMMARY_HEADING.test(line));
    if (heading === -1) {
        return `${text.replace(/\s*$/, '')}${eol}${eol}## Итоги${eol}${eol}${summary.join(eol)}`;
    }
    let end = lines.findIndex((line, i) => i > heading && /^##\s/.test(line));
    if (end === -1) end = lines.length;
    const kept = lines
        .slice(heading + 1, end)
        .filter((line) => !PLACEHOLDER.test(line.trim()))
        .join(eol)
        .trim();
    const section = [...summary];
    if (kept) section.push(kept, '');
    const before = lines.slice(0, heading + 1).join(eol);
    const after = lines.slice(end).join(eol);
    return `${before}${eol}${eol}${section.join(eol)}${after ? `${eol}${after}` : ''}`;
}

export interface CloseResult {
    changes: Map<string, string>;
    done: SprintTask[];
    moved: SprintTask[];
}

function formatSp(value: number): string {
    return String(value).replace('.', ',');
}

/**
 * Закрытие (M4 п. 3): незавершённые задачи — в спринт `moveTo` или в бэклог (`null`, поле
 * `sprint` убирается); статус спринта — `closed`; в конец тела — итоги: сделано и перенесено SP,
 * список задач.
 */
export function closeSprint(
    texts: ReadonlyMap<string, string>,
    sprintId: string,
    options: {
        statuses: readonly StatusInfo[];
        moveTo: string | null;
        capacity: number | null;
        now?: number;
    },
): CloseResult | { error: string } {
    const sprint = sprintList(texts).find((s) => s.id === sprintId);
    if (!sprint) return { error: `Нет спринта ${sprintId}` };
    if (sprint.status === 'closed') return { error: `Спринт ${sprintId} уже закрыт` };
    if (options.moveTo === sprintId) return { error: 'Нельзя перенести задачи в тот же спринт' };
    const now = options.now ?? Date.now();
    const tasks = sprintTasks(texts, sprintId, options.statuses);
    const done = tasks.filter((t) => t.done);
    const moved = tasks.filter((t) => !t.done);
    const changes = new Map<string, string>();
    for (const task of moved) {
        const text = texts.get(task.path) as string;
        changes.set(task.path, setTaskFields(text, { sprint: options.moveTo ?? undefined }, now));
    }

    const doneSp = sumEstimates(done);
    const movedSp = sumEstimates(moved);
    const capacity = sprint.capacity ?? options.capacity;
    const where = options.moveTo ? `в ${options.moveTo}` : 'в бэклог';
    const line = (t: SprintTask) =>
        `- ${t.id ?? t.label} ${t.title}${t.estimate !== null ? ` — ${formatSp(t.estimate)} SP` : ''}`;
    const summary = [
        `Сделано ${formatSp(doneSp)} SP${capacity !== null ? ` из ${formatSp(capacity)}` : ''}, перенесено ${formatSp(movedSp)} SP ${where}.`,
        '',
        '### Сделано',
        '',
        ...(done.length > 0 ? done.map(line) : ['Ничего.']),
        '',
        `### Перенесено ${where}`,
        '',
        ...(moved.length > 0 ? moved.map(line) : ['Ничего.']),
        '',
    ];
    const text = setSprintStatus(texts.get(sprint.path) as string, 'closed');
    changes.set(sprint.path, withSummary(text, summary));
    return { changes, done, moved };
}

/** `sprints` из workspace.yml: длина (по умолчанию 14 дней) и ёмкость по умолчанию. */
export function sprintSettings(workspaceYml: string | null): {
    lengthDays: number;
    capacity: number | null;
} {
    const parsed = workspaceYml ? parseYaml(workspaceYml) : null;
    const raw = parsed?.success ? parsed.file.data.sprints : undefined;
    const data = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
    const length = num(data.length_days);
    const capacity = num(data.capacity_sp);
    return {
        lengthDays: length !== null && length >= 1 ? Math.round(length) : 14,
        capacity: capacity !== null && capacity > 0 ? capacity : null,
    };
}
