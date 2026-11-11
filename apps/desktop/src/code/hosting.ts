import { type CodeEvent, taskIdsIn } from '@pixo/core';
import { isTauri } from '@tauri-apps/api/core';

import { call } from '../sync/tauri-git';
import { loadWorkspaceConfig } from '../sync/workspace-config';

/** Чтение кодовых репозиториев (M8): ветки, коммиты и MR с номерами задач. */
export interface CodeHosting {
    events(repos: readonly string[], prefix: string, now?: number): Promise<CodeEvent[]>;
}

/** Коммиты — за последние 30 дней; ветки и MR — последние 100 по обновлению. */
const COMMIT_DAYS = 30;

interface GitlabBranch {
    name: string;
    web_url?: string;
    commit?: { author_name?: string; committed_date?: string };
}

interface GitlabMr {
    iid: number;
    title: string;
    description?: string | null;
    source_branch: string;
    state: string;
    web_url: string;
    updated_at: string;
    author?: { username?: string };
}

interface GitlabCommit {
    short_id: string;
    title: string;
    message?: string;
    author_name: string;
    committed_date: string;
    web_url?: string;
}

function time(value: string | undefined): number {
    const t = Date.parse(value ?? '');
    return Number.isNaN(t) ? 0 : t;
}

/** События из ответов GitLab: без номера задачи — пропускаются. */
export function gitlabEvents(
    repo: string,
    prefix: string,
    data: { branches: GitlabBranch[]; mrs: GitlabMr[]; commits: GitlabCommit[] },
): CodeEvent[] {
    const events: CodeEvent[] = [];
    for (const b of data.branches) {
        const tasks = taskIdsIn(b.name, prefix);
        if (tasks.length > 0)
            events.push({
                kind: 'branch',
                repo,
                ref: b.name,
                title: b.name,
                url: b.web_url ?? null,
                state: null,
                author: b.commit?.author_name ?? '',
                time: time(b.commit?.committed_date),
                tasks,
            });
    }
    for (const mr of data.mrs) {
        const tasks = taskIdsIn(
            [mr.title, mr.source_branch, mr.description ?? ''].join('\n'),
            prefix,
        );
        if (tasks.length > 0)
            events.push({
                kind: 'mr',
                repo,
                ref: `!${mr.iid}`,
                title: mr.title,
                url: mr.web_url,
                state: mr.state === 'merged' ? 'merged' : mr.state === 'opened' ? 'open' : 'closed',
                author: mr.author?.username ?? '',
                time: time(mr.updated_at),
                tasks,
            });
    }
    for (const c of data.commits) {
        const tasks = taskIdsIn(c.message ?? c.title, prefix);
        if (tasks.length > 0)
            events.push({
                kind: 'commit',
                repo,
                ref: c.short_id,
                title: c.title,
                url: c.web_url ?? null,
                state: null,
                author: c.author_name,
                time: time(c.committed_date),
                tasks,
            });
    }
    return events;
}

/** GitLab через Rust (`hosting_api`, только GET): токен участника остаётся в Rust. */
export class GitlabCode implements CodeHosting {
    constructor(
        private readonly path: string,
        private readonly host: { kind: 'gitlab' | 'github'; baseUrl?: string },
    ) {}

    private get<T>(endpoint: string): Promise<T> {
        return call<T>('hosting_api', {
            path: this.path,
            host: this.host,
            method: 'GET',
            endpoint,
            body: null,
        });
    }

    async events(repos: readonly string[], prefix: string, now = Date.now()): Promise<CodeEvent[]> {
        const since = new Date(now - COMMIT_DAYS * 86_400_000).toISOString();
        const lists = await Promise.all(
            repos.map(async (repo) => {
                const p = `/projects/${encodeURIComponent(repo)}`;
                // Нет доступа к одному репозиторию — остальные всё равно показываются.
                const safe = <T>(promise: Promise<T[]>) => promise.catch(() => [] as T[]);
                const [branches, mrs, commits] = await Promise.all([
                    safe(this.get<GitlabBranch[]>(`${p}/repository/branches?per_page=100`)),
                    safe(
                        this.get<GitlabMr[]>(
                            `${p}/merge_requests?state=all&order_by=updated_at&per_page=100`,
                        ),
                    ),
                    safe(
                        this.get<GitlabCommit[]>(
                            `${p}/repository/commits?per_page=100&since=${encodeURIComponent(since)}`,
                        ),
                    ),
                ]);
                return gitlabEvents(repo, prefix, { branches, mrs, commits });
            }),
        );
        return lists.flat();
    }
}

/**
 * Демо (веб-сборка, e2e): ветка и MR у TASK-0142 (исполнитель — ivan-petrov). `?code=mine` —
 * ещё смёржен MR у TASK-0144, которая на мне: проверка правила статусов; `?code=off` — пусто.
 */
export class DemoCode implements CodeHosting {
    events(_repos: readonly string[], prefix: string, now = Date.now()): Promise<CodeEvent[]> {
        const mode = new URLSearchParams(globalThis.location?.search ?? '').get('code');
        if (mode === 'off') return Promise.resolve([]);
        const hour = 3_600_000;
        const base = 'https://gitlab.example/pixo';
        const events: CodeEvent[] = [
            {
                kind: 'branch',
                repo: 'pixo/pixo-backend',
                ref: 'feature/TASK-0142-sbp-payouts',
                title: 'feature/TASK-0142-sbp-payouts',
                url: `${base}/pixo-backend/-/tree/feature/TASK-0142-sbp-payouts`,
                state: null,
                author: 'Иван Петров',
                time: now - 26 * hour,
                tasks: [`${prefix}-0142`],
            },
            {
                kind: 'mr',
                repo: 'pixo/pixo-backend',
                ref: '!318',
                title: 'TASK-0142: выплаты через СБП',
                url: `${base}/pixo-backend/-/merge_requests/318`,
                state: 'open',
                author: 'ivan-petrov',
                time: now - 2 * hour,
                tasks: [`${prefix}-0142`],
            },
        ];
        if (mode === 'mine')
            events.push({
                kind: 'mr',
                repo: 'pixo/pixo-frontend',
                ref: '!77',
                title: 'TASK-0144: шаблон ADR',
                url: `${base}/pixo-frontend/-/merge_requests/77`,
                state: 'merged',
                author: 'margarita-p',
                time: now - hour,
                tasks: [`${prefix}-0144`],
            });
        return Promise.resolve(events);
    }
}

export function createCodeHosting(): CodeHosting | null {
    if (!isTauri()) return new DemoCode();
    const config = loadWorkspaceConfig();
    return config && config.host.kind === 'gitlab'
        ? new GitlabCode(config.path, config.host)
        : null;
}
