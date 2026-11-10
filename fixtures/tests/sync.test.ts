import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import {
    createComment,
    createDraftTask,
    DEFAULT_STATUSES,
    describeBulk,
    describeMove,
    planBulk,
    planLinkRewrite,
    planMove,
    runSync,
} from '@pixo/core';
import { afterAll, describe, expect, it } from 'vitest';

import { checkWorkspace, CliGit, createDemoRepo, readWorkspace } from '../src';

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

        // Заодно офлайн-черновик из workspace-demo получает следующий номер после TASK-0163.
        expect(await runSync(a, options)).toEqual({
            kind: 'synced',
            commits: 3,
            pushed: true,
            numbered: [{ draft: 'tasks/_drafts/01JBV4Q8R6KX2M9T3W5Y7Z0A1C.md', id: 'TASK-0164' }],
        });
        const log = a.git('log', '--format=%s%n%b---', '-4', 'origin/main');
        expect(log).toContain('task(TASK-0147): status todo → in-progress');
        expect(log).toContain('docs: edit payouts/sbp-spec');
        expect(log).toContain('comment(TASK-0147)');
        expect(log).toContain('task(TASK-0164): create');
        expect(log.match(/Workspace-Client: desktop\/0\.1\.0/g)).toHaveLength(4);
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
        expect(await runSync(a, options)).toMatchObject({
            kind: 'synced',
            commits: 0,
            pushed: true,
        });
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

describe('номера задач и офлайн-черновики (P-09)', () => {
    /** Убрать черновик workspace-demo, чтобы считать только свои. */
    async function withoutDemoDraft(git: CliGit): Promise<void> {
        await git.writeWork('tasks/_drafts/01JBV4Q8R6KX2M9T3W5Y7Z0A1C.md', null);
        await runSync(git, options);
    }

    function draft(git: CliGit, title: string, now: number): string {
        const created = createDraftTask(
            { title, type: 'feature', status: 'backlog', createdBy: 'alexey-k' },
            now,
            () => 0.5,
        );
        mkdirSync(join(git.dir, 'tasks/_drafts'), { recursive: true });
        writeFileSync(join(git.dir, created.path), created.text);
        return created.path;
    }

    it('критерий: два черновика с разных клиентов получают разные номера', async () => {
        const { a, b } = world();
        await withoutDemoDraft(a);
        await runSync(b, options);
        // Оба офлайн: черновики только в локальных коммитах.
        const draftA = draft(a, 'Чек в письме', Date.UTC(2026, 10, 4, 9));
        const draftB = draft(b, 'Чек в приложении', Date.UTC(2026, 10, 4, 10));
        expect(await runSync(a, options)).toMatchObject({
            kind: 'synced',
            numbered: [{ draft: draftA, id: 'TASK-0164' }],
        });
        expect(await runSync(b, options)).toMatchObject({
            kind: 'synced',
            numbered: [{ draft: draftB, id: 'TASK-0165' }],
        });
        await runSync(a, options);
        for (const git of [a, b]) {
            expect(read(git, 'tasks/TASK-0164.md')).toContain('title: Чек в письме');
            expect(read(git, 'tasks/TASK-0164.md')).toContain('id: TASK-0164');
            expect(read(git, 'tasks/TASK-0165.md')).toContain('title: Чек в приложении');
            expect(await git.list('tasks/_drafts')).toEqual([]);
        }
        expect(a.git('log', '--format=%s', '-1', '--', 'tasks/TASK-0165.md')).toBe(
            'task(TASK-0165): create',
        );
    });

    it('гонка: номер заняли между нумерацией и push — следующий номер и уведомление', async () => {
        const { a, b } = world();
        await withoutDemoDraft(a);
        await runSync(b, options);
        const draftA = draft(a, 'От клиента A', Date.UTC(2026, 10, 4, 9));
        const draftB = draft(b, 'От клиента B', Date.UTC(2026, 10, 4, 10));
        const realPush = b.push.bind(b);
        let raced = false;
        b.push = async () => {
            if (!raced) {
                raced = true;
                // B уже назначил TASK-0164 у себя, а A успел отправить свою TASK-0164.
                await runSync(a, options);
            }
            return realPush();
        };
        const result = await runSync(b, options);
        expect(result).toMatchObject({
            kind: 'synced',
            pushed: true,
            numbered: [{ draft: draftB, id: 'TASK-0165' }],
            renumbered: [{ draft: draftB, from: 'TASK-0164', to: 'TASK-0165' }],
        });
        expect(read(b, 'tasks/TASK-0164.md')).toContain('От клиента A');
        expect(read(b, 'tasks/TASK-0165.md')).toContain('От клиента B');
        expect(draftA).not.toBe(draftB);
    });

    it('ссылки [[draft:…]] переписываются на номер во всех файлах', async () => {
        const { a } = world();
        await withoutDemoDraft(a);
        const path = draft(a, 'Связанная', Date.UTC(2026, 10, 4, 9));
        const ulid = path.slice('tasks/_drafts/'.length, -3);
        edit(
            a,
            'docs/payouts/sbp-spec.md',
            'Реализация — [[TASK-0142]]',
            `Реализация — [[TASK-0142]], см. [[draft:${ulid}]]`,
        );
        edit(
            a,
            'tasks/TASK-0142.md',
            'Детали — в [[sbp-spec]].',
            `Детали — в [[sbp-spec]]. Повторы — [[draft:${ulid}|задача]].`,
        );
        await runSync(a, options);
        expect(read(a, 'docs/payouts/sbp-spec.md')).toContain('см. [[TASK-0164]]');
        expect(read(a, 'tasks/TASK-0142.md')).toContain('Повторы — [[TASK-0164|задача]].');
        // git grep без совпадений завершается с ошибкой — значит, ссылок на черновик не осталось.
        expect(() => a.git('grep', '-q', '-F', '[[draft:')).toThrow();
    });

    it('без сети черновик остаётся черновиком', async () => {
        const { a, origin } = world();
        a.git('remote', 'set-url', 'origin', join(origin, '..', 'нет.git'));
        expect(await runSync(a, options)).toMatchObject({ kind: 'offline' });
        expect(await a.list('tasks/_drafts')).toEqual([
            'tasks/_drafts/01JBV4Q8R6KX2M9T3W5Y7Z0A1C.md',
        ]);
    });
});

