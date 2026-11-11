import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { parseYaml, workspaceSchema } from '@pixo/core';
import { checkWorkspace } from '@pixo/fixtures';
import { afterAll, describe, expect, it } from 'vitest';
import { parse } from 'yaml';

import {
    createWorkspace,
    renderWorkspace,
    setupGitlab,
    validateOptions,
    writeRepository,
} from '../src';
import { main } from '../src/cli';

const dirs: string[] = [];
afterAll(() => {
    for (const dir of dirs) rmSync(dir, { recursive: true, force: true });
});
function tempDir(): string {
    const dir = mkdtempSync(join(tmpdir(), 'pixo-template-'));
    dirs.push(dir);
    return dir;
}

const OPTIONS = {
    name: 'Pixo: команда',
    admins: ['margarita-p', 'ivan-petrov'],
    today: '2026-11-04',
    prefix: 'PIXO',
};

describe('шаблон пространства', () => {
    const files = renderWorkspace(OPTIONS);

    it('все файлы на месте и проходят схемы и проверку целостности', () => {
        expect([...files.keys()].filter((p) => !p.startsWith('.gitlab/schema/'))).toEqual([
            '.aiignore',
            '.gitlab-ci.yml',
            '.gitlab/CODEOWNERS',
            '.gitlab/merge_request_templates/Default.md',
            '.gitlab/messenger.gitlab-ci.yml',
            '.gitlab/policy-check.gitlab-ci.yml',
            '.pixo/prompts/artifact-edit.md',
            '.pixo/prompts/artifact.md',
            '.pixo/prompts/ask.md',
            '.pixo/prompts/estimate.md',
            'CLAUDE.md',
            'access.yml',
            'agents/decomposition.md',
            'agents/decomposition.yml',
            'agents/digest.md',
            'agents/digest.yml',
            'agents/statuses.md',
            'agents/statuses.yml',
            'agents/triage.md',
            'agents/triage.yml',
            'docs/daily/index.md',
            'docs/index.md',
            'sprints/2026-S01.md',
            'tasks/.gitkeep',
            'templates/adr.md',
            'templates/bug.md',
            'templates/spec.md',
            'templates/task.md',
            'workspace.yml',
        ]);
        expect(checkWorkspace(files)).toEqual([]);
        const ws = parseYaml(files.get('workspace.yml') ?? '');
        expect(ws.success && workspaceSchema.parse(ws.file.data)).toMatchObject({
            name: 'Pixo: команда',
            task_prefix: 'PIXO',
            integrations: { git_host: 'gitlab' },
        });
    });

    it('админы — в access.yml и CODEOWNERS; первый спринт; .aiignore по умолчанию; JSON Schema', () => {
        expect(files.get('access.yml')).toContain(
            '  margarita-p: { role: admin }\n  ivan-petrov: { role: admin }\n',
        );
        expect(files.get('.gitlab/CODEOWNERS')).toContain('/access.yml @margarita-p @ivan-petrov');
        expect(files.get('sprints/2026-S01.md')).toMatch(
            /^---\nid: 2026-S01\nstart: 2026-11-04\nend: 2026-11-17\n/,
        );
        expect(files.get('.aiignore')).toContain('finance/**\n**/secrets/**\n**/*.key\n');
        expect(files.get('CLAUDE.md')).toContain('«Pixo: команда»');
        expect(files.has('.gitlab/schema/task.schema.json')).toBe(true);
        expect(files.get('.gitlab/policy-check.gitlab-ci.yml')).toBe(
            readFileSync(
                join(
                    import.meta.dirname,
                    '../../../actions/policy-check/policy-check.gitlab-ci.yml',
                ),
                'utf8',
            ),
        );
        const ci = parse(files.get('.gitlab-ci.yml') ?? '') as { include: { local: string }[] };
        expect(ci.include.map((i) => i.local)).toEqual([
            '.gitlab/policy-check.gitlab-ci.yml',
            '.gitlab/messenger.gitlab-ci.yml',
        ]);
        expect(renderWorkspace({ ...OPTIONS, sprintDays: 7 }).get('workspace.yml')).toContain(
            'length_days: 7',
        );
    });

    it('ошибки входа — понятным текстом', () => {
        expect(
            validateOptions({
                name: ' ',
                admins: [],
                today: 'вчера',
                prefix: 'task',
                sprintDays: 0,
            }),
        ).toEqual([
            'Нужно название пространства в одну строку',
            'Префикс задач — латинские заглавные и цифры: TASK, PIXO',
            'Нужен хотя бы один админ',
            'Дата — ГГГГ-ММ-ДД',
            'Длина спринта — целое число дней',
        ]);
        expect(validateOptions({ name: 'X', admins: ['не логин'], today: '2026-01-01' })).toEqual([
            'Логин «не логин» не похож на логин GitLab',
        ]);
        expect(() => renderWorkspace({ name: '', admins: [], today: '' })).toThrow(
            /Нужно название/,
        );
    });

    it('policy-check работает в новом репозитории: собранный файл, правила из access.yml', async () => {
        const dir = tempDir();
        writeRepository(dir, await createWorkspace(OPTIONS));
        const git = (...args: string[]) =>
            execFileSync('git', args, { cwd: dir, encoding: 'utf8' });
        const base = git('rev-parse', 'HEAD').trim();
        writeFileSync(
            join(dir, 'workspace.yml'),
            readFileSync(join(dir, 'workspace.yml'), 'utf8').replace(
                'capacity_sp: 20',
                'capacity_sp: 30',
            ),
        );
        writeFileSync(join(dir, 'docs', 'notes.md'), '---\ntitle: Заметки\n---\nТекст\n');
        git('add', '--all');
        git('-c', 'user.name=t', '-c', 'user.email=t@example.com', 'commit', '-q', '-m', 'change');
        const run = (author: string) =>
            spawnSync(
                'node',
                ['.gitlab/pixo-policy.mjs', 'check', '--base', base, '--author', author],
                { cwd: dir, encoding: 'utf8' },
            );
        const admin = run('margarita-p');
        expect(admin.status).toBe(0);
        expect(admin.stdout).toContain('| `config.write` | `workspace.yml` | 👀 на утверждение |');
        expect(admin.stdout).toContain('| `doc.create` | `docs/notes.md` | ✅ можно |');
        expect(run('stranger').status).toBe(1);
    }, 60_000);
});

