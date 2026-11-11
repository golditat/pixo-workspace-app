import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { devNull } from 'node:os';
import { dirname, join } from 'node:path';

import type {
    ChangedFile,
    GitPort,
    PushResult,
    RebaseResult,
    RepoStatus,
    Resolutions,
    Revision,
} from '@pixo/core';
import { OfflineError } from '@pixo/core';

/**
 * Git для синхронизации через git CLI — только для тестов: проверяет цикл из `@pixo/core`
 * на настоящих репозиториях. В приложении тот же интерфейс реализуют команды Tauri.
 */
export class CliGit implements GitPort {
    constructor(
        readonly dir: string,
        private readonly author = { name: 'Тест', email: 'test@example.com' },
    ) {}

    git(...args: string[]): string {
        return this.raw(...args).trimEnd();
    }

    /** Вывод git без обрезки — для содержимого файлов. */
    raw(...args: string[]): string {
        return execFileSync('git', args, {
            cwd: this.dir,
            encoding: 'utf8',
            stdio: ['ignore', 'pipe', 'pipe'],
            env: {
                ...process.env,
                GIT_CONFIG_NOSYSTEM: '1',
                GIT_CONFIG_GLOBAL: devNull,
                GIT_AUTHOR_NAME: this.author.name,
                GIT_AUTHOR_EMAIL: this.author.email,
                GIT_COMMITTER_NAME: this.author.name,
                GIT_COMMITTER_EMAIL: this.author.email,
            },
        });
    }

    changes(): Promise<ChangedFile[]> {
        const out = this.git('status', '--porcelain=v1', '-z', '--untracked-files=all');
        const files = out
            .split('\0')
            .filter(Boolean)
            .map((line): ChangedFile => {
                const code = line.slice(0, 2);
                const path = line.slice(3);
                const state = code.includes('D')
                    ? 'deleted'
                    : code === '??' || code.includes('A')
                      ? 'added'
                      : 'modified';
                return { path, state };
            });
        return Promise.resolve(files.sort((a, b) => (a.path < b.path ? -1 : 1)));
    }

    readHead(path: string): Promise<string | null> {
        try {
            return Promise.resolve(this.raw('show', `HEAD:${path}`));
        } catch {
            return Promise.resolve(null);
        }
    }

    readWork(path: string): Promise<string | null> {
        const full = join(this.dir, path);
        return Promise.resolve(existsSync(full) ? readFileSync(full, 'utf8') : null);
    }

    commit(paths: string[], message: string): Promise<void> {
        this.git('add', '--all', '--', ...paths);
        this.git('commit', '--quiet', '--no-gpg-sign', '-m', message, '--', ...paths);
        return Promise.resolve();
    }

    status(): Promise<RepoStatus> {
        const changed = this.git('status', '--porcelain=v1', '--untracked-files=all')
            .split('\n')
            .filter(Boolean).length;
        const [ahead, behind] = this.git(
            'rev-list',
            '--left-right',
            '--count',
            'main...origin/main',
        )
            .split(/\s+/)
            .map(Number);
        return Promise.resolve({ changed, ahead: ahead ?? 0, behind: behind ?? 0 });
    }

    fetch(): Promise<void> {
        try {
            this.git('fetch', '--quiet', 'origin', '+main:refs/remotes/origin/main');
            return Promise.resolve();
        } catch (error) {
            return Promise.reject(new OfflineError(String(error)));
        }
    }

    head(): Promise<string | null> {
        try {
            return Promise.resolve(this.git('rev-parse', 'HEAD'));
        } catch {
            return Promise.resolve(null);
        }
    }

    resetHard(commit: string): Promise<void> {
        this.git('reset', '--quiet', '--hard', commit);
        return Promise.resolve();
    }

    list(dir: string): Promise<string[]> {
        const out = this.git(
            'ls-files',
            '-z',
            '--cached',
            '--others',
            '--exclude-standard',
            '--',
            dir === '' ? '.' : dir,
        );
        const files = out.split('\0').filter((path) => path && existsSync(join(this.dir, path)));
        return Promise.resolve([...new Set(files)].sort());
    }

    outgoing(): Promise<string[]> {
        const out = this.git('diff', '--name-only', '--no-renames', '-z', 'origin/main', 'HEAD');
        return Promise.resolve(out.split('\0').filter(Boolean).sort());
    }

    writeWork(path: string, text: string | null): Promise<void> {
        const full = join(this.dir, path);
        if (text === null) rmSync(full, { force: true });
        else {
            mkdirSync(dirname(full), { recursive: true });
            writeFileSync(full, text);
        }
        return Promise.resolve();
    }

    readAt(revision: Revision, path: string): Promise<string | null> {
        try {
            const rev =
                revision === 'ours'
                    ? 'HEAD'
                    : revision === 'theirs'
                      ? 'origin/main'
                      : this.git('merge-base', 'HEAD', 'origin/main');
            return Promise.resolve(this.raw('show', `${rev}:${path}`));
        } catch {
            return Promise.resolve(null);
        }
    }

    rebase(resolutions: Resolutions = {}): Promise<RebaseResult> {
        const before = this.git('rev-parse', 'HEAD');
        const upstream = this.git('rev-parse', 'origin/main');
        if (this.isAncestor(upstream, before)) return Promise.resolve({ kind: 'up-to-date' });
        let step: () => void = () => this.git('rebase', '--quiet', 'origin/main');
        for (;;) {
            try {
                step();
                break;
            } catch {
                const paths = this.git('diff', '--name-only', '--diff-filter=U')
                    .split('\n')
                    .filter(Boolean);
                const unresolved = paths.filter((path) => !(path in resolutions));
                if (paths.length === 0 || unresolved.length > 0) {
                    this.git('rebase', '--abort');
                    return Promise.resolve({
                        kind: 'conflict',
                        paths: unresolved.length > 0 ? unresolved : paths,
                    });
                }
                for (const path of paths) {
                    const text = resolutions[path];
                    if (text === null || text === undefined) {
                        this.git('rm', '--quiet', '--force', '--', path);
                    } else {
                        writeFileSync(join(this.dir, path), text);
                        this.git('add', '--', path);
                    }
                }
                step = () => this.git('-c', 'core.editor=true', 'rebase', '--continue');
            }
        }
        if (this.isAncestor(before, upstream)) return Promise.resolve({ kind: 'fast-forwarded' });
        const commits = Number(this.git('rev-list', '--count', 'origin/main..HEAD'));
        return Promise.resolve({ kind: 'rebased', commits });
    }

    push(): Promise<PushResult> {
        try {
            this.git('push', '--quiet', 'origin', 'main:main');
            this.git('fetch', '--quiet', 'origin', '+main:refs/remotes/origin/main');
            return Promise.resolve({ kind: 'pushed' });
        } catch (error) {
            const text = String(error);
            const reason = /non-fast-forward|fetch first|rejected/.test(text)
                ? 'non-fast-forward'
                : text;
            return Promise.resolve({ kind: 'rejected', reason });
        }
    }

    private isAncestor(a: string, b: string): boolean {
        try {
            this.git('merge-base', '--is-ancestor', a, b);
            return true;
        } catch {
            return false;
        }
    }
}
