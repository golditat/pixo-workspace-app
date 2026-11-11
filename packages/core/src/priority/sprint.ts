/**
 * Граница спринта (M6): идём по очереди и складываем `estimate`, пока не превысим ёмкость.
 * Задача, которая не влезает, пропускается; следующие берутся, если влезают и не зависят
 * (прямо или через других) от пропущенной. Задачи без `estimate` автоматически не попадают —
 * и зависящие от них тоже. Учитываются только блокеры выше по очереди: блокер ниже — ребро
 * цикла или закреплённая задача над блокером, очередь их уже не соблюдает.
 */

export interface SprintCandidate {
    id: string;
    estimate: number | null;
    blockedBy: readonly string[];
}

export type SprintFit =
    | { id: string; fit: 'in' }
    /** Не влезает в оставшуюся ёмкость. */
    | { id: string; fit: 'over' }
    | { id: string; fit: 'no-estimate' }
    /** Зависит от задачи, которая не попала в спринт. */
    | { id: string; fit: 'blocked'; blocker: string };

export interface SprintCut {
    /** По порядку очереди. */
    items: SprintFit[];
    /** ID задач, попавших в спринт. */
    included: string[];
    /** Сумма SP попавших. */
    used: number;
    capacity: number;
    /** Индекс в очереди после последней попавшей задачи — там рисуется граница; нет попавших — 0. */
    boundary: number;
}

const EPSILON = 1e-9;

export function sprintCut(queue: readonly SprintCandidate[], capacity: number): SprintCut {
    const items: SprintFit[] = [];
    const included: string[] = [];
    const left = new Set<string>();
    let used = 0;
    let boundary = 0;
    queue.forEach((task, i) => {
        const blocker = task.blockedBy.find((id) => left.has(id));
        let fit: SprintFit;
        if (blocker !== undefined) {
            fit = { id: task.id, fit: 'blocked', blocker };
        } else if (
            task.estimate === null ||
            !Number.isFinite(task.estimate) ||
            task.estimate <= 0
        ) {
            fit = { id: task.id, fit: 'no-estimate' };
        } else if (used + task.estimate > capacity + EPSILON) {
            fit = { id: task.id, fit: 'over' };
        } else {
            fit = { id: task.id, fit: 'in' };
            used += task.estimate;
            included.push(task.id);
            boundary = i + 1;
        }
        if (fit.fit !== 'in') left.add(task.id);
        items.push(fit);
    });
    return { items, included, used, capacity, boundary };
}

/** Ёмкость спринта: `capacity_sp` файла спринта, иначе `sprints.capacity_sp` из workspace.yml. */
export function sprintCapacity(
    sprint: { capacity_sp?: unknown } | null | undefined,
    workspaceDefault: number | null | undefined,
): number | null {
    const own = sprint?.capacity_sp;
    if (typeof own === 'number' && Number.isFinite(own) && own > 0) return own;
    return typeof workspaceDefault === 'number' &&
        Number.isFinite(workspaceDefault) &&
        workspaceDefault > 0
        ? workspaceDefault
        : null;
}
