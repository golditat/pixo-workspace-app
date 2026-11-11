import type {
    ChangedFile,
    GitPort,
    PushResult,
    RebaseResult,
    RepoStatus,
    Resolutions,
    Revision,
} from '@pixo/core';
import { OfflineError } from '@pixo/core';

export type DemoScenario = 'ok' | 'offline' | 'conflict';

const TASK_PATH = 'tasks/TASK-0142.md';

function task(status: string, assignee: string, body: string): string {
    return `---\nid: TASK-0142\ntitle: Выплаты исполнителям через СБП\nstatus: ${status}\nassignee: ${assignee}\n---\n${body}\n`;
}

/** Версии задачи в сценарии конфликта: у «них» другой статус, исполнитель и описание. */
const BASE = task('todo', 'ivan-petrov', 'Отправлять выплату после подписания акта.');
const OURS = task(
    'in-progress',
    'ivan-petrov',
    'Отправлять выплату через СБП после подписания акта.',
);
const THEIRS = task(
    'in-review',
    'alexey-k',
    'Отправлять выплату по номеру телефона после подписания акта.',
);

/**
 * Git в памяти для веб-сборки без Tauri (dev и e2e): две неотправленные правки, как на макете.
 * Сценарий — параметр адреса `?sync=offline` или `?sync=conflict`.
 */
export class DemoGit implements GitPort {
    private work = new Map<string, string>([
        [TASK_PATH, OURS],
        ['docs/payouts/sbp-spec.md', 'Новая редакция\n'],
    ]);
    private committed = new Map<string, string>([
        [TASK_PATH, BASE],
        ['docs/payouts/sbp-spec.md', 'Старая редакция\n'],
    ]);
    private ahead = 0;
    private resolved = false;
    readonly log: string[] = [];

    constructor(private readonly scenario: DemoScenario = 'ok') {}

    changes(): Promise<ChangedFile[]> {
        const files = [...this.work]
            .filter(([path, text]) => this.committed.get(path) !== text)
            .map(([path]) => ({ path, state: 'modified' as const }));
        return Promise.resolve(files);
    }

    readHead(path: string): Promise<string | null> {
        return Promise.resolve(this.committed.get(path) ?? null);
    }

    readWork(path: string): Promise<string | null> {
        return Promise.resolve(this.work.get(path) ?? null);
    }

    head(): Promise<string | null> {
        return Promise.resolve(`demo-${this.log.length}`);
    }

    resetHard(): Promise<void> {
        return Promise.resolve();
    }

    list(dir: string): Promise<string[]> {
        const prefix = dir === '' ? '' : `${dir}/`;
        return Promise.resolve([...this.work.keys()].filter((p) => p.startsWith(prefix)).sort());
    }

    /** В демо нет общего репозитория — проверять перед push нечего. */
    outgoing(): Promise<string[]> {
        return Promise.resolve([]);
    }

    writeWork(path: string, text: string | null): Promise<void> {
        if (text === null) {
            this.work.delete(path);
            this.committed.delete(path);
        } else {
            this.work.set(path, text);
        }
        return Promise.resolve();
    }

    readAt(revision: Revision, path: string): Promise<string | null> {
        if (path !== TASK_PATH) return Promise.resolve(this.committed.get(path) ?? null);
        return Promise.resolve(
            { base: BASE, ours: this.committed.get(path) ?? OURS, theirs: THEIRS }[revision],
        );
    }

    commit(paths: string[], message: string): Promise<void> {
        for (const path of paths) this.committed.set(path, this.work.get(path) ?? '');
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

    async rebase(resolutions?: Resolutions): Promise<RebaseResult> {
        await delay();
        if (this.scenario !== 'conflict' || this.resolved) return { kind: 'up-to-date' };
        const text = resolutions?.[TASK_PATH];
        if (text === undefined) return { kind: 'conflict', paths: [TASK_PATH] };
        this.resolved = true;
        if (text !== null) {
            this.committed.set(TASK_PATH, text);
            this.work.set(TASK_PATH, text);
        }
        return { kind: 'rebased', commits: this.ahead };
    }

    async push(): Promise<PushResult> {
        await delay();
        this.ahead = 0;
        return { kind: 'pushed' };
    }

    /** Текущий текст файла — для проверок в тестах. */
    file(path: string): string | undefined {
        return this.work.get(path);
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
