import type { ChangedFile, GitPort, PushResult, RebaseResult, RepoStatus } from '@pixo/core';
import { OfflineError } from '@pixo/core';

export type DemoScenario = 'ok' | 'offline' | 'conflict';

/**
 * Git в памяти для веб-сборки без Tauri (dev и e2e): две неотправленные правки, как на макете.
 * Сценарий — параметр адреса `?sync=offline` или `?sync=conflict`.
 */
export class DemoGit implements GitPort {
    private work = new Map<string, string>([
        ['tasks/TASK-0142.md', '---\nid: TASK-0142\nstatus: in-progress\n---\n'],
        ['docs/payouts/sbp-spec.md', 'Новая редакция\n'],
    ]);
    private head = new Map<string, string>([
        ['tasks/TASK-0142.md', '---\nid: TASK-0142\nstatus: todo\n---\n'],
        ['docs/payouts/sbp-spec.md', 'Старая редакция\n'],
    ]);
    private ahead = 0;
    readonly log: string[] = [];

    constructor(private readonly scenario: DemoScenario = 'ok') {}

    changes(): Promise<ChangedFile[]> {
        const files = [...this.work]
            .filter(([path, text]) => this.head.get(path) !== text)
            .map(([path]) => ({ path, state: 'modified' as const }));
        return Promise.resolve(files);
    }

    readHead(path: string): Promise<string | null> {
        return Promise.resolve(this.head.get(path) ?? null);
    }

    readWork(path: string): Promise<string | null> {
        return Promise.resolve(this.work.get(path) ?? null);
    }

    commit(paths: string[], message: string): Promise<void> {
        for (const path of paths) this.head.set(path, this.work.get(path) ?? '');
        this.ahead += 1;
        this.log.push(message.split('\n')[0] ?? message);
        return Promise.resolve();
    }

    async status(): Promise<RepoStatus> {
        return { changed: (await this.changes()).length, ahead: this.ahead, behind: 0 };
    }

    fetch(): Promise<void> {
        return this.scenario === 'offline' ? Promise.reject(new OfflineError()) : delay();
    }

    async rebase(): Promise<RebaseResult> {
        await delay();
        return this.scenario === 'conflict'
            ? { kind: 'conflict', paths: ['tasks/TASK-0142.md'] }
            : { kind: 'up-to-date' };
    }

    async push(): Promise<PushResult> {
        await delay();
        this.ahead = 0;
        return { kind: 'pushed' };
    }
}

/** Небольшая пауза, чтобы в интерфейсе было видно «Синхронизация…». */
function delay(): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, 300));
}

export function demoScenario(search: string): DemoScenario {
    const value = new URLSearchParams(search).get('sync');
    return value === 'offline' || value === 'conflict' ? value : 'ok';
}