interface Call {
    method: string;
    path: string;
    body: Record<string, unknown> | null;
}

/** Поддельный GitLab: ответы по «метод путь», остальное — 200 {}. */
function fakeGitlab(responses: Record<string, { status: number; body?: unknown }>, calls: Call[]) {
    return (
        url: string,
        init: { method: string; headers: Record<string, string>; body?: string },
    ) => {
        const path = url.replace('https://gitlab.example/api/v4', '');
        calls.push({
            method: init.method,
            path,
            body: init.body ? (JSON.parse(init.body) as Record<string, unknown>) : null,
        });
        expect(init.headers['PRIVATE-TOKEN']).toBe('glpat-human');
        const answer = responses[`${init.method} ${path}`] ?? { status: 200, body: {} };
        return Promise.resolve({
            ok: answer.status < 300,
            status: answer.status,
            json: () => Promise.resolve(answer.body ?? {}),
            text: () => Promise.resolve(JSON.stringify(answer.body ?? {})),
        });
    };
}

const PROJECT = { id: 7, http_url_to_repo: 'https://gitlab.example/pixo_pro/knowledge.git' };

describe('настройка проекта в GitLab', () => {
    it('Premium: всё автоматически, первый коммит уходит в пустой проект', async () => {
        const calls: Call[] = [];
        const pushed: { remote: string; size: number }[] = [];
        const fetch = fakeGitlab(
            {
                'GET /projects/pixo_pro%2Fknowledge': { status: 200, body: PROJECT },
                'GET /projects/7/repository/tree?per_page=1': { status: 404 },
                'DELETE /projects/7/protected_branches/main': { status: 404 },
                'POST /projects/7/access_tokens': { status: 201, body: { token: 'glpat-bot' } },
                'GET /users?username=margarita-p': { status: 200, body: [{ id: 11 }] },
                'GET /users?username=ivan-petrov': { status: 200, body: [{ id: 12 }] },
                'POST /projects/7/members': { status: 409 },
            },
            calls,
        );
        const steps = await setupGitlab({
            url: 'https://gitlab.example/',
            project: 'pixo_pro/knowledge',
            token: 'glpat-human',
            files: renderWorkspace(OPTIONS),
            admins: OPTIONS.admins,
            today: OPTIONS.today,
            fetch,
            push: (files, remote) => pushed.push({ remote, size: files.size }),
        });
        expect(steps.map((s) => [s.step, s.status])).toEqual([
            ['Проект', 'skipped'],
            ['Файлы пространства', 'done'],
            ['Ветка main', 'done'],
            ['Настройки MR', 'done'],
            ['Метка needs-review', 'done'],
            ['Токен бота', 'done'],
            ['Переменная PIXO_BOT_TOKEN', 'done'],
            ['Участник margarita-p', 'skipped'],
            ['Участник ivan-petrov', 'skipped'],
        ]);
        expect(pushed[0]?.remote).toBe(
            'https://oauth2:glpat-human@gitlab.example/pixo_pro/knowledge.git',
        );
        const protect = calls.find(
            (c) => c.method === 'POST' && c.path === '/projects/7/protected_branches',
        );
        expect(protect?.body).toEqual({
            name: 'main',
            push_access_level: 30,
            merge_access_level: 40,
            allow_force_push: false,
            code_owner_approval_required: true,
        });
        expect(calls.find((c) => c.path === '/projects/7/variables')?.body).toEqual({
            key: 'PIXO_BOT_TOKEN',
            value: 'glpat-bot',
            masked: true,
            protected: true,
        });
        expect(calls.find((c) => c.path === '/projects/7/access_tokens')?.body).toMatchObject({
            expires_at: '2027-11-03',
        });
    });

    it('Free: без code owners и токенов проекта — шаги «руками» с подсказкой; создание проекта', async () => {
        const calls: Call[] = [];
        const fetch = fakeGitlab(
            {
                'GET /projects/pixo_pro%2Fknowledge': { status: 404 },
                'GET /namespaces/pixo_pro': { status: 200, body: { id: 3 } },
                'POST /projects': { status: 201, body: PROJECT },
                'GET /projects/7/repository/tree?per_page=1': { status: 200, body: [] },
                'POST /projects/7/protected_branches': {
                    status: 400,
                    body: { message: 'code_owner_approval_required' },
                },
                'POST /projects/7/labels': { status: 409 },
                'POST /projects/7/access_tokens': { status: 404 },
                'GET /users?username=margarita-p': { status: 200, body: [] },
            },
            calls,
        );
        let attempt = 0;
        const steps = await setupGitlab({
            url: 'https://gitlab.example',
            project: 'pixo_pro/knowledge',
            token: 'glpat-human',
            files: renderWorkspace({ ...OPTIONS, admins: ['margarita-p'] }),
            admins: ['margarita-p'],
            today: OPTIONS.today,
            create: true,
            fetch: (url, init) => {
                // Вторая попытка защиты ветки (без code owners) проходит.
                if (init.method === 'POST' && url.endsWith('/protected_branches') && attempt++ > 0)
                    return Promise.resolve({
                        ok: true,
                        status: 201,
                        json: () => Promise.resolve({}),
                        text: () => Promise.resolve(''),
                    });
                return fetch(url, init);
            },
            push: () => {},
        });
        expect(steps.map((s) => [s.step, s.status])).toEqual([
            ['Проект', 'done'],
            ['Файлы пространства', 'done'],
            ['Ветка main', 'manual'],
            ['Настройки MR', 'done'],
            ['Метка needs-review', 'skipped'],
            ['Токен бота', 'manual'],
            ['Участник margarita-p', 'manual'],
        ]);
        expect(
            calls.find((c) => c.method === 'POST' && c.path === '/projects')?.body,
        ).toMatchObject({
            name: 'knowledge',
            namespace_id: 3,
            visibility: 'private',
        });
    });

    it('в непустой проект шаблон не ставится; переменная обновляется, если уже есть', async () => {
        const nonEmpty = fakeGitlab(
            {
                'GET /projects/pixo_pro%2Fknowledge': { status: 200, body: PROJECT },
                'GET /projects/7/repository/tree?per_page=1': {
                    status: 200,
                    body: [{ name: 'README.md' }],
                },
            },
            [],
        );
        const base = {
            url: 'https://gitlab.example',
            project: 'pixo_pro/knowledge',
            token: 'glpat-human',
            files: new Map(),
            admins: [],
            today: '2026-11-04',
            push: () => {},
        };
        await expect(setupGitlab({ ...base, fetch: nonEmpty })).rejects.toThrow('уже есть файлы');
        const missing = fakeGitlab({ 'GET /projects/pixo_pro%2Fknowledge': { status: 404 } }, []);
        await expect(setupGitlab({ ...base, fetch: missing })).rejects.toThrow('GitLab 404');

        const calls: Call[] = [];
        const existingVar = fakeGitlab(
            {
                'GET /projects/pixo_pro%2Fknowledge': { status: 200, body: PROJECT },
                'GET /projects/7/repository/tree?per_page=1': { status: 404 },
                'POST /projects/7/variables': { status: 400 },
            },
            calls,
        );
        const steps = await setupGitlab({ ...base, fetch: existingVar, botToken: 'glpat-given' });
        expect(steps.find((s) => s.step === 'Токен бота')?.note).toBe('передан в --bot-token');
        expect(
            calls.find(
                (c) => c.method === 'PUT' && c.path === '/projects/7/variables/PIXO_BOT_TOKEN',
            )?.body,
        ).toMatchObject({ value: 'glpat-given' });
    });
});

