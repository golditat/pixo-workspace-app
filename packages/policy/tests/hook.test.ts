import { execFileSync } from 'node:child_process';
import { readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { runSync } from '@pixo/core';
import { CliGit, createDemoRepo } from '@pixo/fixtures';
import { afterAll, describe, expect, it } from 'vitest';

import { policyHook, type ProposalRequest } from '../src';

const dirs: string[] = [];
afterAll(() => {
    for (const dir of dirs) rmSync(dir, { recursive: true, force: true });
});

function client(login: string) {
    const repo = createDemoRepo();
    const root = join(repo.work, '..');
    dirs.push(root);
    execFileSync('git', ['clone', '--quiet', repo.origin, join(root, login)]);
    const git = new CliGit(join(root, login), { name: login, email: `${login}@example.com` });
    const proposals: ProposalRequest[] = [];
    const notices: string[] = [];
    const hook = policyHook({
        login,
        propose: (request) => {
            proposals.push(request);
            return Promise.resolve('https://gitlab.example/mr/1');
        },
        onProposal: (url, paths) => notices.push(`${url} ${paths.join(',')}`),
    });
    return { git, hook, proposals, notices, origin: repo.origin };
}

function edit(git: CliGit, path: string, from: string, to: string): void {
    const file = join(git.dir, path);
    const text = readFileSync(file, 'utf8');
    expect(text).toContain(from);
    writeFileSync(file, text.replace(from, to));
}

const options = { clientVersion: '0.1.0' };

describe('policy-check перед push (M1, «Как это работает при синхронизации»)', () => {
    it('всё разрешено — прямой push, без предложений', async () => {
        const { git, hook, proposals } = client('alexey-k');
        edit(git, 'tasks/TASK-0147.md', 'status: todo', 'status: in-progress');
        expect(await runSync(git, { ...options, hooks: { beforePush: hook } })).toMatchObject({
            kind: 'synced',
            pushed: true,
        });
        expect(proposals).toEqual([]);
        expect(git.git('show', 'origin/main:tasks/TASK-0147.md')).toContain('status: in-progress');
    });

    it('на утверждение — ветка и MR, в main остаётся разрешённое', async () => {
        const { git, hook, proposals, notices } = client('alexey-k');
        edit(git, 'tasks/TASK-0147.md', 'status: todo', 'status: in-progress');
        edit(git, 'workspace.yml', 'name: Pixo', 'name: Pixo Team');
        edit(
            git,
            'docs/adr/ADR-007-payout-provider.md',
            '## Контекст',
            '## Контекст и ограничения',
        );
        const result = await runSync(git, { ...options, hooks: { beforePush: hook } });
        expect(result).toMatchObject({ kind: 'synced', pushed: true });
        expect(proposals).toHaveLength(1);
        expect(proposals[0]?.files.map(([path]) => path).sort()).toEqual([
            'docs/adr/ADR-007-payout-provider.md',
            'workspace.yml',
        ]);
        expect(proposals[0]?.files.find(([p]) => p === 'workspace.yml')?.[1]).toContain(
            'name: Pixo Team',
        );
        expect(notices).toEqual([
            'https://gitlab.example/mr/1 docs/adr/ADR-007-payout-provider.md,workspace.yml',
        ]);
        // В main: статус изменён, настройки и ADR — как были.
        expect(git.git('show', 'origin/main:tasks/TASK-0147.md')).toContain('status: in-progress');
        expect(git.git('show', 'origin/main:workspace.yml')).toContain('name: Pixo\n');
        expect(git.git('log', '-1', '--format=%s')).toBe('policy: send 2 file(s) for approval');
        expect(readFileSync(join(git.dir, 'workspace.yml'), 'utf8')).toContain('name: Pixo\n');
    });

    it('запрещённое — push не делается, причина видна', async () => {
        const { git, hook, proposals } = client('alexey-k');
        edit(
            git,
            'comments/TASK-0142/20261028T134000Z-maria-smirnova.md',
            'Для повторов',
            'Исправлено: для повторов',
        );
        const result = await runSync(git, { ...options, hooks: { beforePush: hook } });
        expect(result).toMatchObject({ kind: 'rejected' });
        expect(result.kind === 'rejected' ? result.reason : '').toMatch(
            /^Нельзя отправить: comments\/TASK-0142\/20261028T134000Z-maria-smirnova\.md — чужой комментарий/,
        );
        expect(proposals).toEqual([]);
        expect(git.git('rev-list', '--count', 'origin/main..HEAD')).toBe('1');
    });

    it('нечего отправлять — хук молчит', async () => {
        const { git, hook } = client('alexey-k');
        expect(await hook(git)).toBeNull();
    });
});
