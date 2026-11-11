import type {
    ChangedFile,
    GitPort,
    PushResult,
    RebaseResult,
    RepoStatus,
    Resolutions,
    Revision,
} from '../../src';
import { OfflineError } from '../../src';

/** Фейковый git: рабочая копия и HEAD в памяти, сетевые ответы — по сценарию. */
export class FakeGit implements GitPort {
    committed = new Map<string, string>();
    work = new Map<string, string>();
    commits: { paths: string[]; message: string }[] = [];
    ahead = 0;
    behind = 0;
    offline = false;
    rebaseResults: RebaseResult[] = [];
    pushResults: PushResult[] = [];
    calls: string[] = [];
    /** Версии файлов для слияния при конфликте rebase. */
    revisions: Record<Revision, Map<string, string>> = {
        base: new Map(),
        ours: new Map(),
        theirs: new Map(),
    };
    /** С какими решениями вызывался rebase. */
    resolutions: (Resolutions | undefined)[] = [];

    constructor(files: Record<string, string> = {}) {
        for (const [path, text] of Object.entries(files)) {
            this.committed.set(path, text);
            this.work.set(path, text);
        }
    }

    changes(): Promise<ChangedFile[]> {
        const result: ChangedFile[] = [];
        for (const [path, text] of this.work) {
            if (!this.committed.has(path)) result.push({ path, state: 'added' });
            else if (this.committed.get(path) !== text) result.push({ path, state: 'modified' });
        }
        for (const path of this.committed.keys()) {
            if (!this.work.has(path)) result.push({ path, state: 'deleted' });
        }
        return Promise.resolve(result);
    }

    readHead(path: string): Promise<string | null> {
        return Promise.resolve(this.committed.get(path) ?? null);
    }

    readWork(path: string): Promise<string | null> {
        return Promise.resolve(this.work.get(path) ?? null);
    }

    commit(paths: string[], message: string): Promise<void> {
        for (const path of paths) {
            const text = this.work.get(path);
            if (text === undefined) this.committed.delete(path);
            else this.committed.set(path, text);
        }
        this.commits.push({ paths, message });
        this.ahead += 1;
        this.calls.push('commit');
        return Promise.resolve();
    }

    async status(): Promise<RepoStatus> {
        return { changed: (await this.changes()).length, ahead: this.ahead, behind: this.behind };
    }

    fetch(): Promise<void> {
        this.calls.push('fetch');
        return this.offline ? Promise.reject(new OfflineError()) : Promise.resolve();
    }

    /** Снимки для отката: хэш → состояние HEAD и рабочей копии. */
    private snapshots = new Map<
        string,
        { committed: Map<string, string>; work: Map<string, string>; ahead: number }
    >();

    head(): Promise<string | null> {
        const id = `c${this.commits.length}`;
        this.snapshots.set(id, {
            committed: new Map(this.committed),
            work: new Map(this.work),
            ahead: this.ahead,
        });
        return Promise.resolve(id);
    }

    resetHard(commit: string): Promise<void> {
        const snap = this.snapshots.get(commit);
        if (!snap) return Promise.reject(new Error(`нет коммита ${commit}`));
        this.committed = new Map(snap.committed);
        this.work = new Map(snap.work);
        this.ahead = snap.ahead;
        this.calls.push('reset');
        return Promise.resolve();
    }

    list(dir: string): Promise<string[]> {
        const prefix = dir === '' ? '' : `${dir}/`;
        return Promise.resolve([...this.work.keys()].filter((p) => p.startsWith(prefix)).sort());
    }

    /** Что уйдёт push — задаётся тестом. */
    outgoingPaths: string[] = [];

    outgoing(): Promise<string[]> {
        return Promise.resolve([...this.outgoingPaths]);
    }

    writeWork(path: string, text: string | null): Promise<void> {
        if (text === null) this.work.delete(path);
        else this.work.set(path, text);
        return Promise.resolve();
    }

    readAt(revision: Revision, path: string): Promise<string | null> {
        return Promise.resolve(this.revisions[revision].get(path) ?? null);
    }

    rebase(resolutions?: Resolutions): Promise<RebaseResult> {
        this.calls.push('rebase');
        this.resolutions.push(resolutions);
        return Promise.resolve(this.rebaseResults.shift() ?? { kind: 'up-to-date' });
    }

    push(): Promise<PushResult> {
        this.calls.push('push');
        if (this.offline) return Promise.reject(new OfflineError());
        const result = this.pushResults.shift() ?? { kind: 'pushed' };
        if (result.kind === 'pushed') this.ahead = 0;
        return Promise.resolve(result);
    }
}

export const TASK = `---
id: TASK-0142
title: Выплаты исполнителям через СБП
type: feature
status: todo
assignee: ivan-petrov
tags: [выплаты]
created: 2026-10-20T09:14:00Z
updated: 2026-10-29T10:12:00Z
created_by: maria-smirnova
---
Описание.
`;
