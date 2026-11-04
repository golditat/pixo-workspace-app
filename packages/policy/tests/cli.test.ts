import { execFileSync, spawnSync } from 'node:child_process';
import { readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { createDemoRepo } from '@pixo/fixtures';
import { afterAll, describe, expect, it } from 'vitest';

import { bundle } from '../scripts/bundle';
import { main } from '../src/cli';
import { admins, membersOf } from '../src/node';

const dirs: string[] = [];
afterAll(() => {
    for (const dir of dirs) rmSync(dir, { recursive: true, force: true });
});

function repo() {
    const demo = createDemoRepo();
    dirs.push(join(demo.work, '..'));
    const git = (...args: string[]) =>
        execFileSync('git', args, { cwd: demo.work, encoding: 'utf8' });
    git('push', '-q', 'origin', 'main');
    const change = (path: string, from: string, to: string) => {
        const file = join(demo.work, path);
        writeFileSync(file, readFileSync(file, 'utf8').replace(from, to));
    };
    const commit = (message: string) => {
        git('add', '--all');
        git('-c', 'user.name=t', '-c', 'user.email=t@example.com', 'commit', '-q', '-m', message);
        return git('rev-parse', 'HEAD').trim();
    };
    return { ...demo, git, change, commit };
}

interface Call {
    method: string;
    url: string;
    body: Record<string, unknown> | null;
}

function fakeFetch(calls: Call[]) {
    return (
        url: string,
        init: { method: string; headers: Record<string, string>; body?: string },
    ) => {
        calls.push({
            method: init.method,
            url,
            body: init.body ? (JSON.parse(init.body) as Record<string, unknown>) : null,
        });
        expect(init.headers['PRIVATE-TOKEN']).toBe('bot-token');
        return Promise.resolve({
            ok: true,
            status: 200,
            json: () =>
                Promise.resolve({ web_url: 'https://gitlab.example/pixo/data/-/merge_requests/9' }),
            text: () => Promise.resolve(''),
        });
    };
}

const ENV = {
    CI_API_V4_URL: 'https://gitlab.example/api/v4',
    CI_PROJECT_ID: '42',
    CI_PROJECT_PATH: 'pixo/data',
    CI_SERVER_HOST: 'gitlab.example',
    CI_DEFAULT_BRANCH: 'main',
    PIXO_BOT_TOKEN: 'bot-token',
};

describe('CLI pixo-policy', () => {
    it('check: таблица, JSON и код выхода', async () => {
        const r = repo();
        const before = r.git('rev-parse', 'HEAD').trim();
        r.change('tasks/TASK-0147.md', 'status: todo', 'status: in-progress');
        r.commit('status');
        const lines: string[] = [];
        expect(
            await main(
                ['check', '--base', before, '--author', 'alexey-k'],
                {},
                { log: (l) => lines.push(l), cwd: r.work },
            ),
        ).toBe(0);
        expect(lines[0]).toContain('policy-check: ✅ можно');
        lines.length = 0;
        expect(
            await main(
                ['check', '--base', before, '--json'],
                { GITLAB_USER_LOGIN: 'stranger' },
                { log: (l) => lines.push(l), cwd: r.work },
            ),
        ).toBe(1);
        expect(JSON.parse(lines[0] ?? '{}')).toMatchObject({
            decision: 'deny',
            author: 'stranger',
        });
        expect(await main(['check'], {}, { log: () => {}, cwd: r.work })).toBe(2);
        expect(await main([], {}, { log: () => {}, cwd: r.work })).toBe(0);
        expect(await main(['непонятно'], {}, { log: () => {}, cwd: r.work })).toBe(2);
        expect(await main(['gitlab-mr'], {}, { log: (l) => lines.push(l), cwd: r.work })).toBe(2);
        expect(lines.at(-1)).toMatch(/^policy-check: Нет переменных: CI_API_V4_URL/);
    });

    it('gitlab-mr: комментарий с таблицей, метка needs-review, закрытие при запрете', async () => {
        const r = repo();
        const base = r.git('rev-parse', 'HEAD').trim();
        r.change('tasks/TASK-0147.md', 'reach: 180', 'reach: 200');
        const head = r.commit('score');
        const calls: Call[] = [];
        const env = {
            ...ENV,
            CI_MERGE_REQUEST_IID: '7',
            CI_MERGE_REQUEST_DIFF_BASE_SHA: base,
            CI_COMMIT_SHA: head,
            GITLAB_USER_LOGIN: 'alexey-k',
        };
        expect(
            await main(['gitlab-mr'], env, {
                log: () => {},
                fetch: fakeFetch(calls) as unknown as typeof fetch,
                cwd: r.work,
            }),
        ).toBe(0);
        expect(calls.map((c) => [c.method, c.url.replace(ENV.CI_API_V4_URL, '')])).toEqual([
            ['POST', '/projects/42/merge_requests/7/notes'],
            ['PUT', '/projects/42/merge_requests/7'],
        ]);
        expect(String(calls[0]?.body?.body)).toContain('`task.update.score`');
        expect(calls[1]?.body).toEqual({ add_labels: 'needs-review' });

        const denied: Call[] = [];
        expect(
            await main(
                ['gitlab-mr'],
                { ...env, GITLAB_USER_LOGIN: 'stranger' },
                { log: () => {}, fetch: fakeFetch(denied) as unknown as typeof fetch, cwd: r.work },
            ),
        ).toBe(1);
        expect(denied.at(-1)?.body).toEqual({ state_event: 'close' });
    });

    it('gitlab-push: нарушение в main — ветка с откатом, MR, админы упомянуты', async () => {
        const r = repo();
        const before = r.git('rev-parse', 'HEAD').trim();
        r.change('tasks/TASK-0147.md', 'status: todo', 'status: in-progress');
        r.change('workspace.yml', 'name: Pixo', 'name: Взлом');
        writeFileSync(
            join(r.work, 'docs', 'adr', 'ADR-999-new.md'),
            '---\ntitle: ADR-999\n---\nНовое\n',
        );
        const head = r.commit('обход');
        const calls: Call[] = [];
        const lines: string[] = [];
        const code = await main(
            ['gitlab-push'],
            {
                ...ENV,
                CI_COMMIT_BEFORE_SHA: before,
                CI_COMMIT_SHA: head,
                GITLAB_USER_LOGIN: 'alexey-k',
                PIXO_PUSH_URL: r.origin,
            },
            {
                log: (l) => lines.push(l),
                fetch: fakeFetch(calls) as unknown as typeof fetch,
                cwd: r.work,
            },
        );
        expect(code).toBe(1);
        const branch = `policy/revert-${head.slice(0, 8)}`;
        const show = (path: string) =>
            execFileSync('git', ['show', `${branch}:${path}`], { cwd: r.origin, encoding: 'utf8' });
        expect(show('workspace.yml')).toContain('name: Pixo\n');
        expect(show('tasks/TASK-0147.md')).toContain('status: in-progress');
        expect(
            spawnSync('git', ['cat-file', '-e', `${branch}:docs/adr/ADR-999-new.md`], {
                cwd: r.origin,
            }).status,
        ).not.toBe(0);
        expect(calls[0]?.body).toMatchObject({
            source_branch: branch,
            target_branch: 'main',
            remove_source_branch: true,
        });
        expect(String(calls[0]?.body?.description)).toMatch(
            /^@margarita-p — push в main обошёл правила доступа/,
        );
        expect(lines.at(-1)).toBe(
            'MR с откатом: https://gitlab.example/pixo/data/-/merge_requests/9',
        );

        const clean = await main(
            ['gitlab-push'],
            {
                ...ENV,
                CI_COMMIT_BEFORE_SHA: '0000000000000000000000000000000000000000',
                CI_COMMIT_SHA: head,
            },
            { log: () => {}, fetch: fakeFetch([]) as unknown as typeof fetch, cwd: r.work },
        );
        expect(clean).toBe(0);
    });

    it('gitlab-push без нарушений — ничего не открывает; ошибка API — код 2', async () => {
        const r = repo();
        const before = r.git('rev-parse', 'HEAD').trim();
        r.change('tasks/TASK-0147.md', 'status: todo', 'status: in-progress');
        const head = r.commit('ok');
        const calls: Call[] = [];
        const env = {
            ...ENV,
            CI_COMMIT_BEFORE_SHA: before,
            CI_COMMIT_SHA: head,
            GITLAB_USER_LOGIN: 'alexey-k',
        };
        expect(
            await main(['gitlab-push'], env, {
                log: () => {},
                fetch: fakeFetch(calls) as unknown as typeof fetch,
                cwd: r.work,
            }),
        ).toBe(0);
        expect(calls).toEqual([]);
        const failing = () =>
            Promise.resolve({
                ok: false,
                status: 403,
                json: () => Promise.resolve({}),
                text: () => Promise.resolve('forbidden'),
            });
        const lines: string[] = [];
        const mrEnv = {
            ...ENV,
            CI_MERGE_REQUEST_IID: '1',
            CI_MERGE_REQUEST_DIFF_BASE_SHA: before,
            CI_COMMIT_SHA: head,
            GITLAB_USER_LOGIN: 'alexey-k',
        };
        expect(
            await main(['gitlab-mr'], mrEnv, {
                log: (l) => lines.push(l),
                fetch: failing as unknown as typeof fetch,
                cwd: r.work,
            }),
        ).toBe(2);
        expect(lines.at(-1)).toMatch(/403 forbidden/);
    });

    it('собранный файл работает в репозитории без node_modules', async () => {
        const r = repo();
        const before = r.git('rev-parse', 'HEAD').trim();
        r.change('tasks/TASK-0147.md', 'reach: 180', 'reach: 200');
        r.commit('score');
        const file = await bundle(join(tmpdir(), `pixo-policy-${Date.now()}.mjs`));
        dirs.push(file);
        const run = spawnSync('node', [file, 'check', '--base', before, '--author', 'alexey-k'], {
            cwd: r.work,
            encoding: 'utf8',
        });
        expect(run.status).toBe(0);
        expect(run.stdout).toContain('👀 на утверждение');
    }, 60_000);

    it('админы и участники из access.yml', () => {
        expect(admins(null)).toEqual([]);
        expect(
            admins({
                members: { b: { role: 'admin' }, a: { role: 'admin' }, c: { role: 'lead' } },
            }),
        ).toEqual(['a', 'b']);
        expect(membersOf('members:\n  a: { role: admin }\n')).toEqual(['a']);
        expect(membersOf(null)).toEqual([]);
    });
});

describe('шаблон GitLab CI', () => {
    it('MR и push в main; скрипт и правила — из целевой ветки', async () => {
        const { parse } = await import('yaml');
        const text = readFileSync(
            join(import.meta.dirname, '../../../actions/policy-check/policy-check.gitlab-ci.yml'),
            'utf8',
        );
        const ci = parse(text) as Record<
            string,
            {
                rules?: { if: string }[];
                script?: string[];
                before_script?: string[];
                extends?: string;
            }
        >;
        expect(ci['policy-check:mr']?.rules?.[0]?.if).toBe(
            '$CI_PIPELINE_SOURCE == "merge_request_event"',
        );
        expect(ci['policy-check:mr']?.script).toEqual(['node /tmp/pixo-policy.mjs gitlab-mr']);
        expect(ci['policy-check:main']?.script).toEqual(['node /tmp/pixo-policy.mjs gitlab-push']);
        expect(ci['.pixo-policy']?.before_script).toContain(
            'git show "origin/$CI_DEFAULT_BRANCH:.gitlab/pixo-policy.mjs" > /tmp/pixo-policy.mjs',
        );
    });
});
