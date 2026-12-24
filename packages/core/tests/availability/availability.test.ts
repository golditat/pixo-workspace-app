import { describe, expect, it } from 'vitest';

import {
    commonWindows,
    DAY_KEYS,
    dayKeyOf,
    findSlots,
    fromMinutes,
    intersectWindows,
    parseAvailability,
    serializeAvailability,
    windowsFor,
} from '../../src';

const FILE = `login: ivan-petrov
timezone: Europe/Moscow
week:
    mon:
        - - '09:00'
          - '12:00'
        - - '14:00'
          - '18:00'
    tue: []
    wed:
        - - '10:00'
          - '16:00'
    thu: []
    fri:
        - - '09:00'
          - '13:00'
    sat: []
    sun: []
exceptions:
    '2026-12-15': []
    '2026-12-16':
        - - '10:00'
          - '13:00'
`;

describe('календарь доступности', () => {
    it('разбор: неделя, исключения, битые интервалы отброшены', () => {
        const schedule = parseAvailability(FILE, 'ivan-petrov');
        expect(schedule).not.toBeNull();
        expect(schedule?.login).toBe('ivan-petrov');
        expect(schedule?.timezone).toBe('Europe/Moscow');
        expect(schedule?.week.mon).toEqual([
            ['09:00', '12:00'],
            ['14:00', '18:00'],
        ]);
        expect(schedule?.week.tue).toEqual([]);
        expect(schedule?.exceptions['2026-12-15']).toEqual([]);
        expect(schedule?.exceptions['2026-12-16']).toEqual([['10:00', '13:00']]);
    });

    it('битый файл или не про того — null', () => {
        expect(parseAvailability('weeks: [', 'x')).toBeNull();
        expect(parseAvailability('- просто\n- список\n', 'x')).toBeNull();
    });

    it('окна на дату: день недели и исключение перекрывают сетку', () => {
        const schedule = parseAvailability(FILE, 'ivan-petrov');
        expect(schedule).not.toBeNull();
        // 2026-12-14 — понедельник.
        expect(dayKeyOf('2026-12-14')).toBe('mon');
        expect(windowsFor(schedule!, '2026-12-14')).toEqual([
            ['09:00', '12:00'],
            ['14:00', '18:00'],
        ]);
        // Исключение: весь день занят.
        expect(windowsFor(schedule!, '2026-12-15')).toEqual([]);
        // Исключение: свои окна вместо недельных.
        expect(windowsFor(schedule!, '2026-12-16')).toEqual([['10:00', '13:00']]);
    });

    it('пересечение и общие окна нескольких участников', () => {
        const a = [
            ['09:00', '12:00'],
            ['14:00', '18:00'],
        ] as const;
        const b = [['10:00', '15:00']] as const;
        expect(intersectWindows(a, b)).toEqual([
            ['10:00', '12:00'],
            ['14:00', '15:00'],
        ]);
        const scheduleA = parseAvailability(
            'login: a\nweek:\n    mon:\n        - - \'09:00\'\n          - \'12:00\'\n',
            'a',
        );
        const scheduleB = parseAvailability(
            'login: b\nweek:\n    mon:\n        - - \'10:00\'\n          - \'15:00\'\n',
            'b',
        );
        expect(commonWindows([scheduleA!, scheduleB!], '2026-12-14')).toEqual([
            ['10:00', '12:00'],
        ]);
    });

    it('слот для созвона: влезает по длительности', () => {
        const schedule = parseAvailability(FILE, 'ivan-petrov');
        expect(findSlots([schedule!], '2026-12-14', 60)).toEqual([
            ['09:00', '12:00'],
            ['14:00', '18:00'],
        ]);
        expect(findSlots([schedule!], '2026-12-14', 180)).toEqual([
            ['09:00', '12:00'],
            ['14:00', '18:00'],
        ]);
        expect(findSlots([schedule!], '2026-12-14', 240)).toEqual([['14:00', '18:00']]);
        expect(findSlots([schedule!], '2026-12-14', 300)).toEqual([]);
    });

    it('круг: сериализация читается обратно; минуты', () => {
        const schedule = parseAvailability(FILE, 'ivan-petrov');
        const round = parseAvailability(serializeAvailability(schedule!), 'ivan-petrov');
        expect(round).toEqual(schedule);
        expect(DAY_KEYS).toHaveLength(7);
        expect(fromMinutes(540)).toBe('09:00');
        expect(fromMinutes(18 * 60)).toBe('18:00');
    });
});
