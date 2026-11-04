import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

import { bundle } from '@pixo/policy/bundle';

import { renderWorkspace, type WorkspaceFiles, type WorkspaceOptions } from './render';

/** Шаблон + собранный policy-check `.gitlab/pixo-policy.mjs` (его запускает GitLab CI). */
export async function createWorkspace(options: WorkspaceOptions): Promise<WorkspaceFiles> {
    const files = renderWorkspace(options);
    const dir = mkdtempSync(join(tmpdir(), 'pixo-policy-'));
    try {
        const file = await bundle(join(dir, 'pixo-policy.mjs'));
        files.set('.gitlab/pixo-policy.mjs', readFileSync(file, 'utf8'));
    } finally {
        rmSync(dir, { recursive: true, force: true });
    }
    return new Map([...files].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));
}

/** Записать файлы и сделать первый коммит в `main` (каталог должен быть пустым или новым). */
export function writeRepository(
    dir: string,
    files: WorkspaceFiles,
    author = { name: 'Pixo Workspace', email: 'workspace@pixo.invalid' },
): void {
    const git = (...args: string[]) => execFileSync('git', args, { cwd: dir, encoding: 'utf8' });
    mkdirSync(dir, { recursive: true });
    git('init', '--quiet', '--initial-branch=main');
    git('config', 'core.autocrlf', 'false');
    for (const [path, text] of files) {
        const full = join(dir, path);
        mkdirSync(dirname(full), { recursive: true });
        writeFileSync(full, text);
    }
    git('add', '--all');
    git(
        '-c',
        `user.name=${author.name}`,
        '-c',
        `user.email=${author.email}`,
        'commit',
        '--quiet',
        '-m',
        'Пространство из шаблона Pixo Workspace',
    );
}
