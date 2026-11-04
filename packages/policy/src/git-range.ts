import { execFileSync } from 'node:child_process';

import type { PolicyInput } from './check';

/** Вызов git в каталоге; вывод — строка. */
export type Git = (...args: string[]) => string;

export function gitIn(dir: string): Git {
    return (...args) =>
        execFileSync('git', args, { cwd: dir, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 });
}

/** Файл на ревизии; нет — `null`. */
export function showAt(git: Git, rev: string, path: string): string | null {
    try {
        return git('show', `${rev}:${path}`);
    } catch {
        return null;
    }
}

/**
 * Изменения между ревизиями для policy-check: правила и прежние версии — из `base`,
 * новые — из `head`. Переименование — удаление и создание.
 */
export function rangeInput(
    git: Git,
    base: string,
    head: string,
    author: string | null,
): PolicyInput {
    const paths = git('diff', '--name-only', '--no-renames', '-z', base, head)
        .split('\0')
        .filter(Boolean);
    const baseFiles = new Map<string, string>();
    for (const path of new Set([...paths, 'access.yml', 'workspace.yml'])) {
        const text = showAt(git, base, path);
        if (text !== null) baseFiles.set(path, text);
    }
    const changes = new Map(paths.map((path) => [path, showAt(git, head, path)]));
    return { base: baseFiles, changes, author };
}
