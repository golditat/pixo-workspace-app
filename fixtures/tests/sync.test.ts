import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { runSync } from '@pixo/core';
import { afterAll, describe, expect, it } from 'vitest';

import { CliGit, createDemoRepo } from '../src';

const dirs: string[] = [];
afterAll(() => {
    for (const dir of dirs) rmSync(dir, { recursive: true, force: true });
});

const options = { clientVersion: '0.1.0' };

/** Демо-репозиторий и два клиента — клоны его origin. */
function world() {
    const repo = createDemoRepo();
    const root = join(repo.work, '..');
    dirs.push(root);
    const clone = (name: string) => {
        execFileSync('git', ['clone', '--quiet', repo.origin, join(root, name)]);
        return new CliGit(join(root, name), { name, email: `${name}@example.com` });
    };
    return { origin: repo.origin, a: clone('a'), b: clone('b') };
}

function edit(git: CliGit, path: string, from: string, to: string): void {
    const file = join(git.dir, path);
    const text = readFileSync(file, 'utf8');
    expect(text).toContain(from);
    writeFileSync(file, text.replace(from, to));
}

function read(git: CliGit, path: string): string {
    return readFileSync(join(git.dir, path), 'utf8');
}

describe('цикл синхронизации на настоящем git (workspace-demo)', () => {
    it('коммит на файл с сообщением по операции и трейлером, push в origin', async () => {
        const { a } = world();
        edit(a, 'tasks/TASK-0147.md', 'status: todo', 'status: in-progress');
        edit(a, 'docs/payouts/sbp-spec.md', 'Лимит одной выплаты', 'Лимит одной выплаты по СБП');
        mkdirSync(join(a.dir, 'comments/TASK-0147'), { recursive: true });
        writeFileSync(
            join(a.dir, 'comments/TASK-0147/20261104T090000Z-alexey-k.md'),
            '---\nauthor: alexey-k\ncreated: 2026-11-04T09:00:00Z\n---\nВзял.\n',
        );

        expect(await runSync(a, options)).toEqual({ kind: 'synced', commits: 3, pushed: true });
        const log = a.git('log', '--format=%s%n%b---', '-3', 'origin/main');
        expect(log).toContain('task(TASK-0147): status todo → in-progress');
        expect(log).toContain('docs: edit payouts/sbp-spec');
        expect(log).toContain('comment(TASK-0147)');
        expect(log.match(/Workspace-Client: desktop\/0\.1\.0/g)).toHaveLength(3);
        expect(await a.status()).toEqual({ changed: 0, ahead: 0, behind: 0 });
    });

    it('два клиента меняют разные задачи — оба изменения в main', async () => {
        const { a, b } = world();
        edit(a, 'tasks/TASK-0147.md', 'status: todo', 'status: in-progress');
        edit(b, 'tasks/TASK-0151.md', 'status: todo', 'status: in-progress');
        expect(await runSync(a, options)).toMatchObject({ kind: 'synced', pushed: true });
        expect(await runSync(b, options)).toMatchObject({ kind: 'synced', pushed: true });
        expect(await runSync(a, options)).toMatchObject({ kind: 'synced', pushed: false });
        for (const git of [a, b]) {
            expect(read(git, 'tasks/TASK-0147.md')).toContain('status: in-progress');
            expect(read(git, 'tasks/TASK-0151.md')).toContain('status: in-progress');
        }
    });

    it('push отклонён как non-fast-forward — повтор с rebase', async () => {
        const { a, b } = world();
        edit(b, 'tasks/TASK-0151.md', 'status: todo', 'status: in-progress');
        // Клиент A успевает отправить своё между fetch и push клиента B.
        const realPush = b.push.bind(b);
        let raced = false;
        b.push = async () => {
            if (!raced) {
                raced = true;
                edit(a, 'tasks/TASK-0147.md', 'status: todo', 'status: in-progress');
                await runSync(a, options);
            }
            return realPush();
        };
        expect(await runSync(b, options)).toEqual({ kind: 'synced', commits: 1, pushed: true });
        expect(read(b, 'tasks/TASK-0147.md')).toContain('status: in-progress');
    });

    it('правка одного поля с двух сторон — конфликт, работа не теряется', async () => {
        const { a, b } = world();
        edit(a, 'tasks/TASK-0147.md', 'status: todo', 'status: in-progress');
        edit(b, 'tasks/TASK-0147.md', 'status: todo', 'status: done');
        await runSync(a, options);
        const result = await runSync(b, options);
        expect(result).toMatchObject({ kind: 'conflict', commits: 1 });
        expect(result.kind === 'conflict' && result.files).toEqual([
            {
                path: 'tasks/TASK-0147.md',
                status: 'conflict',
                fields: [{ path: 'status', base: 'todo', ours: 'done', theirs: 'in-progress' }],
                body: [],
                whole: null,
            },
        ]);
        expect(read(b, 'tasks/TASK-0147.md')).toContain('status: done');
        expect(await b.status()).toMatchObject({ changed: 0, ahead: 1 });

        // Человек выбрал «ихнее» — синхронизация проходит, в main одна версия.
        const resolved = await runSync(b, {
            ...options,
            choices: { 'tasks/TASK-0147.md': { fields: { status: 'theirs' } } },
        });
        // Наш коммит после выбора «их» пустой — rebase его отбрасывает, отправлять нечего.
        expect(resolved).toEqual({ kind: 'synced', commits: 0, pushed: false });
        expect(await b.status()).toEqual({ changed: 0, ahead: 0, behind: 0 });
        expect(read(b, 'tasks/TASK-0147.md')).toContain('status: in-progress');
        expect(b.git('status', '--porcelain')).toBe('');
    });

    /** Критерий M1 (P-08): соседние поля одной задачи с двух клиентов — оба в main, без диалога. */
    it('M1: два клиента меняют разные поля одной задачи — без диалога', async () => {
        const { a, b } = world();
        edit(a, 'tasks/TASK-0147.md', 'status: todo', 'status: in-progress');
        edit(b, 'tasks/TASK-0147.md', 'assignee: alexey-k', 'assignee: maria-smirnova');
        edit(b, 'tasks/TASK-0147.md', 'Если заказчик', 'Если заказчик сам');
        expect(await runSync(a, options)).toMatchObject({ kind: 'synced', pushed: true });
        expect(await runSync(b, options)).toEqual({ kind: 'synced', commits: 1, pushed: true });
        expect(await runSync(a, options)).toMatchObject({ kind: 'synced' });
        for (const git of [a, b]) {
            const text = read(git, 'tasks/TASK-0147.md');
            expect(text).toContain('status: in-progress');
            expect(text).toContain('assignee: maria-smirnova');
            expect(text).toContain('Если заказчик сам');
        }
        expect(read(a, 'tasks/TASK-0147.md')).toBe(read(b, 'tasks/TASK-0147.md'));
    });

    it('нет сети — изменения в локальных коммитах, при появлении сети уходят', async () => {
        const { a, origin } = world();
        edit(a, 'tasks/TASK-0147.md', 'status: todo', 'status: in-progress');
        a.git('remote', 'set-url', 'origin', join(origin, '..', 'нет-такого.git'));
        expect(await runSync(a, options)).toEqual({ kind: 'offline', commits: 1 });
        expect(await a.status()).toMatchObject({ changed: 0, ahead: 1 });

        a.git('remote', 'set-url', 'origin', origin);
        expect(await runSync(a, options)).toEqual({ kind: 'synced', commits: 0, pushed: true });
    });

    it('новый, изменённый и удалённый файл', async () => {
        const { a, b } = world();
        rmSync(join(a.dir, 'templates/bug.md'));
        writeFileSync(join(a.dir, 'docs/notes.md'), '# Заметки\n');
        expect(await a.changes()).toEqual([
            { path: 'docs/notes.md', state: 'added' },
            { path: 'templates/bug.md', state: 'deleted' },
        ]);
        expect(await a.readHead('docs/notes.md')).toBeNull();
        expect(await a.readWork('templates/bug.md')).toBeNull();
        await runSync(a, options);
        await runSync(b, options);
        expect(read(b, 'docs/notes.md')).toBe('# Заметки\n');
        expect(b.git('ls-files', 'templates/bug.md')).toBe('');
        expect(a.git('log', '--format=%s', '-2')).toContain(
            'edit templates/bug.md'.replace('edit', 'delete'),
        );
    });
});
