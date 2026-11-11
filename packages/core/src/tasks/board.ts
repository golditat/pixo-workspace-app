import { readFrontmatter } from '../format/quick';
import { findLinkSpans } from '../links/graph';
import { type Prioritization, priorityScore } from '../priority/score';
import { taskLabel } from './numbering';
import { type StatusInfo, statusInfo } from './status';

/** Плашка на карточке доски — не больше одной (M3). */
export type BoardBadge =
    { kind: 'blocked'; text: string; blocker: string } | { kind: 'pinned'; text: string };

export interface BoardCard {
    path: string;
    /** `TASK-0142` или «Новая» у черновика. */
    label: string;
    title: string;
    type: string;
    status: string;
    assignee: string | null;
    epic: string | null;
    sprint: string | null;
    estimate: number | null;
    /** Ссылки `[[…]]` из тела на документы (не на задачи). */
    links: number;
    score: number | null;
    pin: number | null;
    badge: BoardBadge | null;
    /** Статус закрытый — галочка и приглушённое название. */
    done: boolean;
}

export interface BoardColumn {
    status: StatusInfo;
    cards: BoardCard[];
}

export interface SprintSummary {
    id: string;
    end: string | null;
    /** Сумма `estimate` задач спринта. */
    planned: number;
    capacity: number | null;
}

export interface Board {
    columns: BoardColumn[];
    sprint: SprintSummary | null;
}

export interface BoardOptions {
    statuses: readonly StatusInfo[];
    prioritization: Prioritization;
    /** Тексты `sprints/*.md` — активный спринт ищется по `status: active`. */
    sprints?: ReadonlyMap<string, string>;
}

const TASK_ID = /^[A-Z][A-Z0-9]*-\d+$/;

function str(value: unknown): string | null {
    return typeof value === 'string' && value !== '' ? value : null;
}

