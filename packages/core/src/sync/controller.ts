import type { FileChoices } from '../merge/file';
import {
    type CommitGroup,
    commitPending,
    type FileConflict,
    type GitPort,
    type Numbered,
    type Renumbered,
    runSync,
    type SyncHooks,
    type SyncResult,
} from './engine';

/** Правки пишутся на диск через 500 мс после последнего ввода (M1). */
export const AUTOSAVE_DELAY_MS = 500;
/** Коммит через 60 с бездействия (M1). */
export const IDLE_COMMIT_MS = 60_000;
/** Автосинхронизация раз в 2 минуты, если включена (M1). */
export const AUTO_SYNC_MS = 120_000;

/** Часы и таймеры — подменяются в тестах. */
export interface Clock {
    now(): number;
    setTimeout(fn: () => void, ms: number): unknown;
    clearTimeout(handle: unknown): void;
    setInterval(fn: () => void, ms: number): unknown;
    clearInterval(handle: unknown): void;
}

export const systemClock: Clock = {
    now: () => Date.now(),
    setTimeout: (fn, ms) => setTimeout(fn, ms),
    clearTimeout: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>),
    setInterval: (fn, ms) => setInterval(fn, ms),
    clearInterval: (handle) => clearInterval(handle as ReturnType<typeof setInterval>),
};

export type SyncPhase = 'idle' | 'syncing' | 'offline' | 'conflict' | 'rejected' | 'error';

export interface SyncState {
    phase: SyncPhase;
    /** Когда последний раз всё ушло в `origin/main`. */
    lastSyncedAt: number | null;
    /** Неотправленные изменения: файлы вне коммита + коммиты впереди `origin/main`. */
    pending: number;
    /** Файлы с конфликтом (phase = conflict). */
    conflictPaths: string[];
    /** Что решить в каждом файле (phase = conflict). */
    conflicts: FileConflict[];
    /** Причина отказа или текст ошибки (phase = rejected | error). */
    message: string | null;
    /** Уведомления последней синхронизации: номера черновиков, перенумерация. */
    notices: string[];
}

export interface SyncControllerOptions {
    git: GitPort;
    clientVersion: string;
    clock?: Clock;
    hooks?: SyncHooks;
    lastSyncedAt?: number | null;
    onChange?: (state: SyncState) => void;
}

/** Откладывает вызов, пока вызовы идут чаще `ms` (автосохранение 500 мс). */
export function debounce<A extends unknown[]>(
    fn: (...args: A) => void,
    ms: number,
    clock: Clock = systemClock,
) {
    let handle: unknown = null;
    const debounced = (...args: A) => {
        if (handle !== null) clock.clearTimeout(handle);
        handle = clock.setTimeout(() => {
            handle = null;
            fn(...args);
        }, ms);
    };
    debounced.cancel = () => {
        if (handle !== null) clock.clearTimeout(handle);
        handle = null;
    };
    return debounced;
}

/**
 * Синхронизация пространства: ручной запуск, коммит после 60 с бездействия, автосинхронизация
 * раз в 2 минуты. Не зависит от Vue и Tauri: состояние отдаётся через `onChange`.
 */
export class SyncController {
    private readonly git: GitPort;
    private readonly clock: Clock;
    private readonly options: SyncControllerOptions;
    private current: SyncState;
    private running: Promise<SyncResult | null> | null = null;
    private idleTimer: unknown = null;
    private autoTimer: unknown = null;
    private choices: Record<string, FileChoices> = {};
    private groups: CommitGroup[] = [];

    constructor(options: SyncControllerOptions) {
        this.options = options;
        this.git = options.git;
        this.clock = options.clock ?? systemClock;
        this.current = {
            phase: 'idle',
            lastSyncedAt: options.lastSyncedAt ?? null,
            pending: 0,
            conflictPaths: [],
            conflicts: [],
            message: null,
            notices: [],
        };
    }

    get state(): SyncState {
        return this.current;
    }

    private set(patch: Partial<SyncState>): void {
        this.current = { ...this.current, ...patch };
        this.options.onChange?.(this.current);
    }

    /** Пересчитать счётчик неотправленных изменений. */
    async refresh(): Promise<void> {
        const status = await this.git.status();
        this.set({ pending: status.changed + status.ahead });
    }

    /**
     * Операция из нескольких файлов (переименование со ссылками): при ближайшем коммите — одним коммитом.
     */
    group(group: CommitGroup): void {
        this.groups.push(group);
        this.noteEdit();
    }

