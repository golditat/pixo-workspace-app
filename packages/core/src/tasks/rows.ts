import { readFrontmatter } from '../format/quick';
import type { QueueTask } from '../priority/queue';
import { type Prioritization, priorityScore } from '../priority/score';
import type { ViewColumn } from '../schema/view';
import { isTaskPath } from './board';
import { queueKey, taskLabel } from './numbering';
import { type StatusInfo, statusInfo } from './status';

/** Задача строкой списка: поля frontmatter, балл и закрытость статуса. */
export interface TaskRow {
    path: string;
    id: string | null;
    /** `TASK-0142` или «Новая». */
    label: string;
    title: string;
    type: string;
    status: string;
    assignee: string | null;
    epic: string | null;
    sprint: string | null;
    estimate: number | null;
    due: string | null;
    tags: string[];
    score: number | null;
    updated: string | null;
    blockedBy: string[];
    pin: { rank: number; reason: string } | null;
    duplicateOf: string | null;
    /** Статус закрытый (`final: true`). */
    done: boolean;
}

function str(value: unknown): string | null {
    return typeof value === 'string' && value !== '' ? value : null;
}

function num(value: unknown): number | null {
    return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

function pinOf(value: unknown): TaskRow['pin'] {
    if (!value || typeof value !== 'object') return null;
    const { rank, reason } = value as { rank?: unknown; reason?: unknown };
    const n = num(rank);
    return n !== null && n > 0 ? { rank: n, reason: str(reason) ?? '' } : null;
}

/**
 * Задачи для очереди бэклога: открытые (не `final` и без `duplicate_of`). Черновик — по пути.
 * Закрытые блокеры в очередь не попадают и порядок не держат.
 */
export function backlogTasks(rows: readonly TaskRow[]): QueueTask[] {
    return rows
        .filter((row) => !row.done && row.duplicateOf === null)
        .map((row) => ({
            id: row.id ?? row.path,
            score: row.score,
            pin: row.pin,
            // Черновик в очереди — по пути, поэтому и ссылка `draft:<ulid>` на него — путь.
            blockedBy: row.blockedBy.map(queueKey),
            estimate: row.estimate,
        }));
}

/** Строки списка из текстов файлов (берутся только задачи и черновики; битые пропускаются). */
export function taskRows(
    texts: ReadonlyMap<string, string>,
    options: { statuses: readonly StatusInfo[]; prioritization: Prioritization },
): TaskRow[] {
    const finals = new Set(options.statuses.filter((s) => s.final).map((s) => s.id));
    const rows: TaskRow[] = [];
    for (const [path, text] of texts) {
        if (!isTaskPath(path)) continue;
        const data = readFrontmatter(text)?.data;
        if (!data) continue;
        const status = str(data.status) ?? 'backlog';
        rows.push({
            path,
            id: str(data.id),
            label: taskLabel(data.id),
            title: str(data.title) ?? '',
            type: str(data.type) ?? 'feature',
            status,
            assignee: str(data.assignee),
            epic: str(data.epic),
            sprint: str(data.sprint),
            estimate: num(data.estimate),
            due: str(data.due),
            tags: Array.isArray(data.tags) ? data.tags.map(String) : [],
            score: priorityScore(data.score, options.prioritization),
            updated: str(data.updated),
            blockedBy: Array.isArray(data.blocked_by) ? data.blocked_by.map(String) : [],
            pin: pinOf(data.pin),
            duplicateOf: str(data.duplicate_of),
            done: finals.has(status),
        });
    }
    return rows;
}

/** Подписи колонок списка. */
export const COLUMN_LABELS: Record<ViewColumn, string> = {
    id: 'Номер',
    title: 'Название',
    type: 'Тип',
    status: 'Статус',
    assignee: 'Исполнитель',
    epic: 'Эпик',
    sprint: 'Спринт',
    estimate: 'Оценка',
    due: 'Срок',
    tags: 'Теги',
    score: 'Балл',
    updated: 'Изменена',
};

/** Колонки списка по умолчанию. */
export const DEFAULT_COLUMNS: readonly ViewColumn[] = [
    'id',
    'title',
    'type',
    'status',
    'assignee',
    'sprint',
    'estimate',
    'score',
];

type Sortable = string | number | null;

function sortValue(row: TaskRow, field: ViewColumn, statuses: readonly StatusInfo[]): Sortable {
    switch (field) {
        case 'id':
            return row.id ?? '';
        case 'status': {
            const index = statuses.findIndex((s) => s.id === row.status);
            return index < 0 ? statuses.length : index;
        }
        case 'tags':
            return row.tags.length > 0 ? [...row.tags].sort().join(', ') : null;
        default:
            return row[field];
    }
}

const COLLATOR = new Intl.Collator('ru', { numeric: true, sensitivity: 'base' });

/** Сортировка: пустые значения всегда в конце, при равенстве — по номеру. */
export function sortRows(
    rows: readonly TaskRow[],
    sort: { field: ViewColumn; order: 'asc' | 'desc' },
    statuses: readonly StatusInfo[],
): TaskRow[] {
    const direction = sort.order === 'asc' ? 1 : -1;
    return [...rows].sort((a, b) => {
        const x = sortValue(a, sort.field, statuses);
        const y = sortValue(b, sort.field, statuses);
        if (x !== y) {
            if (x === null || x === '') return 1;
            if (y === null || y === '') return -1;
            const cmp =
                typeof x === 'number' && typeof y === 'number'
                    ? x - y
                    : COLLATOR.compare(String(x), String(y));
            if (cmp !== 0) return cmp * direction;
        }
        return COLLATOR.compare(a.label, b.label) || a.path.localeCompare(b.path);
    });
}

export interface RowGroup {
    key: string;
    label: string;
    rows: TaskRow[];
}

const EMPTY_LABELS: Partial<Record<ViewColumn, string>> = {
    assignee: 'Без исполнителя',
    epic: 'Без эпика',
    sprint: 'Без спринта',
    tags: 'Без тегов',
    estimate: 'Без оценки',
    due: 'Без срока',
    score: 'Без балла',
};

/**
 * Группировка по любому полю. Задача с несколькими тегами попадает в группу каждого тега.
 * Порядок групп: статусы — как в workspace.yml, остальное — по алфавиту, пустая группа — последней.
 * Строки внутри групп сохраняют порядок входа (сначала сортируем, потом группируем).
 */
export function groupRows(
    rows: readonly TaskRow[],
    field: ViewColumn,
    statuses: readonly StatusInfo[],
    label: (field: ViewColumn, value: string) => string = (_f, v) => v,
): RowGroup[] {
    const groups = new Map<string, TaskRow[]>();
    const add = (key: string, row: TaskRow) => {
        const list = groups.get(key) ?? [];
        list.push(row);
        groups.set(key, list);
    };
    for (const row of rows) {
        if (field === 'tags') {
            if (row.tags.length === 0) add('', row);
            for (const tag of row.tags) add(tag, row);
            continue;
        }
        const value = field === 'id' ? row.id : row[field];
        add(value === null ? '' : String(value), row);
    }
    const keys = [...groups.keys()].sort((a, b) => {
        if (a === '') return 1;
        if (b === '') return -1;
        if (field === 'status') {
            const index = (id: string) => {
                const i = statuses.findIndex((s) => s.id === id);
                return i < 0 ? statuses.length : i;
            };
            return index(a) - index(b);
        }
        return COLLATOR.compare(a, b);
    });
    return keys.map((key) => ({
        key,
        label:
            key === ''
                ? (EMPTY_LABELS[field] ?? 'Не указано')
                : field === 'status'
                  ? statusInfo(key, statuses).label
                  : label(field, key),
        rows: groups.get(key) ?? [],
    }));
}
