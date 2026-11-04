import { type Access, parseYaml } from '@pixo/core';

import { checkChanges, type PolicyReport } from './check';
import { type Git, rangeInput, showAt } from './git-range';
import { formatReport } from './report';
import { readAccess } from './rules';

/** Переменные GitLab CI, которые нужны проверке. */
export interface GitlabEnv {
    CI_API_V4_URL?: string;
    CI_PROJECT_ID?: string;
    CI_PROJECT_PATH?: string;
    CI_SERVER_HOST?: string;
    CI_COMMIT_SHA?: string;
    CI_COMMIT_BEFORE_SHA?: string;
    CI_MERGE_REQUEST_IID?: string;
    CI_MERGE_REQUEST_DIFF_BASE_SHA?: string;
    CI_DEFAULT_BRANCH?: string;
    GITLAB_USER_LOGIN?: string;
    /** Токен бота проекта (api, write_repository) — комментарии, метки, MR с откатом. */
    PIXO_BOT_TOKEN?: string;
    /** Куда пушить ветку отката; по умолчанию — origin с токеном бота (в тестах — свой адрес). */
    PIXO_PUSH_URL?: string;
}

type Fetch = (
    url: string,
    init: { method: string; headers: Record<string, string>; body?: string },
) => Promise<{
    ok: boolean;
    status: number;
    json: () => Promise<unknown>;
    text: () => Promise<string>;
}>;

export interface GitlabContext {
    git: Git;
    env: GitlabEnv;
    fetch: Fetch;
    log: (line: string) => void;
}

function need(env: GitlabEnv, ...names: (keyof GitlabEnv)[]): void {
    const missing = names.filter((name) => !env[name]);
    if (missing.length > 0) throw new Error(`Нет переменных: ${missing.join(', ')}`);
}

async function api(
    ctx: GitlabContext,
    method: string,
    path: string,
    body?: unknown,
): Promise<unknown> {
    const { env } = ctx;
    const response = await ctx.fetch(`${env.CI_API_V4_URL}/projects/${env.CI_PROJECT_ID}${path}`, {
        method,
        headers: { 'PRIVATE-TOKEN': env.PIXO_BOT_TOKEN ?? '', 'Content-Type': 'application/json' },
        body: body === undefined ? undefined : JSON.stringify(body),
    });
    if (!response.ok)
        throw new Error(
            `GitLab ${method} ${path}: ${response.status} ${(await response.text()).slice(0, 200)}`,
        );
    return response.json();
}

/**
 * MR-пайплайн (ТЗ, policy-check): таблица действий — комментарием к MR; `review` — метка
 * `needs-review`; `deny` — MR закрывается, проверка падает. Правила — из целевой ветки.
 */
export async function checkMergeRequest(
    ctx: GitlabContext,
): Promise<{ report: PolicyReport; exitCode: number }> {
    const { env } = ctx;
    need(
        env,
        'CI_API_V4_URL',
        'CI_PROJECT_ID',
        'CI_MERGE_REQUEST_IID',
        'CI_MERGE_REQUEST_DIFF_BASE_SHA',
        'CI_COMMIT_SHA',
        'PIXO_BOT_TOKEN',
    );
    const report = checkChanges(
        rangeInput(
            ctx.git,
            env.CI_MERGE_REQUEST_DIFF_BASE_SHA ?? '',
            env.CI_COMMIT_SHA ?? '',
            env.GITLAB_USER_LOGIN ?? null,
        ),
    );
    const text = formatReport(report);
    ctx.log(text);
    const mr = `/merge_requests/${env.CI_MERGE_REQUEST_IID}`;
    await api(ctx, 'POST', `${mr}/notes`, { body: text });
    if (report.decision === 'review') await api(ctx, 'PUT', mr, { add_labels: 'needs-review' });
    if (report.decision === 'deny') await api(ctx, 'PUT', mr, { state_event: 'close' });
    return { report, exitCode: report.decision === 'deny' ? 1 : 0 };
}

