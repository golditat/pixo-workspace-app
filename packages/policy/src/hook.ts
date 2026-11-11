import type { GitPort } from '@pixo/core';

import { checkChanges, pathsBy, type PolicyReport } from './check';

/** Предложение на утверждение: файлы, которые уйдут веткой и MR вместо прямого push. */
export interface ProposalRequest {
    files: [string, string | null][];
    report: PolicyReport;
}

export interface PolicyHookOptions {
    /** Мой логин — автор изменений. */
    login: string;
    /** Отправить файлы на утверждение (ветка + MR); вернуть адрес MR. */
    propose: (request: ProposalRequest) => Promise<string>;
    /** Сообщение о том, что часть изменений ушла на утверждение. */
    onProposal?: (url: string, paths: string[]) => void;
    /** Сообщение коммита, который возвращает отправленное на утверждение к main. */
    message?: string;
}

/**
 * Локальный policy-check перед push (M1, «Как это работает при синхронизации»): то же, что в CI,
 * по правилам из `origin/main`. Всё `auto` — прямой push. `review` — эти файлы уходят веткой и MR,
 * а в main возвращаются к версии `origin/main` отдельным коммитом. `deny` — push не делается.
 */
export function policyHook(options: PolicyHookOptions): (git: GitPort) => Promise<string | null> {
    return async (git) => {
        const paths = await git.outgoing();
        if (paths.length === 0) return null;
        const base = new Map<string, string>();
        const changes = new Map<string, string | null>();
        for (const path of new Set([...paths, 'access.yml', 'workspace.yml'])) {
            const text = await git.readAt('theirs', path);
            if (text !== null) base.set(path, text);
        }
        for (const path of paths) changes.set(path, await git.readAt('ours', path));
        const report = checkChanges({ base, changes, author: options.login });
        if (report.decision === 'auto') return null;
        const denied = report.actions.filter((a) => a.decision === 'deny');
        if (denied.length > 0) {
            return `Нельзя отправить: ${denied.map((a) => `${a.path} — ${a.reason}`).join('; ')}`;
        }
        const review = pathsBy(report, 'review');
        const url = await options.propose({
            files: review.map((path) => [path, changes.get(path) ?? null]),
            report,
        });
        // Отправленное на утверждение — в main как было в origin/main.
        for (const path of review) await git.writeWork(path, base.get(path) ?? null);
        await git.commit(
            review,
            options.message ?? `policy: send ${review.length} file(s) for approval`,
        );
        options.onProposal?.(url, review);
        return null;
    };
}
