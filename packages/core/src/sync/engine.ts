import { commitMessage, describeChange } from './message';

export type ChangeState = 'added' | 'modified' | 'deleted';

/** Изменённый файл рабочей копии. */
export interface ChangedFile {
    path: string;
    state: ChangeState;
}

export interface RepoStatus {
    /** Файлов, ещё не в коммите. */
    changed: number;
    /** Коммитов, которых нет в `origin/main`. */
    ahead: number;
    /** Коммитов `origin/main`, которых нет локально. */
    behind: number;
}

export type RebaseResult =
    | { kind: 'up-to-date' }
    | { kind: 'fast-forwarded' }
    | { kind: 'rebased'; commits: number }
    | { kind: 'conflict'; paths: string[] };

export type PushResult = { kind: 'pushed' } | { kind: 'rejected'; reason: string };

/** Нет сети: fetch или push не достучались до хостинга. */
export class OfflineError extends Error {
    constructor(message = 'Нет сети') {
        super(message);
        this.name = 'OfflineError';
    }
}

/**
 * Git для синхронизации. В приложении — команды Tauri (Rust), в тестах — git CLI или фейк.
 * Сетевые методы при отсутствии сети бросают {@link OfflineError}.
 */
export interface GitPort {
    changes(): Promise<ChangedFile[]>;
    /** Файл в последнем коммите; `null` — его там нет. */
    readHead(path: string): Promise<string | null>;
    /** Файл в рабочей копии; `null` — его нет. */
    readWork(path: string): Promise<string | null>;
    /** Коммит только этих путей (включая удаления). */
    commit(paths: string[], message: string): Promise<void>;
    status(): Promise<RepoStatus>;
    fetch(): Promise<void>;
    rebase(): Promise<RebaseResult>;
    push(): Promise<PushResult>;
}

/**
 * Шаги цикла между rebase и push, которые добавят следующие задачи:
 * нумерация черновиков (P-09) и локальный policy-check (P-20).
 */
export interface SyncHooks {
    afterRebase?: (git: GitPort) => Promise<void>;
    /** Вернуть причину, если push делать нельзя (изменение уйдёт на утверждение). */
    beforePush?: (git: GitPort) => Promise<string | null>;
}

export interface SyncOptions {
    clientVersion: string;
    hooks?: SyncHooks;
    /** Сколько раз пробовать push при non-fast-forward; по умолчанию 3 (M1). */
    maxPushAttempts?: number;
}

export type SyncResult =
    | { kind: 'synced'; commits: number; pushed: boolean }
    | { kind: 'offline'; commits: number }
    | { kind: 'conflict'; commits: number; paths: string[] }
    | { kind: 'rejected'; commits: number; reason: string };

/** Коммитит все изменения: один коммит на файл, сообщение — по операции. Возвращает число коммитов. */
export async function commitPending(git: GitPort, clientVersion: string): Promise<number> {
    const changes = (await git.changes()).sort((a, b) =>
        a.path < b.path ? -1 : a.path > b.path ? 1 : 0,
    );
    for (const change of changes) {
        const before = change.state === 'added' ? null : await git.readHead(change.path);
        const after = change.state === 'deleted' ? null : await git.readWork(change.path);
        const summary = describeChange({ path: change.path, before, after });
        await git.commit([change.path], commitMessage(summary, clientVersion));
    }
    return changes.length;
}

/**
 * Цикл синхронизации M1: commit → fetch → rebase на `origin/main` → (черновики, policy-check) → push.
 * Push, отклонённый как non-fast-forward, повторяется с fetch до `maxPushAttempts` раз.
 * Без сети изменения остаются в локальных коммитах.
 */
export async function runSync(git: GitPort, options: SyncOptions): Promise<SyncResult> {
    const commits = await commitPending(git, options.clientVersion);
    const attempts = options.maxPushAttempts ?? 3;
    let lastReason = 'non-fast-forward';
    for (let attempt = 1; attempt <= attempts; attempt += 1) {
        try {
            await git.fetch();
        } catch (error) {
            if (error instanceof OfflineError) return { kind: 'offline', commits };
            throw error;
        }
        const rebase = await git.rebase();
        if (rebase.kind === 'conflict') return { kind: 'conflict', commits, paths: rebase.paths };
        await options.hooks?.afterRebase?.(git);
        const blocked = (await options.hooks?.beforePush?.(git)) ?? null;
        if (blocked !== null) return { kind: 'rejected', commits, reason: blocked };
        if ((await git.status()).ahead === 0) return { kind: 'synced', commits, pushed: false };
        let push: PushResult;
        try {
            push = await git.push();
        } catch (error) {
            if (error instanceof OfflineError) return { kind: 'offline', commits };
            throw error;
        }
        if (push.kind === 'pushed') return { kind: 'synced', commits, pushed: true };
        if (push.reason !== 'non-fast-forward')
            return { kind: 'rejected', commits, reason: push.reason };
        lastReason = push.reason;
    }
    return { kind: 'rejected', commits, reason: lastReason };
}