/** Админы из `access.yml` — их упоминаем в MR с откатом. */
export function admins(access: Access | null): string[] {
    if (!access) return [];
    return Object.entries(access.members)
        .filter(([, member]) => member.role === 'admin')
        .map(([login]) => login)
        .sort();
}

/**
 * Контроль после (ТЗ, «Модель доступа»): push в main проверяется теми же правилами. Нарушение —
 * ветка `policy/revert-<коммит>` с прежними версиями нарушающих файлов и MR с откатом, админы
 * упомянуты; проверка падает.
 */
export async function checkPushToMain(
    ctx: GitlabContext,
): Promise<{ report: PolicyReport; exitCode: number; mr: string | null }> {
    const { env, git } = ctx;
    need(
        env,
        'CI_API_V4_URL',
        'CI_PROJECT_ID',
        'CI_COMMIT_SHA',
        'CI_COMMIT_BEFORE_SHA',
        'PIXO_BOT_TOKEN',
    );
    const base = env.CI_COMMIT_BEFORE_SHA ?? '';
    const head = env.CI_COMMIT_SHA ?? '';
    // Первый push ветки: прежнего коммита нет — проверять не с чем.
    if (/^0+$/.test(base)) {
        ctx.log('policy-check: первый push — проверять не с чем.');
        return {
            report: { decision: 'auto', author: null, role: null, actions: [] },
            exitCode: 0,
            mr: null,
        };
    }
    const report = checkChanges(rangeInput(git, base, head, env.GITLAB_USER_LOGIN ?? null));
    ctx.log(formatReport(report));
    if (report.decision === 'auto') return { report, exitCode: 0, mr: null };

    const paths = [
        ...new Set(report.actions.filter((a) => a.decision !== 'auto').map((a) => a.path)),
    ].sort();
    const branch = `policy/revert-${head.slice(0, 8)}`;
    git('checkout', '-B', branch, head);
    for (const path of paths) {
        if (showAt(git, base, path) === null) git('rm', '-q', '--ignore-unmatch', '--', path);
        else git('checkout', base, '--', path);
    }
    git(
        '-c',
        'user.name=Pixo policy-check',
        '-c',
        'user.email=policy-check@pixo.invalid',
        'commit',
        '-q',
        '-m',
        `policy: revert ${paths.length} file(s) from ${head.slice(0, 8)}\n\nПравила access.yml не пускают эти изменения в main напрямую.`,
    );
    const pushUrl =
        env.PIXO_PUSH_URL ??
        `https://oauth2:${env.PIXO_BOT_TOKEN ?? ''}@${env.CI_SERVER_HOST ?? ''}/${env.CI_PROJECT_PATH ?? ''}.git`;
    git('push', '-q', pushUrl, `${branch}:refs/heads/${branch}`);
    const access = readAccess(showAt(git, base, 'access.yml')).access;
    const mention = admins(access)
        .map((login) => `@${login}`)
        .join(' ');
    const created = (await api(ctx, 'POST', '/merge_requests', {
        source_branch: branch,
        target_branch: env.CI_DEFAULT_BRANCH ?? 'main',
        title: `policy-check: откат изменений из ${head.slice(0, 8)}`,
        description: `${mention ? `${mention} — ` : ''}push в main обошёл правила доступа.\n\n${formatReport(report)}`,
        remove_source_branch: true,
    })) as { web_url?: string };
    const url = created.web_url ?? null;
    ctx.log(`MR с откатом: ${url ?? '—'}`);
    return { report, exitCode: 1, mr: url };
}

/** Логины из `access.yml` (для подсказок в CLI). */
export function membersOf(text: string | null): string[] {
    const parsed = text ? parseYaml(text) : null;
    const members = parsed?.success ? parsed.file.data.members : null;
    return members && typeof members === 'object' ? Object.keys(members) : [];
}
