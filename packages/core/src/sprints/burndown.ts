/**
 * Burndown (M4 п. 4) — из истории `status` задач спринта (`git log`), отдельно ничего не храним.
 * Остаток на конец дня — сумма `estimate` задач спринта, чей статус на тот момент не закрытый.
 * Состав и оценки — текущие (поле `sprint` и `estimate` сейчас).
 */

export interface StatusChange {
    /** Время коммита, мс Unix. */
    at: number;
    status: string;
}

export interface BurndownTask {
    estimate: number | null;
    /** Статус по версиям файла, в любом порядке. */
    history: readonly StatusChange[];
    /** Статус сейчас (рабочая копия, в том числе не отправленные правки). */
    current: string;
}

export interface BurndownDay {
    /** `YYYY-MM-DD`. */
    date: string;
    /** Идеальная линия: от общего объёма до нуля к концу спринта. */
    ideal: number;
    /** Факт; дни после сегодня — `null`. */
    remaining: number | null;
}

export interface Burndown {
    total: number;
    days: BurndownDay[];
}

function round(value: number): number {
    return Math.round(value * 100) / 100;
}

function nextDay(date: string): string {
    const d = new Date(`${date}T00:00:00Z`);
    d.setUTCDate(d.getUTCDate() + 1);
    return d.toISOString().slice(0, 10);
}

/** Статус задачи на момент `at`: последняя версия не позже; раньше первой — первая. */
function statusAt(task: BurndownTask, sorted: StatusChange[], at: number): string {
    let status = sorted[0]?.status ?? task.current;
    for (const change of sorted) {
        if (change.at > at) break;
        status = change.status;
    }
    return status;
}

/**
 * Дни спринта от `start` до `end` включительно. `dayEnd(date)` — конец дня в мс (местное время
 * считает вызывающий); `today` — дни после него без факта, сегодня — по текущим статусам.
 */
export function buildBurndown(
    sprint: { start: string; end: string },
    tasks: readonly BurndownTask[],
    options: { finals: ReadonlySet<string>; today: string; dayEnd: (date: string) => number },
): Burndown {
    const total = round(tasks.reduce((sum, t) => sum + (t.estimate ?? 0), 0));
    const prepared = tasks.map((task) => ({
        task,
        sorted: [...task.history].sort((a, b) => a.at - b.at),
    }));
    const dates: string[] = [];
    for (let d = sprint.start; d <= sprint.end && dates.length < 366; d = nextDay(d)) dates.push(d);
    const steps = Math.max(1, dates.length - 1);
    const days = dates.map((date, i): BurndownDay => {
        const ideal = round(total - (total * i) / steps);
        if (date > options.today) return { date, ideal, remaining: null };
        const at = options.dayEnd(date);
        let remaining = 0;
        for (const { task, sorted } of prepared) {
            const status = date === options.today ? task.current : statusAt(task, sorted, at);
            if (!options.finals.has(status)) remaining += task.estimate ?? 0;
        }
        return { date, ideal, remaining: round(remaining) };
    });
    return { total, days };
}