describe('перепись ссылок при переименовании (P-12)', () => {
    it('критерий: документ с 40 входящими ссылками — переименование = 1 коммит, 0 битых', async () => {
        const { a } = world();
        // 40 заметок со ссылками на «СБП — спецификацию» в разных видах.
        const styles = [
            '[[sbp-spec]]',
            '[[sbp-spec#Поток выплаты]]',
            '[[sbp-spec|спека]]',
            '[[payouts/sbp-spec]]',
            '![[sbp-spec]]',
        ];
        for (let i = 0; i < 40; i += 1) {
            await a.writeWork(
                `docs/notes/note-${String(i).padStart(2, '0')}.md`,
                `# Заметка ${i}\n\nСм. ${styles[i % styles.length]}.\n`,
            );
        }
        await runSync(a, options);
        const before = Number(a.git('rev-list', '--count', 'HEAD'));

        // Переименование, как его делает приложение: перенос, перепись ссылок, одна группа.
        const files = new Map<string, string>();
        for (const path of await a.list(''))
            if (path.endsWith('.md')) files.set(path, (await a.readWork(path)) ?? '');
        const from = 'docs/payouts/sbp-spec.md';
        const to = 'docs/payouts/vyplaty-po-sbp.md';
        const moves = planMove(from, to, await a.list(''));
        const rewrite = planLinkRewrite(moves, files, await a.list(''));
        await a.writeWork(to, files.get(from) ?? '');
        await a.writeWork(from, null);
        for (const [path, text] of rewrite.texts) await a.writeWork(path, text);
        const result = await runSync(a, {
            ...options,
            groups: [
                {
                    paths: [...moves.flat(), ...rewrite.texts.keys()],
                    summary: describeMove(from, to),
                },
            ],
        });

        expect(result).toMatchObject({ kind: 'synced', commits: 1, pushed: true });
        expect(Number(a.git('rev-list', '--count', 'HEAD')) - before).toBe(1);
        expect(a.git('log', '-1', '--format=%s')).toBe(
            'docs: rename payouts/sbp-spec → payouts/vyplaty-po-sbp',
        );
        // 40 заметок + документы и задачи демо со ссылками на спецификацию.
        expect(rewrite.texts.size).toBeGreaterThanOrEqual(40);
        const changed = a
            .git('show', '--no-renames', '--name-only', '--format=', 'HEAD')
            .split('\n')
            .filter(Boolean);
        expect(changed).toEqual(
            expect.arrayContaining([from, to, 'docs/notes/note-00.md', 'docs/notes/note-39.md']),
        );

        const after = readWorkspace(a.dir);
        expect(checkWorkspace(after).filter((issue) => issue.message.includes('ссылка'))).toEqual(
            [],
        );
        expect(read(a, 'docs/notes/note-01.md')).toContain('[[vyplaty-po-sbp#Поток выплаты]]');
        expect(read(a, 'docs/notes/note-03.md')).toContain('[[payouts/vyplaty-po-sbp]]');
    });
});

