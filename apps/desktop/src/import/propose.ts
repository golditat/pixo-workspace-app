import { isTauri } from '@tauri-apps/api/core';

import { call } from '../sync/tauri-git';
import { loadWorkspaceConfig } from '../sync/workspace-config';

/** Изменение на утверждение: ветка от `origin/main` с файлами и MR в `main`. */
export interface Proposal {
    branch: string;
    files: [string, string | null][];
    message: string;
    title: string;
    description: string;
}

export interface MergeRequest {
    url: string;
    number: number;
}

/**
 * Открыть MR: в приложении — ветка, push и MR через API хостинга (Rust `repo_propose`);
 * в веб-сборке — запись в `window.__pixoProposals` и выдуманная ссылка (для e2e).
 */
export async function propose(proposal: Proposal): Promise<MergeRequest> {
    if (!isTauri()) {
        const list = (window.__pixoProposals ??= []);
        list.push(proposal);
        return {
            url: `https://gitlab.example/pixo/workspace/-/merge_requests/${list.length}`,
            number: list.length,
        };
    }
    const config = loadWorkspaceConfig();
    if (!config) throw new Error('Пространство не подключено');
    return call<MergeRequest>('repo_propose', {
        path: config.path,
        host: config.host,
        branch: proposal.branch,
        files: proposal.files,
        message: proposal.message,
        authorName: config.author.name,
        authorEmail: config.author.email,
        title: proposal.title,
        description: proposal.description,
    });
}

/** Имя ветки: `import/<логин>/<ГГГГММДД-ЧЧММСС>`. */
export function proposalBranch(kind: string, login: string, now: number = Date.now()): string {
    const stamp = new Date(now).toISOString().replace(/[-:]/g, '').replace('T', '-').slice(0, 15);
    const safe = login.replace(/[^A-Za-z0-9._-]/g, '-') || 'guest';
    return `${kind}/${safe}/${stamp}`;
}
