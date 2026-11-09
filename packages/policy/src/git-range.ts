import { execFileSync } from 'node:child_process';

import type { AgentCheckInput, BotCommit, FileChange } from './agent-check';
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

/** Пути, разделённые `\0`, без пустых. */
function names(output: string): string[] {
    return output.split('\0').filter(Boolean);
}

/**
 * Коммиты бота между ревизиями для policy-check агентов. Правила — из `base`: конфиги агентов,
 * `.aiignore`, `workspace.yml`, `access.yml`. У обычного коммита — правки против родителя, у
 * merge-коммита — только его собственные (`--cc`: файлы, которые не совпали ни с одним родителем).
 */
export function agentRangeInput(git: Git, base: string, head: string): AgentCheckInput {
    const files = new Map<string, string>();
    const rules = [
        'access.yml',
        'workspace.yml',
        '.aiignore',
        ...names(git('ls-tree', '-r', '--name-only', '-z', base, '--', 'agents')).filter((p) =>
            p.endsWith('.yml'),
        ),
    ];
    for (const path of rules) {
        const text = showAt(git, base, path);
        if (text !== null) files.set(path, text);
    }
    const commits: BotCommit[] = [];
    const log = git('log', '-z', '--reverse', '--format=%H%n%P%n%B', `${base}..${head}`);
    for (const entry of log.split('\0')) {
        if (!entry.trim()) continue;
        const [sha = '', parentLine = '', ...rest] = entry.replace(/^\n+/, '').split('\n');
        const parents = parentLine.split(' ').filter(Boolean);
        const merge = parents.length > 1;
        const parent = parents[0] ?? null;
        const paths = merge
            ? names(git('diff-tree', '-z', '--cc', '--name-only', '--no-commit-id', sha))
            : parent
              ? names(git('diff', '--name-only', '--no-renames', '-z', parent, sha))
              : [];
        const changes = new Map<string, FileChange>(
            paths.map((path) => [
                path,
                {
                    before: parent ? showAt(git, parent, path) : null,
                    after: showAt(git, sha, path),
                },
            ]),
        );
        commits.push({ sha, message: rest.join('\n'), merge, changes });
    }
    return { base: files, commits };
}