describe('комментарии файлами (P-15)', () => {
    it('критерий: два одновременных комментария к одной задаче — без конфликта', async () => {
        const { a, b } = world();
        // Одна и та же секунда, два автора: файлы разные, git сливает их без конфликта.
        const now = Date.parse('2026-11-04T09:00:00Z');
        const write = (git: CliGit, author: string, body: string, replyTo?: string) => {
            const comment = createComment({ target: 'TASK-0142', author, body, replyTo }, now);
            mkdirSync(join(git.dir, 'comments/TASK-0142'), { recursive: true });
            writeFileSync(join(git.dir, comment.path), comment.text);
            return comment.path;
        };
        const fromA = write(a, 'maria-smirnova', 'Беру повторы на себя, @ivan-petrov');
        const fromB = write(b, 'ivan-petrov', 'Ок', '20261028T134000Z-maria-smirnova');
        expect(await runSync(a, options)).toMatchObject({ kind: 'synced', pushed: true });
        expect(await runSync(b, options)).toMatchObject({ kind: 'synced', pushed: true });
        expect(await runSync(a, options)).toMatchObject({ kind: 'synced', pushed: false });
        for (const git of [a, b]) {
            expect(read(git, fromA)).toContain('Беру повторы на себя');
            expect(read(git, fromB)).toContain('reply_to: 20261028T134000Z-maria-smirnova');
        }
        expect(a.git('log', '--format=%s', '-3', 'origin/main')).toContain('comment(TASK-0142)');
        expect(
            checkWorkspace(readWorkspace(a.dir)).filter((i) => i.path.startsWith('comments/')),
        ).toEqual([]);
    });
});

describe('массовые изменения в списке (P-17)', () => {
    it('критерий: массовое изменение = 1 коммит', async () => {
        const { a } = world();
        await runSync(a, options);
        const before = Number(a.git('rev-list', '--count', 'HEAD'));
        const files = new Map<string, string>();
        for (const path of await a.list('tasks'))
            if (path.endsWith('.md')) files.set(path, (await a.readWork(path)) ?? '');
        const selected = ['tasks/TASK-0147.md', 'tasks/TASK-0151.md', 'tasks/TASK-0155.md'];
        const action = { kind: 'set', field: 'assignee', value: 'ivan-petrov' } as const;
        const plan = planBulk(files, selected, action, { statuses: DEFAULT_STATUSES });
        for (const [path, text] of plan.texts) await a.writeWork(path, text);
        const result = await runSync(a, {
            ...options,
            groups: [
                { paths: [...plan.texts.keys()], summary: describeBulk(action, plan.texts.size) },
            ],
        });
        expect(result).toMatchObject({ kind: 'synced', commits: 1, pushed: true });
        expect(Number(a.git('rev-list', '--count', 'HEAD')) - before).toBe(1);
        expect(a.git('log', '-1', '--format=%s')).toBe('tasks: set assignee ivan-petrov (3)');
        const changed = a.git('show', '--name-only', '--format=', 'HEAD').trim().split('\n').sort();
        expect(changed).toEqual(selected);
        for (const path of selected) expect(read(a, path)).toContain('assignee: ivan-petrov');
    });
});