function num(value: unknown): number | null {
    return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

/** Активный спринт из файлов спринтов; ёмкость — `capacity_sp` спринта. */
export function activeSprint(
    sprints: ReadonlyMap<string, string>,
): { id: string; end: string | null; capacity: number | null } | null {
    for (const [path, text] of sprints) {
        const data = readFrontmatter(text)?.data;
        if (data?.status !== 'active') continue;
        return {
            id: str(data.id) ?? path.slice(path.lastIndexOf('/') + 1, -3),
            end: str(data.end),
            capacity: num(data.capacity_sp),
        };
    }
    return null;
}

/** Задача — файл в `tasks/` (и черновики `tasks/_drafts/`), кроме записки папки. */
export function isTaskPath(path: string): boolean {
    return /^tasks\/(?:_drafts\/)?[^/]+\.md$/.test(path) && !path.endsWith('/index.md');
}

/**
 * Доска (экран 2, M3): колонки — статусы без `backlog`. На доске задачи активного спринта и
 * незакрытые задачи без спринта. Порядок в колонке: закреплённые по `pin.rank`, затем по баллу
 * приоритета, задачи без балла — в конце; ручной порядок не храним.
 */
export function buildBoard(tasks: ReadonlyMap<string, string>, options: BoardOptions): Board {
    const { statuses, prioritization } = options;
    const sprint = options.sprints ? activeSprint(options.sprints) : null;
    const finals = new Set(statuses.filter((s) => s.final).map((s) => s.id));
    const parsed: { path: string; data: Record<string, unknown>; body: string }[] = [];
    const statusById = new Map<string, string>();
    for (const [path, text] of tasks) {
        if (!isTaskPath(path)) continue;
        const result = readFrontmatter(text);
        if (!result) continue;
        const { data, body } = result;
        parsed.push({ path, data, body });
        const id = str(data.id);
        if (id) statusById.set(id, str(data.status) ?? 'backlog');
    }

    let planned = 0;
    const cards: BoardCard[] = [];
    for (const { path, data, body } of parsed) {
        const status = str(data.status) ?? 'backlog';
        const taskSprint = str(data.sprint);
        const estimate = num(data.estimate);
        if (sprint && taskSprint === sprint.id) planned += estimate ?? 0;
        if (status === 'backlog') continue;
        // Нет активного спринта — все задачи вне бэклога.
        const onBoard =
            !sprint || taskSprint === sprint.id || (taskSprint === null && !finals.has(status));
        if (!onBoard) continue;

        const blockedBy = Array.isArray(data.blocked_by) ? data.blocked_by.map(String) : [];
        const blocker = blockedBy.find((id) => {
            const s = statusById.get(id);
            return s === undefined || !finals.has(s);
        });
        const pin =
            data.pin && typeof data.pin === 'object'
                ? (data.pin as { rank?: unknown; reason?: unknown })
                : null;
        const badge: BoardBadge | null = blocker
            ? { kind: 'blocked', text: `Ждёт ${blocker}`, blocker }
            : pin && str(pin.reason)
              ? { kind: 'pinned', text: `Закреплена: ${String(pin.reason)}` }
              : null;
        const links = new Set(
            findLinkSpans(body)
                .map((l) => l.target)
                .filter((t) => !TASK_ID.test(t) && !t.startsWith('draft:')),
        ).size;
        cards.push({
            path,
            label: taskLabel(data.id),
            title: str(data.title) ?? '',
            type: str(data.type) ?? 'feature',
            status,
            assignee: str(data.assignee),
            epic: str(data.epic),
            sprint: taskSprint,
            estimate,
            links,
            score: priorityScore(data.score, prioritization),
            pin: pin ? (num(pin.rank) ?? Number.MAX_SAFE_INTEGER) : null,
            badge,
            done: finals.has(status),
        });
    }

    const order = (a: BoardCard, b: BoardCard) => {
        if (a.pin !== null || b.pin !== null) {
            if (a.pin === null) return 1;
            if (b.pin === null) return -1;
            if (a.pin !== b.pin) return a.pin - b.pin;
        }
        if (a.score !== b.score) {
            if (a.score === null) return 1;
            if (b.score === null) return -1;
            return b.score - a.score;
        }
        return a.label.localeCompare(b.label) || a.path.localeCompare(b.path);
    };
    const byStatus = new Map<string, BoardCard[]>();
    for (const card of cards) {
        const list = byStatus.get(card.status) ?? [];
        list.push(card);
        byStatus.set(card.status, list);
    }
    const columns = statuses
        .filter((s) => s.id !== 'backlog')
        .map((status) => ({ status, cards: (byStatus.get(status.id) ?? []).sort(order) }));
    // Статус, которого нет в workspace.yml, — отдельной колонкой в конце, чтобы задача не пропала.
    for (const [id, list] of byStatus) {
        if (!statuses.some((s) => s.id === id))
            columns.push({ status: statusInfo(id, statuses), cards: list.sort(order) });
    }
    return {
        columns,
        sprint: sprint
            ? { id: sprint.id, end: sprint.end, planned, capacity: sprint.capacity }
            : null,
    };
}

/** Подсказка недоступной колонки: «Из «Готово» можно только в «В работе»». */
export function transitionHint(from: StatusInfo, allowed: readonly StatusInfo[]): string {
    if (allowed.length === 0) return `Из «${from.label}» переходов нет`;
    return `Из «${from.label}» можно только в ${allowed.map((s) => `«${s.label}»`).join(', ')}`;
}

/** Быстрые фильтры доски (чипы на макете): эпик, типы, без исполнителя, мои задачи. */
export interface BoardFilter {
    epic?: string | null;
    /** Пусто — все типы. */
    types?: readonly string[];
    unassigned?: boolean;
    assignee?: string | null;
}

export function filterBoard(board: Board, filter: BoardFilter): Board {
    const types = filter.types ?? [];
    const keep = (card: BoardCard) =>
        (!filter.epic || card.epic === filter.epic) &&
        (types.length === 0 || types.includes(card.type)) &&
        (!filter.unassigned || card.assignee === null) &&
        (!filter.assignee || card.assignee === filter.assignee);
    return { ...board, columns: board.columns.map((c) => ({ ...c, cards: c.cards.filter(keep) })) };
}

/** Эпики задач на доске — для чипов «Эпик: …», по алфавиту. */
export function boardEpics(board: Board): string[] {
    return [...new Set(board.columns.flatMap((c) => c.cards.map((card) => card.epic)))]
        .filter((e): e is string => e !== null)
        .sort();
}
