import {
    accessTitle,
    type HostingMember,
    parseAccessTitle,
    type PendingRole,
    type Role,
    setMemberRole,
} from '@pixo/core';
import { isTauri } from '@tauri-apps/api/core';

import { proposalBranch, propose } from '../import/propose';
import { call } from '../sync/tauri-git';
import { loadWorkspaceConfig } from '../sync/workspace-config';

/** Состояние защиты на хостинге — карточки вверху экрана 7. */
export interface HostingChecks {
    mainProtected: boolean;
    codeOwnerApproval: boolean;
    pipelineRequired: boolean;
}

export interface HostingOverview {
    members: HostingMember[];
    pending: PendingRole[];
    activity: Map<string, number>;
    checks: HostingChecks;
    /** Участники репозиториев разделов: репозиторий → логины (нет доступа — пусто). */
    sections: Map<string, Set<string>>;
    /** Страница участников проекта на хостинге. */
    membersUrl: string | null;
}

/** Хостинг для экрана «Участники и доступ» (GitLab). */
export interface AccessHosting {
    overview(sectionRepos: readonly string[]): Promise<HostingOverview>;
    /** Утвердить MR смены роли и включить мёрдж после зелёного пайплайна. */
    approve(number: number): Promise<void>;
    /** Добавить человека в проект на хостинге (Developer); `false` — нет такого пользователя. */
    invite(login: string): Promise<boolean>;
    /** MR со сменой роли в `access.yml`; адрес MR. */
    proposeRole(
        accessYml: string,
        login: string,
        role: Role | null,
        by: string,
    ): Promise<{ url: string; number: number }>;
}

const LEVELS: Record<number, string> = {
    50: 'owner',
    40: 'maintainer',
    30: 'developer',
    20: 'reporter',
    10: 'guest',
};

/** MR смены роли в `access.yml` — общий для GitLab и демо. */
async function sendRole(accessYml: string, login: string, role: Role | null, by: string) {
    const title = accessTitle(login, role);
    return propose({
        branch: proposalBranch('access', by),
        files: [['access.yml', setMemberRole(accessYml, login, role)]],
        message: title,
        title,
        description: `Смена роли в access.yml: ${login} → ${role ?? 'без роли'}. Предложил ${by}. Утверждает админ.`,
    });
}

/** GitLab через Rust (`hosting_api`): токен остаётся в Rust. */
export class GitlabAccess implements AccessHosting {
    constructor(
        private readonly path: string,
        private readonly host: { kind: 'gitlab' | 'github'; baseUrl?: string },
    ) {}

    private api<T>(method: string, endpoint: string, body?: unknown): Promise<T> {
        return call<T>('hosting_api', {
            path: this.path,
            host: this.host,
            method,
            endpoint,
            body: body ?? null,
        });
    }

    async overview(sectionRepos: readonly string[]): Promise<HostingOverview> {
        const project = await call<string>('repo_project', { path: this.path });
        const p = `/projects/${encodeURIComponent(project)}`;
        const [members, mrs, events, branches, settings] = await Promise.all([
            this.api<{ username: string; name: string; access_level: number }[]>(
                'GET',
                `${p}/members/all?per_page=100`,
            ),
            this.api<
                {
                    iid: number;
                    title: string;
                    web_url: string;
                    source_branch: string;
                    author: { username: string };
                }[]
            >('GET', `${p}/merge_requests?state=opened&per_page=100`),
            this.api<{ author_username: string; created_at: string }[]>(
                'GET',
                `${p}/events?per_page=100`,
            ),
            this.api<{ name: string; code_owner_approval_required?: boolean }[]>(
                'GET',
                `${p}/protected_branches`,
            ),
            this.api<{ only_allow_merge_if_pipeline_succeeds?: boolean; web_url?: string }>(
                'GET',
                p,
            ),
        ]);
        const activity = new Map<string, number>();
        for (const event of events) {
            const time = Date.parse(event.created_at);
            if (time > (activity.get(event.author_username) ?? 0))
                activity.set(event.author_username, time);
        }
        const sections = new Map<string, Set<string>>();
        for (const repo of sectionRepos) {
            try {
                const list = await this.api<{ username: string }[]>(
                    'GET',
                    `/projects/${encodeURIComponent(repo)}/members/all?per_page=100`,
                );
                sections.set(repo, new Set(list.map((m) => m.username)));
            } catch {
                sections.set(repo, new Set());
            }
        }
        const main = branches.find((b) => b.name === 'main');
        return {
            members: members.map((m) => ({
                login: m.username,
                name: m.name,
                access: LEVELS[m.access_level] ?? String(m.access_level),
            })),
            pending: mrs.flatMap((mr) => {
                const parsed = mr.source_branch.startsWith('access/')
                    ? parseAccessTitle(mr.title)
                    : null;
                return parsed
                    ? [{ ...parsed, number: mr.iid, url: mr.web_url, author: mr.author.username }]
                    : [];
            }),
            activity,
            checks: {
                mainProtected: main !== undefined,
                codeOwnerApproval: main?.code_owner_approval_required === true,
                pipelineRequired: settings.only_allow_merge_if_pipeline_succeeds === true,
            },
            sections,
            membersUrl: settings.web_url ? `${settings.web_url}/-/project_members` : null,
        };
    }

