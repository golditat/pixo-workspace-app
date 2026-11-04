import { describe, expect, it } from 'vitest';

import { commitPending, numberDrafts, OfflineError, runSync } from '../../src';
import { FakeGit, TASK } from './fake-git';

/** Конфликт rebase в задаче: у нас `ours`, у них `theirs` (замены строк в TASK). */
function conflicted(ours: string, theirs: string, theirsFrom?: string): FakeGit {
    const git = new FakeGit();
    git.ahead = 1;
    git.rebaseResults.push({ kind: 'conflict', paths: ['tasks/TASK-0142.md'] });
    const path = 'tasks/TASK-0142.md';
    git.revisions.base.set(path, TASK);
    git.revisions.ours.set(path, TASK.replace(/^status: todo$/m, ours));
    const from = theirsFrom ?? 'status: todo';
    git.revisions.theirs.set(path, TASK.replace(from, theirs));
    return git;
}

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

    it('конфликт одного поля — стоп до решения, push не делается', async () => {
        const git = conflicted('status: in-progress', 'status: done');
        const result = await runSync(git, options);
        expect(result).toMatchObject({ kind: 'conflict', commits: 0 });
        expect(result.kind === 'conflict' && result.files[0]).toMatchObject({
            path: 'tasks/TASK-0142.md',
            fields: [{ path: 'status', base: 'todo', ours: 'in-progress', theirs: 'done' }],
        });
        expect(git.calls).not.toContain('push');
    });

    it('разные поля одной задачи — слияние без диалога, rebase с готовым текстом', async () => {
        const git = conflicted(
            'status: in-progress',
            'assignee: alexey-k',
            'assignee: ivan-petrov',
        );
        expect(await runSync(git, options)).toEqual({ kind: 'synced', commits: 0, pushed: true });
        const merged = git.resolutions[1]?.['tasks/TASK-0142.md'] ?? '';
        expect(merged).toContain('status: in-progress');
        expect(merged).toContain('assignee: alexey-k');
    });

    it('решение человека применяется при следующей синхронизации', async () => {
        const git = conflicted('status: in-progress', 'status: done');
        const result = await runSync(git, {
            ...options,
            choices: { 'tasks/TASK-0142.md': { fields: { status: 'theirs' } } },
        });
        expect(result).toMatchObject({ kind: 'synced', pushed: true });
        expect(git.resolutions[1]?.['tasks/TASK-0142.md']).toContain('status: done');
    });

    it('rebase снова и снова упирается в конфликт — отдаётся как конфликт', async () => {
        const git = new FakeGit();
        git.ahead = 1;
        for (let i = 0; i < 6; i += 1)
            git.rebaseResults.push({ kind: 'conflict', paths: ['a.md'] });
        git.revisions.ours.set('a.md', 'x');
        git.revisions.theirs.set('a.md', 'x');
        expect(await runSync(git, options)).toEqual({
            kind: 'conflict',
            commits: 0,
            files: [{ path: 'a.md', status: 'conflict', fields: [], body: [], whole: null }],
        });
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

describe('нумерация черновиков в цикле', () => {
    const draftPath = 'tasks/_drafts/01JBV4Q8R6KX2M9T3W5Y7Z0A1C.md';
    const draftText =
        '---\nid: null\ntitle: Новая задача\ntype: feature\nstatus: backlog\ncreated: 2026-11-04T09:00:00Z\nupdated: 2026-11-04T09:00:00Z\ncreated_by: a\n---\n';

    function withDraft(): FakeGit {
        const git = new FakeGit({
            'tasks/TASK-0163.md': '---\nid: TASK-0163\n---\n',
            'workspace.yml': 'task_prefix: TASK\n',
        });
        git.work.set(draftPath, draftText);
        return git;
    }

    it('черновик получает номер перед push, одним коммитом', async () => {
        const git = withDraft();
        const result = await runSync(git, options);
        expect(result).toEqual({
            kind: 'synced',
            commits: 1,
            pushed: true,
            numbered: [{ draft: draftPath, id: 'TASK-0164' }],
        });
        expect(git.work.has(draftPath)).toBe(false);
        expect(git.work.get('tasks/TASK-0164.md')).toContain('id: TASK-0164');
        expect(git.commits.at(-1)?.message).toBe(
            'task(TASK-0164): create\n\nWorkspace-Client: desktop/0.1.0',
        );
        expect(git.commits.at(-1)?.paths).toEqual(['tasks/TASK-0164.md', draftPath]);
    });

    it('push отклонён — нумерация откатывается, на повторе номер выдаётся заново', async () => {
        const git = withDraft();
        git.pushResults.push({ kind: 'rejected', reason: 'non-fast-forward' });
        // На второй попытке в origin/main появилась чужая TASK-0164.
        git.fetch = function () {
            this.calls.push('fetch');
            if (this.calls.filter((c) => c === 'fetch').length === 2) {
                this.committed.set('tasks/TASK-0164.md', 'чужая');
                this.work.set('tasks/TASK-0164.md', 'чужая');
            }
            return Promise.resolve();
        };
        const result = await runSync(git, options);
        expect(result).toMatchObject({
            kind: 'synced',
            numbered: [{ draft: draftPath, id: 'TASK-0165' }],
            renumbered: [{ draft: draftPath, from: 'TASK-0164', to: 'TASK-0165' }],
        });
        expect(git.calls).toContain('reset');
        expect(git.work.get('tasks/TASK-0164.md')).toBe('чужая');
    });

    it('без сети на push или при отказе политики — откат нумерации', async () => {
        const offline = withDraft();
        offline.push = () => Promise.reject(new OfflineError());
        expect(await runSync(offline, options)).toEqual({ kind: 'offline', commits: 1 });
        expect(offline.work.has(draftPath)).toBe(true);

        const blocked = withDraft();
        const result = await runSync(blocked, {
            ...options,
            hooks: { beforePush: () => Promise.resolve('на утверждение') },
        });
        expect(result).toMatchObject({ kind: 'rejected', reason: 'на утверждение' });
        expect(blocked.work.has(draftPath)).toBe(true);

        const rejected = withDraft();
        rejected.pushResults.push({ kind: 'rejected', reason: 'protected branch' });
        expect(await runSync(rejected, options)).toMatchObject({ kind: 'rejected' });
        expect(rejected.work.has(draftPath)).toBe(true);
    });

    it('без черновиков список файлов не читается', async () => {
        const git = new FakeGit({ 'docs/a.md': 'a' });
        git.ahead = 1;
        expect(await numberDrafts(git, '0.1.0')).toEqual([]);
    });
});

describe('группы коммитов', () => {
    it('переименование со ссылками — один коммит, остальное — по файлу', async () => {
        const git = new FakeGit({ 'docs/old.md': 'a', 'docs/x.md': '[[old]]', 'docs/y.md': 'y' });
        git.work.delete('docs/old.md');
        git.work.set('docs/new.md', 'a');
        git.work.set('docs/x.md', '[[new]]');
        git.work.set('docs/y.md', 'y2');
        const commits = await commitPending(git, '0.1.0', [
            {
                paths: ['docs/old.md', 'docs/new.md', 'docs/x.md', 'docs/нет.md'],
                summary: 'docs: rename old → new',
            },
            { paths: ['docs/пусто.md'], summary: 'ничего' },
        ]);
        expect(commits).toBe(2);
        expect(git.commits).toEqual([
            {
                paths: ['docs/new.md', 'docs/old.md', 'docs/x.md'],
                message: 'docs: rename old → new\n\nWorkspace-Client: desktop/0.1.0',
            },
            { paths: ['docs/y.md'], message: 'docs: edit y\n\nWorkspace-Client: desktop/0.1.0' },
        ]);
    });

    it('группы через цикл синхронизации', async () => {
        const git = new FakeGit({ 'docs/a.md': 'a' });
        git.work.set('docs/a.md', 'b');
        const result = await runSync(git, {
            ...options,
            groups: [{ paths: ['docs/a.md'], summary: 'группа' }],
        });
        expect(result).toMatchObject({ kind: 'synced', commits: 1 });
        expect(git.commits[0]?.message).toBe('группа\n\nWorkspace-Client: desktop/0.1.0');
    });
});
