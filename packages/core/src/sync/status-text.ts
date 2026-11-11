import type { SyncState } from './controller';

/** Русское склонение: 1 минута, 2 минуты, 5 минут. */
export function plural(n: number, one: string, few: string, many: string): string {
    const mod10 = n % 10;
    const mod100 = n % 100;
    if (mod10 === 1 && mod100 !== 11) return one;
    if (mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)) return few;
    return many;
}

/** «2 минуты назад», «только что», «3 часа назад», «вчера», «5 дней назад». */
export function ago(then: number, now: number): string {
    const minutes = Math.floor(Math.max(now - then, 0) / 60_000);
    if (minutes < 1) return 'только что';
    if (minutes < 60) return `${minutes} ${plural(minutes, 'минуту', 'минуты', 'минут')} назад`;
    const hours = Math.floor(minutes / 60);
    if (hours < 24) return `${hours} ${plural(hours, 'час', 'часа', 'часов')} назад`;
    const days = Math.floor(hours / 24);
    if (days === 1) return 'вчера';
    return `${days} ${plural(days, 'день', 'дня', 'дней')} назад`;
}

/** Строка статуса синхронизации для интерфейса (M1). */
export function syncStatusText(state: SyncState, now: number): string {
    switch (state.phase) {
        case 'syncing':
            return 'Синхронизация…';
        case 'offline':
            return 'Нет сети — работаем локально';
        case 'conflict': {
            const n = state.conflictPaths.length;
            return `Конфликт в ${n} ${plural(n, 'файле', 'файлах', 'файлах')} — нужно решение`;
        }
        case 'rejected':
            return 'Изменение не принято хостингом';
        case 'error':
            return 'Синхронизация не удалась';
        case 'idle':
            return state.lastSyncedAt === null
                ? 'Ещё не синхронизировано'
                : `Синхронизировано ${ago(state.lastSyncedAt, now)}`;
    }
}
