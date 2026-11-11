import {
    activeSprints,
    messengerLines,
    messengerText,
    parseYaml,
    workspaceSchema,
    workspaceStatuses,
} from '@pixo/core';

import { type Git, showAt } from './git-range';

/**
 * Уведомления в чат команды (M8, P-37) — задание GitLab CI на push в main. Бот Telegram:
 * токен — переменная CI `TELEGRAM_BOT_TOKEN`, чат — `integrations.messenger.chat` в workspace.yml.
 */
export interface MessengerEnv {
    CI_COMMIT_SHA?: string;
    CI_COMMIT_BEFORE_SHA?: string;
    CI_PROJECT_URL?: string;
    GITLAB_USER_LOGIN?: string;
    TELEGRAM_BOT_TOKEN?: string;
    /** Адрес Bot API; по умолчанию api.telegram.org (в тестах — свой). */
    TELEGRAM_API_URL?: string;
}

type Post = (
    url: string,
    init: { method: string; headers: Record<string, string>; body: string },
) => Promise<{ ok: boolean; status: number; text: () => Promise<string> }>;

export async function notifyPush(ctx: {
    git: Git;
    env: MessengerEnv;
    log: (line: string) => void;
    fetch: Post;
}): Promise<number> {
    const { git, env, log } = ctx;
    const base = env.CI_COMMIT_BEFORE_SHA ?? '';
    const head = env.CI_COMMIT_SHA ?? 'HEAD';
    if (!base || /^0+$/.test(base)) {
        log('messenger: первый push — сообщать не о чем.');
        return 0;
    }
    const yml = showAt(git, head, 'workspace.yml');
    const parsed = yml ? parseYaml(yml) : null;
    const workspace = parsed?.success
        ? workspaceSchema.safeParse(parsed.file.data).data
        : undefined;
    const messenger = workspace?.integrations?.messenger;
    if (!messenger) {
        log('messenger: в workspace.yml нет integrations.messenger — пропускаю.');
        return 0;
    }
    if (!env.TELEGRAM_BOT_TOKEN) {
        log('messenger: нет переменной TELEGRAM_BOT_TOKEN — пропускаю.');
        return 0;
    }
    const paths = git('diff', '--name-only', '--no-renames', '-z', base, head)
        .split('\0')
        .filter((p) => p.startsWith('tasks/') || p.startsWith('comments/'));
    const changes = new Map(
        paths.map((path) => [
            path,
            { before: showAt(git, base, path), after: showAt(git, head, path) },
        ]),
    );
    const sprintFiles = new Map<string, string>();
    for (const path of git('ls-tree', '-r', '--name-only', '-z', head, 'sprints/')
        .split('\0')
        .filter((p) => p.endsWith('.md'))) {
        const text = showAt(git, head, path);
        if (text !== null) sprintFiles.set(path, text);
    }
    const lines = messengerLines({
        changes,
        statuses: workspaceStatuses(yml),
        activeSprints: activeSprints(sprintFiles),
        author: env.GITLAB_USER_LOGIN ?? null,
    });
    if (lines.length === 0) {
        log('messenger: событий для чата нет.');
        return 0;
    }
    const url = env.CI_PROJECT_URL ? `${env.CI_PROJECT_URL}/-/commit/${head}` : null;
    const api = env.TELEGRAM_API_URL ?? 'https://api.telegram.org';
    const response = await ctx.fetch(`${api}/bot${env.TELEGRAM_BOT_TOKEN}/sendMessage`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
            chat_id: messenger.chat,
            text: messengerText(workspace?.name ?? 'Pixo Workspace', lines, url),
            disable_web_page_preview: true,
        }),
    });
    if (!response.ok) {
        // Токен в адресе — в лог не попадает: пишем только код и ответ.
        log(
            `messenger: Telegram ответил ${response.status}: ${(await response.text()).slice(0, 300)}`,
        );
        return 1;
    }
    log(`messenger: отправлено ${lines.length} событий в чат.`);
    return 0;
}