    /** Группы для коммита; список очищается — коммит их забирает. */
    private takeGroups(): CommitGroup[] {
        const groups = this.groups;
        this.groups = [];
        return groups;
    }

    /** Человек что-то поменял: перезапустить таймер коммита по бездействию. */
    noteEdit(): void {
        if (this.idleTimer !== null) this.clock.clearTimeout(this.idleTimer);
        this.idleTimer = this.clock.setTimeout(() => {
            this.idleTimer = null;
            void this.commitIdle();
        }, IDLE_COMMIT_MS);
    }

    private async commitIdle(): Promise<void> {
        if (this.running) return;
        try {
            await commitPending(this.git, this.options.clientVersion, this.takeGroups());
            await this.refresh();
        } catch (error) {
            this.set({ phase: 'error', message: errorText(error) });
        }
    }

    /**
     * Решить конфликты и синхронизировать. Решения копятся: если пока ждали, в `origin/main`
     * появились новые правки, слияние пересчитается с теми же решениями.
     */
    resolve(choices: Record<string, FileChoices>): Promise<SyncResult | null> {
        for (const [path, choice] of Object.entries(choices)) {
            const prev = this.choices[path] ?? {};
            this.choices[path] = {
                ...prev,
                ...choice,
                fields: { ...prev.fields, ...choice.fields },
                body: { ...prev.body, ...choice.body },
            };
        }
        return this.sync();
    }

    /** Синхронизировать сейчас. Повторный вызов во время синхронизации ждёт текущую. */
    sync(): Promise<SyncResult | null> {
        if (this.running) return this.running;
        if (this.idleTimer !== null) {
            this.clock.clearTimeout(this.idleTimer);
            this.idleTimer = null;
        }
        this.set({ phase: 'syncing', message: null });
        this.running = this.doSync().finally(() => {
            this.running = null;
        });
        return this.running;
    }

    private async doSync(): Promise<SyncResult | null> {
        try {
            const result = await runSync(this.git, {
                clientVersion: this.options.clientVersion,
                choices: this.choices,
                groups: this.takeGroups(),
                ...(this.options.hooks ? { hooks: this.options.hooks } : {}),
            });
            const status = await this.git.status();
            const pending = status.changed + status.ahead;
            switch (result.kind) {
                case 'synced':
                    // Решения отработали — следующий конфликт начинается с чистого листа.
                    this.choices = {};
                    this.set({
                        phase: 'idle',
                        lastSyncedAt: this.clock.now(),
                        pending,
                        conflictPaths: [],
                        conflicts: [],
                        notices: syncNotices(result.numbered ?? [], result.renumbered ?? []),
                    });
                    break;
                case 'offline':
                    this.set({ phase: 'offline', pending });
                    break;
                case 'conflict':
                    this.set({
                        phase: 'conflict',
                        pending,
                        conflictPaths: result.files.map((file) => file.path),
                        conflicts: result.files,
                    });
                    break;
                case 'rejected':
                    this.set({ phase: 'rejected', pending, message: result.reason });
                    break;
            }
            return result;
        } catch (error) {
            this.set({ phase: 'error', message: errorText(error) });
            return null;
        }
    }

    /** Включить или выключить синхронизацию раз в 2 минуты. */
    setAutoSync(enabled: boolean): void {
        if (this.autoTimer !== null) {
            this.clock.clearInterval(this.autoTimer);
            this.autoTimer = null;
        }
        if (enabled) this.autoTimer = this.clock.setInterval(() => void this.sync(), AUTO_SYNC_MS);
    }

    dispose(): void {
        this.setAutoSync(false);
        if (this.idleTimer !== null) this.clock.clearTimeout(this.idleTimer);
        this.idleTimer = null;
    }
}

/** Тексты уведомлений о номерах черновиков (M1: перенумерация — с уведомлением). */
export function syncNotices(numbered: Numbered[], renumbered: Renumbered[]): string[] {
    const moved = new Set(renumbered.map((r) => r.draft));
    return [
        ...renumbered.map((r) => `Номер ${r.from} оказался занят — задача получила ${r.to}`),
        ...numbered
            .filter((n) => !moved.has(n.draft))
            .map((n) => `Новая задача получила номер ${n.id}`),
    ];
}

function errorText(error: unknown): string {
    return error instanceof Error ? error.message : String(error);
}
