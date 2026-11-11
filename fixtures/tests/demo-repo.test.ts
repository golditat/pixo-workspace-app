import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterAll, describe, expect, it } from 'vitest';

import { createDemoRepo, DEMO_DIR, readWorkspace } from '../src';

const dirs: string[] = [];
afterAll(() => {
    for (const dir of dirs) rmSync(dir, { recursive: true, force: true });
});

function git(cwd: string, ...args: string[]): string {
    return execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();
}

describe('git-репозиторий из workspace-demo', () => {
    it('рабочая копия с коммитом в main и bare-origin', () => {
        const repo = createDemoRepo();
        dirs.push(join(repo.work, '..'));
        expect(git(repo.work, 'rev-parse', '--abbrev-ref', 'HEAD')).toBe('main');
        expect(git(repo.work, 'status', '--porcelain')).toBe('');
        expect(git(repo.origin, 'rev-parse', 'main')).toBe(repo.head);
        const tracked = git(repo.work, 'ls-files').split('\n').sort();
        expect(tracked).toEqual([...readWorkspace(DEMO_DIR).keys()].sort());
        expect(readFileSync(join(repo.work, 'tasks/TASK-0142.md'), 'utf8')).toBe(
            readFileSync(join(DEMO_DIR, 'tasks/TASK-0142.md'), 'utf8'),
        );
    });

    it('тот же коммит на любой машине и свои файлы в заданном каталоге', () => {
        const dir = mkdtempSync(join(tmpdir(), 'pixo-test-'));
        dirs.push(dir);
        const a = createDemoRepo({ dir });
        const b = createDemoRepo();
        dirs.push(join(b.work, '..'));
        expect(a.head).toBe(b.head);
        expect(a.work).toBe(join(dir, 'work'));

        const custom = createDemoRepo({ files: new Map([['workspace.yml', 'version: 1\n']]) });
        dirs.push(join(custom.work, '..'));
        expect(git(custom.work, 'ls-files')).toBe('workspace.yml');
    });
});
