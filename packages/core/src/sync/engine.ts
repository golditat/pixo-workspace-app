import { type FileChoices, mergeFile, type MergeOutcome } from '../merge/file';
import { draftUlid, planDraftNumbering, taskPrefixOf } from '../tasks/numbering';
import { commitMessage, describeChange, type MessageExtra } from './message';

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

/** Версия файла: общий предок, локальная ветка или `origin/main`. */
export type Revision = 'base' | 'ours' | 'theirs';

/** Готовое содержимое файлов для rebase: путь → текст, `null` — удалить. */
export type Resolutions = Record<string, string | null>;

/** Конфликт, который нужно решить человеку. */
export type FileConflict = Extract<MergeOutcome, { status: 'conflict' }>;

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
    /** Файл в общем предке, на локальной ветке или в `origin/main`; `null` — его там нет. */
    readAt(revision: Revision, path: string): Promise<string | null>;
    /** Коммит только этих путей (включая удаления). */
    commit(paths: string[], message: string): Promise<void>;
    status(): Promise<RepoStatus>;
    fetch(): Promise<void>;
    /** Rebase на `origin/main`; конфликт в файле из `resolutions` решается готовым текстом. */
    rebase(resolutions?: Resolutions): Promise<RebaseResult>;
    push(): Promise<PushResult>;
    /** Хэш вершины локальной ветки; `null` — коммитов ещё нет. */
    head(): Promise<string | null>;
    /** Вернуть локальную ветку и рабочую копию к коммиту (откат нумерации после отказа push). */
    resetHard(commit: string): Promise<void>;
    /** Файлы рабочей копии под каталогом (`''` — все), пути через `/`, без `.git`. */
    list(dir: string): Promise<string[]>;
    /** Записать файл в рабочую копию; `null` — удалить. */
    writeWork(path: string, text: string | null): Promise<void>;
    /** Пути, которые локальная ветка меняет относительно `origin/main` (что уйдёт push). */
    outgoing(): Promise<string[]>;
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
    /** Операции из нескольких файлов, которые надо закоммитить одним коммитом. */
    groups?: readonly CommitGroup[];
    /** Решения человека по конфликтам прошлой синхронизации: путь → выбор. */
    choices?: Record<string, FileChoices>;
    hooks?: SyncHooks;
    /** Сколько раз пробовать push при non-fast-forward; по умолчанию 3 (M1). */
    maxPushAttempts?: number;
}

export type SyncResult =
    | {
          kind: 'synced';
          commits: number;
          pushed: boolean;
          numbered?: Numbered[];
          renumbered?: Renumbered[];
      }
    | { kind: 'offline'; commits: number }
    | { kind: 'conflict'; commits: number; files: FileConflict[] }
    | { kind: 'rejected'; commits: number; reason: string };

/** Коммитит все изменения: один коммит на файл, сообщение — по операции. Возвращает число коммитов. */
/**
 * Логическая операция из нескольких файлов — один коммит (M1): переименование вместе с переписанными
 * ссылками, удаление папки. `summary` — первая строка сообщения.
 */
export interface CommitGroup {
    paths: string[];
    summary: string;
    /** Текст и трейлеры сообщения (запуск агента: объяснения и `Agent: <имя>`). */
    extra?: MessageExtra;
}

export async function commitPending(
    git: GitPort,
    clientVersion: string,
    groups: readonly CommitGroup[] = [],
): Promise<number> {
    let changes = (await git.changes()).sort((a, b) =>
        a.path < b.path ? -1 : a.path > b.path ? 1 : 0,
    );
    let commits = 0;
    for (const group of groups) {
        const wanted = new Set(group.paths);
        const inGroup = changes.filter((change) => wanted.has(change.path));
        if (inGroup.length === 0) continue;
        await git.commit(
            inGroup.map((change) => change.path),
            commitMessage(group.summary, clientVersion, group.extra),
        );
        commits += 1;
        changes = changes.filter((change) => !wanted.has(change.path));
    }
    for (const change of changes) {
        const before = change.state === 'added' ? null : await git.readHead(change.path);
        const after = change.state === 'deleted' ? null : await git.readWork(change.path);
        const summary = describeChange({ path: change.path, before, after });
        await git.commit([change.path], commitMessage(summary, clientVersion));
        commits += 1;
    }
    return commits;
}

/**
 * Цикл синхронизации M1: commit → fetch → rebase на `origin/main` → (черновики, policy-check) → push.
 * Push, отклонённый как non-fast-forward, повторяется с fetch до `maxPushAttempts` раз.
 * Без сети изменения остаются в локальных коммитах.
 */
