#!/usr/bin/env node
import { realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { checkChanges } from './check';
import { gitIn, rangeInput } from './git-range';
import { checkMergeRequest, checkPushToMain, type GitlabEnv } from './gitlab';
import { notifyPush } from './messenger';
import { formatReport } from './report';

const USAGE = `pixo-policy — policy-check репозитория данных Pixo Workspace

  pixo-policy check --base <ревизия> [--head HEAD] [--author <логин>] [--json]
      Проверить изменения между ревизиями. Код выхода 1 — есть запрещённое.
  pixo-policy gitlab-mr
      В MR-пайплайне GitLab: комментарий с таблицей, метка needs-review, закрытие при запрете.
  pixo-policy gitlab-push
      На push в main: при нарушении — MR с откатом и упоминанием админов.
  pixo-policy messenger-push
      На push в main: события (назначение, упоминание, статус в активном спринте) — в чат
      команды Telegram (integrations.messenger, переменная TELEGRAM_BOT_TOKEN).

Переменные GitLab: CI_*, GITLAB_USER_LOGIN и PIXO_BOT_TOKEN (токен бота: api, write_repository).`;

function option(args: readonly string[], name: string): string | undefined {
    const index = args.indexOf(name);
    return index >= 0 ? args[index + 1] : undefined;
}

/** Точка входа CLI; возвращает код выхода (вынесено для тестов). */
export async function main(
    args: readonly string[],
    env: GitlabEnv & Record<string, string | undefined>,
    io: { log: (line: string) => void; fetch?: typeof fetch; cwd?: string },
): Promise<number> {
    const [command] = args;
    const git = gitIn(io.cwd ?? process.cwd());
    try {
        if (command === 'check') {
            const base = option(args, '--base');
            if (!base) {
                io.log(USAGE);
                return 2;
            }
            const report = checkChanges(
                rangeInput(
                    git,
                    base,
                    option(args, '--head') ?? 'HEAD',
                    option(args, '--author') ?? env.GITLAB_USER_LOGIN ?? null,
                ),
            );
            io.log(
                args.includes('--json') ? JSON.stringify(report, null, 2) : formatReport(report),
            );
            return report.decision === 'deny' ? 1 : 0;
        }
        const ctx = { git, env, log: io.log, fetch: io.fetch ?? fetch };
        if (command === 'gitlab-mr') return (await checkMergeRequest(ctx)).exitCode;
        if (command === 'gitlab-push') return (await checkPushToMain(ctx)).exitCode;
        if (command === 'messenger-push') return await notifyPush(ctx);
        io.log(USAGE);
        return command === undefined || command === '--help' ? 0 : 2;
    } catch (error) {
        io.log(`policy-check: ${error instanceof Error ? error.message : String(error)}`);
        return 2;
    }
}

// Запуск как программа (а не импорт в тестах): этот файл — тот, что передан node.
function isEntry(): boolean {
    const target = process.argv[1];
    if (!target) return false;
    try {
        return realpathSync(target) === realpathSync(fileURLToPath(import.meta.url));
    } catch {
        return false;
    }
}

if (isEntry()) {
    void main(process.argv.slice(2), process.env, { log: (line) => console.log(line) }).then(
        (code) => {
            process.exitCode = code;
        },
    );
}
