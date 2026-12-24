//! Свободное время команды (этап 2, вне плана ТЗ): у каждого участника файл
//! `availability/<логин>.yml` — недельная сетка свободных окон + исключения на конкретные
//! даты. Руководитель видит зелёные окна по каждому и общие окна для созвона.

import { stringify } from 'yaml';

import { parseYaml } from '../format/yaml';

/** Дни недели — ключи недельной сетки. */
export const DAY_KEYS = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'] as const;

export type DayKey = (typeof DAY_KEYS)[number];

/** Интервал свободного времени, `HH:MM` — `HH:MM` (конец не включён). */
export type TimeWindow = readonly [start: string, end: string];

/** Файл `availability/<логин>.yml`. */
export interface Availability {
    login: string;
    /** Часовой пояс участника, например `Europe/Moscow`. Пока только подпись — интервалы местные. */
    timezone: string | null;
    /** Свободные окна по дням недели. */
    week: Record<DayKey, TimeWindow[]>;
    /** Исключения на дату `YYYY-MM-DD`: окна этого дня (пустой массив — день занят целиком). */
    exceptions: Record<string, TimeWindow[]>;
}

const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;

/** Дни недели даты `YYYY-MM-DD` (UTC — самой даты достаточно). */
export function dayKeyOf(date: string): DayKey {
    const index = new Date(`${date}T00:00:00Z`).getUTCDay();
    // getUTCDay: 0 = воскресенье; наши ключи начинаются с понедельника.
    return DAY_KEYS[(index + 6) % 7] as DayKey;
}

/** `HH:MM` в минуты; некорректное — null. */
export function toMinutes(time: string): number | null {
    if (!TIME.test(time)) return null;
    const [hours, minutes] = time.split(':');
    return Number(hours) * 60 + Number(minutes);
}

/** `минуты` → `HH:MM`. */
export function fromMinutes(minutes: number): string {
    const hours = Math.floor(minutes / 60);
    const rest = minutes % 60;
    return `${String(hours).padStart(2, '0')}:${String(rest).padStart(2, '0')}`;
}

/** Нормализовать интервалы: корректные, start < end, без нулевых, по возрастанию начала. */
function normalize(windows: unknown): TimeWindow[] {
    if (!Array.isArray(windows)) return [];
    const parsed: { start: number; end: number; window: TimeWindow }[] = [];
    for (const item of windows) {
        if (!Array.isArray(item) || item.length !== 2) continue;
        const pair = item as unknown[];
        const start = pair[0];
        const end = pair[1];
        if (typeof start !== 'string' || typeof end !== 'string') continue;
        const from = toMinutes(start);
        const to = toMinutes(end);
        if (from === null || to === null || to <= from) continue;
        parsed.push({ start: from, end: to, window: [start, end] });
    }
    return parsed.sort((a, b) => a.start - b.start).map((entry) => entry.window);
}

function windowsOf(value: unknown): Record<DayKey, TimeWindow[]> {
    const week = {} as Record<DayKey, TimeWindow[]>;
    const source = value !== null && typeof value === 'object' ? (value as Record<string, unknown>) : {};
    for (const day of DAY_KEYS) week[day] = normalize(source[day]);
    return week;
}

function exceptionsOf(value: unknown): Record<string, TimeWindow[]> {
    const exceptions: Record<string, TimeWindow[]> = {};
    if (value !== null && typeof value === 'object') {
        for (const [date, windows] of Object.entries(value as Record<string, unknown>)) {
            if (/^\d{4}-\d{2}-\d{2}$/.test(date)) exceptions[date] = normalize(windows);
        }
    }
    return exceptions;
}

/** Разбор файла; битый или не про логина — null (участник «не заполнил»). */
export function parseAvailability(text: string, login: string): Availability | null {
    const parsed = parseYaml(text);
    if (!parsed.success) return null;
    const value = parsed.file.data;
    if (typeof value !== 'object' || value === null) return null;
    const owner = typeof value.login === 'string' && value.login !== '' ? value.login : login;
    return {
        login: owner,
        timezone: typeof value.timezone === 'string' && value.timezone !== '' ? value.timezone : null,
        week: windowsOf(value.week),
        exceptions: exceptionsOf(value.exceptions),
    };
}

function yamlWindows(windows: TimeWindow[]): unknown {
    return windows.map(([start, end]) => [start, end]);
}

/** Файл в текст: ключи по порядку — login, timezone, week (пн…вс), exceptions (даты по возрастанию). */
export function serializeAvailability(schedule: Availability): string {
    const week: Record<string, unknown> = {};
    for (const day of DAY_KEYS) week[day] = yamlWindows(schedule.week[day] ?? []);
    const exceptions: Record<string, unknown> = {};
    for (const date of Object.keys(schedule.exceptions).sort())
        exceptions[date] = yamlWindows(schedule.exceptions[date] ?? []);
    const doc: Record<string, unknown> = {
        login: schedule.login,
        ...(schedule.timezone ? { timezone: schedule.timezone } : {}),
        week,
        exceptions,
    };
    return `${stringify(doc, { lineWidth: 0 })}\n`;
}

/** Окна участника на дату: исключение перекрывает недельную сетку. */
export function windowsFor(schedule: Availability, date: string): TimeWindow[] {
    const exception = schedule.exceptions[date];
    if (exception) return exception;
    return schedule.week[dayKeyOf(date)] ?? [];
}

/** Пересечение двух списков окон (оба нормализованы). */
export function intersectWindows(a: TimeWindow[], b: TimeWindow[]): TimeWindow[] {
    const result: TimeWindow[] = [];
    for (const first of a)
        for (const second of b) {
            const start = Math.max(toMinutes(first[0]) ?? 0, toMinutes(second[0]) ?? 0);
            const end = Math.min(toMinutes(first[1]) ?? 1440, toMinutes(second[1]) ?? 1440);
            if (end > start) result.push([fromMinutes(start), fromMinutes(end)]);
        }
    return result;
}

/** Общие окна всех перечисленных расписаний на дату (для созвона). */
export function commonWindows(schedules: Availability[], date: string): TimeWindow[] {
    const lists = schedules.map((schedule) => windowsFor(schedule, date));
    if (lists.length === 0) return [];
    return lists.reduce((acc, list) => intersectWindows(acc, list));
}

/** Общие окна, в которые влезает созвон указанной длительности (минут). */
export function findSlots(
    schedules: Availability[],
    date: string,
    durationMinutes: number,
): TimeWindow[] {
    return commonWindows(schedules, date).filter(
        ([start, end]) => (toMinutes(end) ?? 0) - (toMinutes(start) ?? 0) >= durationMinutes,
    );
}
