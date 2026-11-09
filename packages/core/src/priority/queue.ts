/**
 * Очередь бэклога (M6):
 * 1. закреплённые задачи — по `pin.rank`;
 * 2. остальные — топологическая сортировка по `blocked_by` (алгоритм Кана, готовые задачи берутся
 *    по убыванию балла): блокер всегда выше задачи, которую блокирует;
 * 3. блокер встаёт в очередь с баллом самой важной задачи, которую он (прямо или через других)
 *    блокирует. Если это выше его собственного балла — подпись «Поднята из-за TASK-…».
 *    Закреплённая задача поднимает своих блокеров в начало незакреплённых;
 * 4. цикл — предупреждение со списком задач, рёбра внутри цикла для сортировки не учитываются.
 * Задачи без балла («Нужна оценка») — в конце, если их не поднял блокируемый.
 */

export interface QueueTask {
    /** ID задачи; у черновика — путь файла. */
    id: string;
    score: number | null;
    pin?: { rank: number; reason: string } | null;
    blockedBy: readonly string[];
    /** SP — для границы спринта; в порядок не входит. */
    estimate?: number | null;
}

export interface QueueEntry {
    id: string;
    /** Место в очереди, с 1. */
    position: number;
    score: number | null;
    estimate: number | null;
    pin: { rank: number; reason: string } | null;
    /** Задача, ради которой эта поднята выше своего балла. */
    raisedBy: string | null;
    /** Балла нет — «Нужна оценка». */
    needsEstimate: boolean;
    /** Блокеры из очереди, которые учтены в порядке (без рёбер циклов). */
    blockedBy: string[];
}

export type QueueWarning =
    | { kind: 'cycle'; tasks: string[] }
    /** Закреплённая задача стоит выше своего незакреплённого блокера. */
    | { kind: 'pinned-above-blocker'; task: string; blocker: string };

export interface Queue {
    entries: QueueEntry[];
    warnings: QueueWarning[];
}

/** Важность: [уровень, значение]. Уровни: 1 — закреплённая (значение −rank), 0 — балл, −1 — без балла. */
type Rank = readonly [number, number];

const NO_SCORE: Rank = [-1, 0];

function compareRank(a: Rank, b: Rank): number {
    return a[0] - b[0] || a[1] - b[1];
}

const collator = new Intl.Collator('en', { numeric: true });

/** Компоненты сильной связности (Тарьян, без рекурсии). Возвращает номер компоненты каждой вершины. */
function components(
    count: number,
    edges: readonly number[][],
): { comp: Int32Array; groups: number[][] } {
    const index = new Int32Array(count).fill(-1);
    const low = new Int32Array(count);
    const onStack = new Uint8Array(count);
    const comp = new Int32Array(count).fill(-1);
    const stack: number[] = [];
    const groups: number[][] = [];
    let counter = 0;
    for (let root = 0; root < count; root += 1) {
        if (index[root] !== -1) continue;
        const work: [number, number][] = [[root, 0]];
        while (work.length > 0) {
            const frame = work[work.length - 1] as [number, number];
            const [v, next] = frame;
            if (next === 0) {
                index[v] = low[v] = counter;
                counter += 1;
                stack.push(v);
                onStack[v] = 1;
            }
            const out = edges[v] as number[];
            if (next < out.length) {
                frame[1] = next + 1;
                const w = out[next] as number;
                if (index[w] === -1) {
                    work.push([w, 0]);
                } else if (onStack[w]) {
                    low[v] = Math.min(low[v] as number, index[w] as number);
                }
                continue;
            }
            work.pop();
            const parent = work[work.length - 1];
            if (parent) low[parent[0]] = Math.min(low[parent[0]] as number, low[v] as number);
            if (low[v] === index[v]) {
                const group: number[] = [];
                let w: number;
                do {
                    w = stack.pop() as number;
                    onStack[w] = 0;
                    comp[w] = groups.length;
                    group.push(w);
                } while (w !== v);
                groups.push(group);
            }
        }
    }
    return { comp, groups };
}

/** Двоичная куча с внешним сравнением (меньше — раньше). */
class Heap {
    private items: number[] = [];
    constructor(private readonly before: (a: number, b: number) => boolean) {}

    get size(): number {
        return this.items.length;
    }

    push(value: number): void {
        const items = this.items;
        items.push(value);
        let i = items.length - 1;
        while (i > 0) {
            const parent = (i - 1) >> 1;
            if (!this.before(items[i] as number, items[parent] as number)) break;
            [items[i], items[parent]] = [items[parent] as number, items[i] as number];
            i = parent;
        }
    }

    pop(): number {
        const items = this.items;
        const top = items[0] as number;
        const last = items.pop() as number;
        if (items.length > 0) {
            items[0] = last;
            let i = 0;
            for (;;) {
                const l = 2 * i + 1;
                const r = l + 1;
                let m = i;
                if (l < items.length && this.before(items[l] as number, items[m] as number)) m = l;
                if (r < items.length && this.before(items[r] as number, items[m] as number)) m = r;
                if (m === i) break;
                [items[i], items[m]] = [items[m] as number, items[i] as number];
                i = m;
            }
        }
        return top;
    }
}

