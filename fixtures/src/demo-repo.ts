import { execFileSync } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { devNull, tmpdir } from 'node:os';
import { join } from 'node:path';

import { DEMO_DIR, readWorkspace, type WorkspaceFiles, writeWorkspace } from './files';

export interface DemoRepoOptions {
    /** Файлы пространства; по умолчанию — `workspace-demo`. */
    files?: WorkspaceFiles;
    /** Куда положить репозитории; по умолчанию — новый временный каталог. */
    dir?: string;
}

export interface DemoRepo {
    /** Рабочая копия с одним коммитом в `main`. */
    work: string;
    /** Bare-репозиторий — `origin` рабочей копии, как удалённый хостинг. */
    origin: string;
    /** Хэш коммита с данными. */
    head: string;
}

const AUTHOR = {
    GIT_AUTHOR_NAME: 'Pixo Demo',
    GIT_AUTHOR_EMAIL: 'demo@example.com',
    GIT_COMMITTER_NAME: 'Pixo Demo',
    GIT_COMMITTER_EMAIL: 'demo@example.com',
    // Фиксированная дата — одинаковый хэш коммита на любой машине.
    GIT_AUTHOR_DATE: '2026-11-02T09:00:00Z',
    GIT_COMMITTER_DATE: '2026-11-02T09:00:00Z',
};

function git(cwd: string, args: string[]): string {
    return execFileSync('git', args, {
        cwd,
        encoding: 'utf8',
        env: {
            ...process.env,
            ...AUTHOR,
            GIT_CONFIG_NOSYSTEM: '1',
            GIT_CONFIG_GLOBAL: devNull,
        },
        stdio: ['ignore', 'pipe', 'pipe'],
    }).trim();
}

/**
 * Собирает из папки настоящий git-репозиторий: рабочая копия с коммитом в `main` и bare-`origin`.
 * Нужен интеграционным тестам синхронизации (P-06, P-07) и e2e.
 */
export function createDemoRepo(options: DemoRepoOptions = {}): DemoRepo {
    const root = options.dir ?? mkdtempSync(join(tmpdir(), 'pixo-demo-'));
    const work = join(root, 'work');
    const origin = join(root, 'origin.git');
    git(root, ['init', '--quiet', '--bare', '--initial-branch=main', origin]);
    git(root, ['init', '--quiet', '--initial-branch=main', work]);
    git(work, ['config', 'core.autocrlf', 'false']);
    writeWorkspace(work, options.files ?? readWorkspace(DEMO_DIR));
    git(work, ['add', '--all']);
    git(work, ['commit', '--quiet', '--no-gpg-sign', '-m', 'Пространство Pixo: демо-данные']);
    git(work, ['remote', 'add', 'origin', origin]);
    git(work, ['push', '--quiet', '-u', 'origin', 'main']);
    return { work, origin, head: git(work, ['rev-parse', 'HEAD']) };
}