    async approve(number: number): Promise<void> {
        const project = await call<string>('repo_project', { path: this.path });
        const mr = `/projects/${encodeURIComponent(project)}/merge_requests/${number}`;
        // На GitLab Free утверждение необязательно — его отказ не мешает мёрджу.
        await this.api('POST', `${mr}/approve`).catch(() => null);
        await this.api('PUT', `${mr}/merge`, { merge_when_pipeline_succeeds: true });
    }

    async invite(login: string): Promise<boolean> {
        const project = await call<string>('repo_project', { path: this.path });
        const users = await this.api<{ id: number }[]>(
            'GET',
            `/users?username=${encodeURIComponent(login)}`,
        );
        const user = users[0];
        if (!user) return false;
        await this.api('POST', `/projects/${encodeURIComponent(project)}/members`, {
            user_id: user.id,
            access_level: 30,
        }).catch((error: unknown) => {
            // Уже в проекте — тоже хорошо.
            if (!String(error).includes('409')) throw error;
        });
        return true;
    }

    proposeRole(accessYml: string, login: string, role: Role | null, by: string) {
        return sendRole(accessYml, login, role, by);
    }
}

/**
 * Демо (веб-сборка и e2e): участники и MR как на макете экрана 7. «Утвердить» применяет MR к
 * `access.yml` в демо-хранилище — как мёрдж и pull.
 */
export class DemoAccess implements AccessHosting {
    private pending: PendingRole[];
    private members: HostingMember[] = [
        { login: 'margarita-p', name: 'Маргарита П.', access: 'owner' },
        { login: 'ivan-petrov', name: 'Иван Петров', access: 'maintainer' },
        { login: 'maria-smirnova', name: 'Мария Смирнова', access: 'developer' },
        { login: 'alexey-k', name: 'Алексей К.', access: 'developer' },
        { login: 'olga-design', name: 'Ольга', access: 'developer' },
        { login: 'dmitry-ops', name: 'Дмитрий', access: 'developer' },
    ];

    constructor(
        private readonly now: () => number = () => Date.now(),
        private readonly applyAccess: (
            change: (accessYml: string) => string,
        ) => Promise<void> = () => Promise.resolve(),
    ) {
        this.pending = [
            {
                login: 'olga-design',
                role: 'observer',
                number: 330,
                url: 'https://gitlab.example/pixo/workspace/-/merge_requests/330',
                author: 'ivan-petrov',
            },
        ];
    }

    overview(sectionRepos: readonly string[]): Promise<HostingOverview> {
        const now = this.now();
        return Promise.resolve({
            members: [...this.members],
            pending: [...this.pending],
            activity: new Map([
                ['margarita-p', now],
                // С запасом в полминуты: «10 минут назад» не округляется до 9.
                ['ivan-petrov', now - 10 * 60_000 - 30_000],
                ['maria-smirnova', now - 24 * 3600_000],
                ['alexey-k', now - 2 * 24 * 3600_000],
            ]),
            checks: { mainProtected: true, codeOwnerApproval: true, pipelineRequired: true },
            sections: new Map(
                sectionRepos.map((repo) => [repo, new Set(['margarita-p', 'ivan-petrov'])]),
            ),
            membersUrl: 'https://gitlab.example/pixo/workspace/-/project_members',
        });
    }

    async approve(number: number): Promise<void> {
        const mr = this.pending.find((p) => p.number === number);
        if (!mr) return;
        this.pending = this.pending.filter((p) => p.number !== number);
        await this.applyAccess((text) => setMemberRole(text, mr.login, mr.role));
    }

    invite(login: string): Promise<boolean> {
        if (!this.members.some((m) => m.login === login))
            this.members.push({ login, name: login, access: 'developer' });
        return Promise.resolve(true);
    }

    async proposeRole(accessYml: string, login: string, role: Role | null, by: string) {
        const mr = await sendRole(accessYml, login, role, by);
        this.pending = [
            ...this.pending.filter((p) => p.login !== login),
            { login, role, number: mr.number, url: mr.url, author: by },
        ];
        return mr;
    }
}

export function createAccessHosting(
    applyAccess: (change: (accessYml: string) => string) => Promise<void>,
): AccessHosting | null {
    if (!isTauri()) return new DemoAccess(undefined, applyAccess);
    const config = loadWorkspaceConfig();
    return config && config.host.kind === 'gitlab'
        ? new GitlabAccess(config.path, config.host)
        : null;
}
