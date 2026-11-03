import { describe, expect, it } from 'vitest';

import { commitPending, runSync } from '../../src';
import { FakeGit, TASK } from './fake-git';

const options = { clientVersion: '0.1.0' };

describe('коммиты изменений', () => {
    it('один коммит на файл, по алфавиту, с сообщением по операции и трейлером', async () => {
        const git = new FakeGit({ 'tasks/TASK-0142.md': TASK, 'docs/a.md': 'a' });
        git.work.set('tasks/TASK-0142.md', TASK.replace('status: todo', 'status: in-progress'));
        git.work.delete('docs/a.md');
        git.work.set('comments/TASK-0142/20261104T080000Z-alexey-k.md', 'Готово');
        expect(await commitPending(git, '0.1.0')).toBe(3);
        expect(git.commits).toEqual([
            {
                paths: ['comments/TASK-0142/20261104T080000Z-alexey-k.md'],
                message: 'comment(TASK-0142)\n\nWorkspace-Client: desktop/0.1.0',
            },
            { paths: ['docs/a.md'], message: 'docs: delete a\n\nWorkspace-Client: desktop/0.1.0' },
            {
                paths: ['tasks/TASK-0142.md'],
                message:
                    'task(TASK-0142): status todo → in-progress\n\nWorkspace-Client: desktop/0.1.0',
            },
        ]);
        expect(await commitPending(git, '0.1.0')).toBe(0);
    });
});

describe('цикл синхронизации', () => {
    it('commit → fetch → rebase → push', async () => {
        const git = new FakeGit({ 'docs/a.md': 'a' });
        git.work.set('docs/a.md', 'b');
        expect(await runSync(git, options)).toEqual({ kind: 'synced', commits: 1, pushed: true });
        expect(git.calls).toEqual(['commit', 'fetch', 'rebase', 'push']);
    });

    it('нечего отправлять — без push', async () => {
        const git = new FakeGit();
        git.rebaseResults.push({ kind: 'fast-forwarded' });
        expect(await runSync(git, options)).toEqual({ kind: 'synced', commits: 0, pushed: false });
        expect(git.calls).toEqual(['fetch', 'rebase']);
    });

    it('non-fast-forward — повтор с fetch, до 3 раз', async () => {
        const git = new FakeGit();
        git.ahead = 1;
        git.pushResults.push({ kind: 'rejected', reason: 'non-fast-forward' }, { kind: 'pushed' });
        expect(await runSync(git, options)).toEqual({ kind: 'synced', commits: 0, pushed: true });
        expect(git.calls).toEqual(['fetch', 'rebase', 'push', 'fetch', 'rebase', 'push']);

        const stuck = new FakeGit();
        stuck.ahead = 1;
        for (let i = 0; i < 3; i += 1)
            stuck.pushResults.push({ kind: 'rejected', reason: 'non-fast-forward' });
        expect(await runSync(stuck, options)).toEqual({
            kind: 'rejected',
            commits: 0,
            reason: 'non-fast-forward',
        });
        expect(stuck.calls.filter((c) => c === 'push')).toHaveLength(3);
    });

    it('отказ защиты ветки — сразу, без повторов', async () => {
        const git = new FakeGit();
        git.ahead = 1;
        git.pushResults.push({ kind: 'rejected', reason: 'protected branch' });
        expect(await runSync(git, options)).toEqual({
            kind: 'rejected',
            commits: 0,
            reason: 'protected branch',
        });
    });

    it('нет сети на fetch — изменения в локальных коммитах; другие ошибки push пробрасываются', async () => {
        const git = new FakeGit({ 'docs/a.md': 'a' });
        git.work.set('docs/a.md', 'b');
        git.offline = true;
        expect(await runSync(git, options)).toEqual({ kind: 'offline', commits: 1 });
        expect(git.ahead).toBe(1);

        const pushFails = new FakeGit();
        pushFails.ahead = 1;
        pushFails.push = () => Promise.reject(new Error('remote hung up'));
        await expect(runSync(pushFails, options)).rejects.toThrow('remote hung up');
    });

    it('push без сети', async () => {
        const git = new FakeGit();
        git.ahead = 1;
        git.fetch = () => Promise.resolve();
        git.offline = true;
        expect(await runSync(git, options)).toEqual({ kind: 'offline', commits: 0 });
    });

    it('другие ошибки fetch пробрасываются', async () => {
        const git = new FakeGit();
        git.fetch = () => Promise.reject(new Error('repository not found'));
        await expect(runSync(git, options)).rejects.toThrow('repository not found');
    });

    it('конфликт при rebase — стоп до решения', async () => {
        const git = new FakeGit();
        git.ahead = 1;
        git.rebaseResults.push({ kind: 'conflict', paths: ['tasks/TASK-0142.md'] });
        expect(await runSync(git, options)).toEqual({
            kind: 'conflict',
            commits: 0,
            paths: ['tasks/TASK-0142.md'],
        });
        expect(git.calls).not.toContain('push');
    });

    it('хуки: после rebase и перед push', async () => {
        const git = new FakeGit();
        git.ahead = 1;
        const seen: string[] = [];
        const result = await runSync(git, {
            ...options,
            hooks: {
                afterRebase: () => {
                    seen.push('drafts');
                    return Promise.resolve();
                },
                beforePush: () => Promise.resolve('Изменение отправлено на утверждение'),
            },
        });
        expect(seen).toEqual(['drafts']);
        expect(result).toEqual({
            kind: 'rejected',
            commits: 0,
            reason: 'Изменение отправлено на утверждение',
        });
        expect(git.calls).not.toContain('push');
    });
});