describe('CLI pixo-workspace', () => {
    it('критерий: новое пространство из шаблона — быстрее 5 минут (create и gitlab)', async () => {
        const started = Date.now();
        const lines: string[] = [];
        const dir = join(tempDir(), 'space');
        const args = ['--name', 'Pixo', '--admin', 'margarita-p'];
        expect(
            await main(
                ['create', '--dir', dir, ...args],
                {},
                { log: (l) => lines.push(l), today: '2026-11-04' },
            ),
        ).toBe(0);
        expect(lines.at(-1)).toMatch(/^Готово: \d+ файлов в /);
        expect(
            execFileSync('git', ['log', '--format=%s'], { cwd: dir, encoding: 'utf8' }).trim(),
        ).toBe('Пространство из шаблона Pixo Workspace');

        // GitLab: настоящий push первого коммита — в bare-репозиторий вместо хостинга.
        const origin = join(tempDir(), 'origin.git');
        execFileSync('git', ['init', '--quiet', '--bare', '--initial-branch=main', origin]);
        const fetch = fakeGitlab(
            {
                'GET /projects/pixo_pro%2Fknowledge': { status: 200, body: PROJECT },
                'GET /projects/7/repository/tree?per_page=1': { status: 404 },
                'GET /users?username=margarita-p': { status: 200, body: [{ id: 11 }] },
            },
            [],
        );
        const { writeRepository: write } = await import('../src/create');
        const push = (files: Map<string, string>) => {
            const work = join(tempDir(), 'push');
            write(work, files);
            execFileSync('git', ['push', '--quiet', origin, 'main:main'], { cwd: work });
        };
        lines.length = 0;
        const code = await main(
            [
                'gitlab',
                '--project',
                'pixo_pro/knowledge',
                '--url',
                'https://gitlab.example',
                '--bot-token',
                'glpat-bot',
                ...args,
            ],
            { GITLAB_TOKEN: 'glpat-human' },
            { log: (l) => lines.push(l), today: '2026-11-04', fetch, push },
        );
        expect(code).toBe(0);
        expect(lines[0]).toBe('· Проект: pixo_pro/knowledge уже есть');
        expect(
            execFileSync('git', ['show', 'main:workspace.yml'], { cwd: origin, encoding: 'utf8' }),
        ).toContain('name: Pixo');
        expect(
            execFileSync('git', ['cat-file', '-e', 'main:.gitlab/pixo-policy.mjs'], {
                cwd: origin,
            }).toString(),
        ).toBe('');
        const elapsed = Date.now() - started;
        console.log(`Пространство из шаблона: ${Math.round(elapsed / 1000)} с`);
        expect(elapsed).toBeLessThan(5 * 60_000);
    }, 120_000);

    it('ошибки и подсказка', async () => {
        const lines: string[] = [];
        const log = (l: string) => lines.push(l);
        expect(await main([], {}, { log })).toBe(0);
        expect(lines[0]).toMatch(/^pixo-workspace — новое пространство/);
        expect(await main(['непонятно'], {}, { log })).toBe(2);
        expect(await main(['create', '--name', 'X'], {}, { log })).toBe(2);
        expect(lines.at(-1)).toBe('Нужен хотя бы один админ');
        expect(await main(['create', '--name', 'X', '--admin', 'a'], {}, { log })).toBe(2);
        expect(lines.at(-1)).toBe('Нужна папка: --dir');
        expect(await main(['gitlab', '--name', 'X', '--admin', 'a'], {}, { log })).toBe(2);
        expect(lines.at(-1)).toBe('Нужны --project и переменная GITLAB_TOKEN');
        const failing = fakeGitlab(
            { 'GET /projects/a%2Fb': { status: 500, body: { message: 'oauth2:glpat-human@x' } } },
            [],
        );
        expect(
            await main(
                [
                    'gitlab',
                    '--project',
                    'a/b',
                    '--url',
                    'https://gitlab.example',
                    '--name',
                    'X',
                    '--admin',
                    'a',
                    '--prefix',
                    'PX',
                    '--sprint-days',
                    '7',
                ],
                { GITLAB_TOKEN: 'glpat-human' },
                { log, fetch: failing },
            ),
        ).toBe(1);
        expect(lines.at(-1)).toMatch(/^Ошибка: GitLab 500/);
        expect(lines.at(-1)).not.toContain('glpat-human@');
        const manual = fakeGitlab(
            {
                'GET /projects/a%2Fb': { status: 200, body: PROJECT },
                'GET /projects/7/repository/tree?per_page=1': { status: 404 },
                'POST /projects/7/access_tokens': { status: 403 },
                'GET /users?username=a': { status: 200, body: [{ id: 1 }] },
            },
            [],
        );
        expect(
            await main(
                [
                    'gitlab',
                    '--project',
                    'a/b',
                    '--url',
                    'https://gitlab.example',
                    '--name',
                    'X',
                    '--admin',
                    'a',
                ],
                { GITLAB_TOKEN: 'glpat-human' },
                { log, fetch: manual, push: () => {} },
            ),
        ).toBe(3);
        expect(lines.some((l) => l.startsWith('! Токен бота'))).toBe(true);
    }, 60_000);
});
