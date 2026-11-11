#!/usr/bin/env node
import { realpathSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { createWorkspace, writeRepository } from './create';
import { setupGitlab } from './gitlab';
import { validateOptions, type WorkspaceOptions } from './render';

const USAGE = `pixo-workspace — новое пространство Pixo Workspace из шаблона

  pixo-workspace create --dir <папка> --name <название> --admin <логин>[,<логин>…]
      [--prefix TASK] [--sprint-days 14]
      Репозиторий данных в папке: файлы шаблона и первый коммит в main.

  pixo-workspace gitlab --project <группа/проект> --name <название> --admin <логин>[,…]
      [--url https://gitlab.com] [--create] [--bot-token <токен>] [--prefix TASK] [--sprint-days 14]
      Проект в GitLab: первый коммит, защита main, настройки MR, метки, PIXO_BOT_TOKEN, админы.
      Токен человека с правами Maintainer — в переменной GITLAB_TOKEN (api, write_repository).`;

function option(args: readonly string[], name: string): string | undefined {
    const index = args.indexOf(name);
    return index >= 0 ? args[index + 1] : undefined;
}

function workspaceOptions(args: readonly string[], today: string): WorkspaceOptions {
    const sprintDays = option(args, '--sprint-days');
    return {
        name: option(args, '--name') ?? '',
        admins: (option(args, '--admin') ?? '')
            .split(',')
            .map((s) => s.trim())
            .filter(Boolean),
        today,
        ...(option(args, '--prefix') ? { prefix: option(args, '--prefix') } : {}),
        ...(sprintDays ? { sprintDays: Number(sprintDays) } : {}),
    };
}

/** Точка входа; возвращает код выхода (вынесено для тестов). */
export async function main(
    args: readonly string[],
    env: Record<string, string | undefined>,
    io: {
        log: (line: string) => void;
        today?: string;
        fetch?: Parameters<typeof setupGitlab>[0]['fetch'];
        push?: Parameters<typeof setupGitlab>[0]['push'];
    },
): Promise<number> {
    const [command] = args;
    const today = io.today ?? new Date().toISOString().slice(0, 10);
    if (command !== 'create' && command !== 'gitlab') {
        io.log(USAGE);
        return command === undefined || command === '--help' ? 0 : 2;
    }
    const options = workspaceOptions(args, today);
    const errors = validateOptions(options);
    if (errors.length > 0) {
        io.log(errors.join('\n'));
        return 2;
    }
    try {
        const started = Date.now();
        const files = await createWorkspace(options);
        if (command === 'create') {
            const dir = option(args, '--dir');
            if (!dir) {
                io.log('Нужна папка: --dir');
                return 2;
            }
            writeRepository(resolve(dir), files);
            io.log(
                `Готово: ${files.size} файлов в ${resolve(dir)} (${Math.round((Date.now() - started) / 1000)} с).`,
            );
            return 0;
        }
        const project = option(args, '--project');
        const token = env.GITLAB_TOKEN;
        if (!project || !token) {
            io.log('Нужны --project и переменная GITLAB_TOKEN');
            return 2;
        }
        const steps = await setupGitlab({
            url: option(args, '--url') ?? 'https://gitlab.com',
            project,
            token,
            files,
            admins: options.admins,
            today,
            create: args.includes('--create'),
            ...(option(args, '--bot-token') ? { botToken: option(args, '--bot-token') } : {}),
            ...(io.fetch ? { fetch: io.fetch } : {}),
            ...(io.push ? { push: io.push } : {}),
        });
        const mark = { done: '✓', skipped: '·', manual: '!' } as const;
        for (const step of steps) io.log(`${mark[step.status]} ${step.step}: ${step.note}`);
        io.log(`Готово за ${Math.round((Date.now() - started) / 1000)} с.`);
        return steps.some((s) => s.status === 'manual') ? 3 : 0;
    } catch (error) {
        io.log(
            `Ошибка: ${(error instanceof Error ? error.message : String(error)).replace(/oauth2:[^@]+@/g, 'oauth2:***@')}`,
        );
        return 1;
    }
}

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
