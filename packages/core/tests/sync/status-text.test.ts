import { describe, expect, it } from 'vitest';

import { ago, plural, type SyncState, syncStatusText } from '../../src';

const base: SyncState = {
    phase: 'idle',
    lastSyncedAt: null,
    pending: 0,
    conflictPaths: [],
    conflicts: [],
    message: null,
    notices: [],
};
const NOW = Date.UTC(2026, 10, 4, 12, 0);
const min = 60_000;

describe('статус синхронизации', () => {
    it.each([
        [{}, 'Ещё не синхронизировано'],
        [{ lastSyncedAt: NOW - 20_000 }, 'Синхронизировано только что'],
        [{ lastSyncedAt: NOW - 2 * min }, 'Синхронизировано 2 минуты назад'],
        [{ phase: 'syncing' }, 'Синхронизация…'],
        [{ phase: 'offline' }, 'Нет сети — работаем локально'],
        [{ phase: 'conflict', conflictPaths: ['a'] }, 'Конфликт в 1 файле — нужно решение'],
        [{ phase: 'conflict', conflictPaths: ['a', 'b'] }, 'Конфликт в 2 файлах — нужно решение'],
        [{ phase: 'rejected' }, 'Изменение не принято хостингом'],
        [{ phase: 'error' }, 'Синхронизация не удалась'],
    ] as [Partial<SyncState>, string][])('%j', (patch, text) => {
        expect(syncStatusText({ ...base, ...patch }, NOW)).toBe(text);
    });

    it.each([
        [1 * min, '1 минуту назад'],
        [5 * min, '5 минут назад'],
        [21 * min, '21 минуту назад'],
        [61 * min, '1 час назад'],
        [3 * 60 * min, '3 часа назад'],
        [26 * 60 * min, 'вчера'],
        [3 * 24 * 60 * min, '3 дня назад'],
        [11 * 24 * 60 * min, '11 дней назад'],
        [-5 * min, 'только что'],
    ])('%i мс назад → %s', (delta, text) => {
        expect(ago(NOW - delta, NOW)).toBe(text);
    });

    it('склонение', () => {
        expect(
            [1, 2, 5, 11, 12, 14, 21, 22, 25, 111].map((n) => plural(n, 'файл', 'файла', 'файлов')),
        ).toEqual([
            'файл',
            'файла',
            'файлов',
            'файлов',
            'файлов',
            'файлов',
            'файл',
            'файла',
            'файлов',
            'файлов',
        ]);
    });
});