export function buildQueue(tasks: readonly QueueTask[]): Queue {
    // Повтор ID — берётся первая задача.
    const list: QueueTask[] = [];
    const indexOf = new Map<string, number>();
    for (const task of tasks) {
        if (indexOf.has(task.id)) continue;
        indexOf.set(task.id, list.length);
        list.push(task);
    }
    const n = list.length;
    // Порядок при равенстве — по ID с учётом чисел (TASK-9999 раньше TASK-10000).
    const tie = new Int32Array(n);
    [...list.keys()]
        .sort((a, b) => collator.compare((list[a] as QueueTask).id, (list[b] as QueueTask).id))
        .forEach((v, i) => (tie[v] = i));

    // Рёбра блокер → блокируемая.
    const out: number[][] = Array.from({ length: n }, () => []);
    list.forEach((task, v) => {
        for (const id of new Set(task.blockedBy)) {
            const b = indexOf.get(id);
            if (b !== undefined && b !== v) (out[b] as number[]).push(v);
        }
    });

    const warnings: QueueWarning[] = [];
    const { comp, groups } = components(n, out);
    for (const group of groups) {
        if (group.length < 2) continue;
        const ids = group.map((v) => (list[v] as QueueTask).id).sort(collator.compare);
        warnings.push({ kind: 'cycle', tasks: ids });
    }
    // Рёбра без циклов.
    const dag = out.map((targets, v) => targets.filter((w) => comp[w] !== comp[v]));
    const pinned = (v: number) => Boolean((list[v] as QueueTask).pin);

    // Собственная важность.
    const own: Rank[] = list.map((task) =>
        task.pin
            ? [1, -task.pin.rank]
            : task.score !== null && Number.isFinite(task.score)
              ? [0, task.score]
              : NO_SCORE,
    );

    // Топологический порядок (любой) — чтобы унаследовать важность от конца к началу.
    const indegree = new Int32Array(n);
    for (const targets of dag) for (const w of targets) indegree[w] = (indegree[w] as number) + 1;
    const topo: number[] = [];
    for (let v = 0; v < n; v += 1) if (indegree[v] === 0) topo.push(v);
    for (let i = 0; i < topo.length; i += 1) {
        for (const w of dag[topo[i] as number] as number[]) {
            indegree[w] = (indegree[w] as number) - 1;
            if (indegree[w] === 0) topo.push(w);
        }
    }

    const effective: Rank[] = own.slice();
    const origin = Int32Array.from({ length: n }, (_, v) => v);
    for (let i = topo.length - 1; i >= 0; i -= 1) {
        const v = topo[i] as number;
        for (const w of dag[v] as number[]) {
            if (compareRank(effective[w] as Rank, effective[v] as Rank) > 0) {
                effective[v] = effective[w] as Rank;
                origin[v] = origin[w] as number;
            }
        }
    }

    // Закреплённые — сверху по rank; блокер ниже закреплённой — предупреждение.
    const head = [...list.keys()]
        .filter(pinned)
        .sort(
            (a, b) =>
                compareRank(own[b] as Rank, own[a] as Rank) ||
                (tie[a] as number) - (tie[b] as number),
        );
    for (const v of head) {
        for (const id of new Set((list[v] as QueueTask).blockedBy)) {
            const b = indexOf.get(id);
            if (b !== undefined && b !== v && !pinned(b) && comp[b] !== comp[v]) {
                warnings.push({
                    kind: 'pinned-above-blocker',
                    task: (list[v] as QueueTask).id,
                    blocker: id,
                });
            }
        }
    }

    // Кан по незакреплённым: готовые — по унаследованной важности, затем по своей, затем по ID.
    const waiting = new Int32Array(n);
    for (let v = 0; v < n; v += 1) {
        if (pinned(v)) continue;
        for (const w of dag[v] as number[]) if (!pinned(w)) waiting[w] = (waiting[w] as number) + 1;
    }
    const heap = new Heap(
        (a, b) =>
            (compareRank(effective[b] as Rank, effective[a] as Rank) ||
                compareRank(own[b] as Rank, own[a] as Rank) ||
                (tie[a] as number) - (tie[b] as number)) < 0,
    );
    for (let v = 0; v < n; v += 1) if (!pinned(v) && waiting[v] === 0) heap.push(v);
    const tail: number[] = [];
    while (heap.size > 0) {
        const v = heap.pop();
        tail.push(v);
        for (const w of dag[v] as number[]) {
            if (pinned(w)) continue;
            waiting[w] = (waiting[w] as number) - 1;
            if (waiting[w] === 0) heap.push(w);
        }
    }

    const entries = [...head, ...tail].map((v, i): QueueEntry => {
        const task = list[v] as QueueTask;
        const raised =
            !task.pin && origin[v] !== v && compareRank(effective[v] as Rank, own[v] as Rank) > 0;
        const score = task.score !== null && Number.isFinite(task.score) ? task.score : null;
        return {
            id: task.id,
            position: i + 1,
            score,
            estimate: task.estimate ?? null,
            pin: task.pin ?? null,
            raisedBy: raised ? (list[origin[v] as number] as QueueTask).id : null,
            needsEstimate: score === null,
            blockedBy: [...new Set(task.blockedBy)].filter((id) => {
                const b = indexOf.get(id);
                return b !== undefined && b !== v && comp[b] !== comp[v];
            }),
        };
    });
    return { entries, warnings };
}