export async function runSync(git: GitPort, options: SyncOptions): Promise<SyncResult> {
    const commits = await commitPending(git, options.clientVersion, options.groups);
    const attempts = options.maxPushAttempts ?? 3;
    let lastReason = 'non-fast-forward';
    // Номера, выданные на прошлой попытке: если на этой выйдут другие — человеку уведомление.
    const earlier = new Map<string, string>();
    const renumbered: Renumbered[] = [];
    for (let attempt = 1; attempt <= attempts; attempt += 1) {
        try {
            await git.fetch();
        } catch (error) {
            if (error instanceof OfflineError) return { kind: 'offline', commits };
            throw error;
        }
        const rebase = await rebaseWithMerge(git, options.choices ?? {});
        if (rebase.kind === 'conflict') return { kind: 'conflict', commits, files: rebase.files };
        await options.hooks?.afterRebase?.(git);

        // Черновики получают номера на свежем origin/main; если push не пройдёт — откат к отметке.
        const mark = await git.head();
        const numbered = await numberDrafts(git, options.clientVersion);
        for (const item of numbered) {
            const before = earlier.get(item.draft);
            if (before !== undefined && before !== item.id) {
                renumbered.push({ draft: item.draft, from: before, to: item.id });
            }
            earlier.set(item.draft, item.id);
        }
        const undo = async () => {
            if (numbered.length > 0 && mark !== null) await git.resetHard(mark);
        };

        const blocked = (await options.hooks?.beforePush?.(git)) ?? null;
        if (blocked !== null) {
            await undo();
            return { kind: 'rejected', commits, reason: blocked };
        }
        if ((await git.status()).ahead === 0) {
            return { kind: 'synced', commits, pushed: false, ...numbering([], renumbered) };
        }
        let push: PushResult;
        try {
            push = await git.push();
        } catch (error) {
            await undo();
            if (error instanceof OfflineError) return { kind: 'offline', commits };
            throw error;
        }
        if (push.kind === 'pushed') {
            const ids = numbered.map(({ draft, id }) => ({ draft, id }));
            return { kind: 'synced', commits, pushed: true, ...numbering(ids, renumbered) };
        }
        await undo();
        if (push.reason !== 'non-fast-forward')
            return { kind: 'rejected', commits, reason: push.reason };
        lastReason = push.reason;
    }
    return { kind: 'rejected', commits, reason: lastReason };
}

/** Поля результата о номерах — только если что-то было, чтобы результат оставался коротким. */
function numbering(numbered: Numbered[], renumbered: Renumbered[]) {
    return {
        ...(numbered.length > 0 ? { numbered } : {}),
        ...(renumbered.length > 0 ? { renumbered } : {}),
    };
}

/** Номер, выданный черновику при отправке. */
export interface Numbered {
    draft: string;
    id: string;
}

/** Номер оказался занят чужой задачей — черновик получил следующий свободный. */
export interface Renumbered {
    draft: string;
    from: string;
    to: string;
}

/**
 * Даёт номера всем черновикам рабочей копии: файл переименовывается в `tasks/<ID>.md`, `id`
 * проставляется, ссылки `[[draft:<ulid>]]` переписываются во всех файлах. Один коммит на черновик.
 */
export async function numberDrafts(
    git: GitPort,
    clientVersion: string,
): Promise<(Numbered & { path: string })[]> {
    const paths = await git.list('');
    if (!paths.some((path) => draftUlid(path) !== null)) return [];
    const prefix = taskPrefixOf(await git.readWork('workspace.yml'));
    const files = new Map<string, string>();
    for (const path of paths) {
        if (!path.endsWith('.md')) {
            files.set(path, '');
            continue;
        }
        files.set(path, (await git.readWork(path)) ?? '');
    }
    const plan = planDraftNumbering(files, prefix);
    for (const step of plan) {
        await git.writeWork(step.path, step.text);
        await git.writeWork(step.draft, null);
        for (const [path, text] of Object.entries(step.rewrites)) await git.writeWork(path, text);
        const changed = [step.path, step.draft, ...Object.keys(step.rewrites)];
        await git.commit(changed, commitMessage(`task(${step.id}): create`, clientVersion));
    }
    return plan.map(({ draft, id, path }) => ({ draft, id, path }));
}

/** Сколько раз подряд rebase может упереться в новые конфликтующие файлы. */
const MAX_MERGE_ROUNDS = 5;

/**
 * Rebase с попольным слиянием (M1): конфликтующие файлы сливаются по полям и абзацам;
 * если всё слилось само (или по решениям человека) — rebase повторяется с готовым текстом.
 */
export async function rebaseWithMerge(
    git: GitPort,
    choices: Readonly<Record<string, FileChoices>>,
): Promise<
    Exclude<RebaseResult, { kind: 'conflict' }> | { kind: 'conflict'; files: FileConflict[] }
> {
    const resolutions: Resolutions = {};
    let result = await git.rebase();
    for (let round = 0; result.kind === 'conflict' && round < MAX_MERGE_ROUNDS; round += 1) {
        const pending: FileConflict[] = [];
        for (const path of result.paths) {
            const [base, ours, theirs] = await Promise.all([
                git.readAt('base', path),
                git.readAt('ours', path),
                git.readAt('theirs', path),
            ]);
            const outcome = mergeFile(path, base, ours, theirs, choices[path]);
            if (outcome.status === 'clean') resolutions[path] = outcome.text;
            else pending.push(outcome);
        }
        if (pending.length > 0) return { kind: 'conflict', files: pending };
        result = await git.rebase(resolutions);
    }
    if (result.kind === 'conflict') {
        return {
            kind: 'conflict',
            files: result.paths.map((path) => ({
                path,
                status: 'conflict',
                fields: [],
                body: [],
                whole: null,
            })),
        };
    }
    return result;
}
