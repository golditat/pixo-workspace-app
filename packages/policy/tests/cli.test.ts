import { execFileSync, spawnSync } from 'node:child_process';
import { readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { createDemoRepo } from '@pixo/fixtures';
import { afterAll, describe, expect, it } from 'vitest';

import { bundle } from '../scripts/bundle';
import { main } from '../src/cli';
import { admins, isBotLogin, membersOf } from '../src/node';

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
                Promise.resolve(
                    url.includes('/users?username=')
                        ? url.endsWith('=nobody')
                            ? []
                            : [{ id: url.length }]
                        : { web_url: 'https://gitlab.example/pixo/data/-/merge_requests/9' },
                ),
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
            ['GET', '/users?username=ivan-petrov'],
            ['PUT', '/projects/42/merge_requests/7'],
        ]);
        expect(String(calls[0]?.body?.body)).toContain('`task.update.score`');
        expect(calls[2]?.body).toMatchObject({
            add_labels: 'needs-review',
            reviewer_ids: [expect.any(Number)],
        });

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

    const BOT = 'project_42_bot_1a2b';
    const botCommit = (r: ReturnType<typeof repo>, message: string) => {
        r.git('add', '--all');
        r.git(
            '-c',
            `user.name=${BOT}`,
            '-c',
            'user.email=bot@example.com',
            'commit',
            '-q',
            '-m',
            message,
        );
        return r.git('rev-parse', 'HEAD').trim();
    };
    const run = async (
        r: ReturnType<typeof repo>,
        command: string,
        env: Record<string, string>,
        calls: Call[],
        lines: string[] = [],
    ) =>
        main(
            [command],
            { ...ENV, GITLAB_USER_LOGIN: BOT, ...env },
            {
                log: (l) => lines.push(l),
                fetch: fakeFetch(calls) as unknown as typeof fetch,
                cwd: r.work,
            },
        );

    it('MR бота: всё auto — автомёрдж; review — notify агента; без трейлера — закрыт', async () => {
        const r = repo();
        const base = r.git('rev-parse', 'HEAD').trim();
        r.change(
            'tasks/TASK-0147.md',
            'tags: [безопасная-сделка]',
            'tags: [безопасная-сделка, акт]',
        );
        const tags = botCommit(
            r,
            'triage: теги TASK-0147\n\nAgent: triage\nAgent-Run: https://ci/1',
        );
        const mr = { CI_MERGE_REQUEST_IID: '5', CI_MERGE_REQUEST_DIFF_BASE_SHA: base };

        const auto: Call[] = [];
        const lines: string[] = [];
        expect(await run(r, 'gitlab-mr', { ...mr, CI_COMMIT_SHA: tags }, auto, lines)).toBe(0);
        expect(auto.map((c) => [c.method, c.url.replace(ENV.CI_API_V4_URL, '')])).toEqual([
            ['POST', '/projects/42/merge_requests/5/notes'],
            ['PUT', '/projects/42/merge_requests/5/merge'],
        ]);
        expect(String(auto[0]?.body?.body)).toContain('agent:triage');
        expect(auto[1]?.body).toMatchObject({ auto_merge: true, squash: false });
        expect(lines.at(-1)).toMatch(/автомёрдж включён/);

        r.change('tasks/TASK-0147.md', 'epic: EPIC-007', 'epic: EPIC-008');
        const epic = botCommit(r, 'triage: эпик\n\nAgent: triage');
        const review: Call[] = [];
        expect(await run(r, 'gitlab-mr', { ...mr, CI_COMMIT_SHA: epic }, review)).toBe(0);
        expect(review.map((c) => c.url.replace(ENV.CI_API_V4_URL, ''))).toEqual([
            '/projects/42/merge_requests/5/notes',
            '/users?username=ivan-petrov',
            '/projects/42/merge_requests/5',
        ]);

        r.change('tasks/TASK-0147.md', 'estimate: 4', 'estimate: 5');
        const bare = botCommit(r, 'правка без трейлера');
        const denied: Call[] = [];
        expect(await run(r, 'gitlab-mr', { ...mr, CI_COMMIT_SHA: bare }, denied)).toBe(1);
        expect(String(denied[0]?.body?.body)).toContain('коммит бота без трейлера Agent:');
        expect(denied.at(-1)?.body).toEqual({ state_event: 'close' });

        // Тот же трейлер от человека — права человека, не агента.
        const human: Call[] = [];
        expect(
            await run(
                r,
                'gitlab-mr',
                { ...mr, CI_COMMIT_SHA: bare, GITLAB_USER_LOGIN: 'ivan-petrov' },
                human,
            ),
        ).toBe(0);
        expect(String(human[0]?.body?.body)).toContain('ivan-petrov (lead)');
        expect(human).toHaveLength(1);
    });

    it('правила — из main, даже если MR меняет конфиг агента', async () => {
        const r = repo();
        const base = r.git('rev-parse', 'HEAD').trim();
        r.change(
            'agents/triage.yml',
            'comment.create: auto',
            'comment.create: auto\n  task.update.status: auto',
        );
        botCommit(r, 'triage: себе статусы\n\nAgent: triage');
        r.change('tasks/TASK-0147.md', 'status: todo', 'status: done');
        const head = botCommit(r, 'triage: статус\n\nAgent: triage');
        const calls: Call[] = [];
        expect(
            await run(
                r,
                'gitlab-mr',
                {
                    CI_MERGE_REQUEST_IID: '6',
                    CI_MERGE_REQUEST_DIFF_BASE_SHA: base,
                    CI_COMMIT_SHA: head,
                },
                calls,
            ),
        ).toBe(1);
        const note = String(calls[0]?.body?.body);
        expect(note).toMatch(/`config.write` \| `agents\/triage.yml` \| ⛔ нельзя/);
        expect(note).toMatch(/`task.update.status` \| `tasks\/TASK-0147.md` \| ⛔ нельзя/);
    });

    it('push бота в main: merge-коммит без своих правок проходит, откат помечен трейлером', async () => {
        const r = repo();
        const before = r.git('rev-parse', 'HEAD').trim();
        r.git('checkout', '-q', '-b', 'agent/triage');
        r.change(
            'tasks/TASK-0147.md',
            'tags: [безопасная-сделка]',
            'tags: [безопасная-сделка, акт]',
        );
        botCommit(r, 'triage: теги\n\nAgent: triage');
        r.git('checkout', '-q', 'main');
        r.git(
            '-c',
            `user.name=${BOT}`,
            '-c',
            'user.email=bot@example.com',
            'merge',
            '-q',
            '--no-ff',
            '-m',
            'Merge branch agent/triage',
            'agent/triage',
        );
        const merged = r.git('rev-parse', 'HEAD').trim();
        const ok: Call[] = [];
        expect(
            await run(
                r,
                'gitlab-push',
                { CI_COMMIT_BEFORE_SHA: before, CI_COMMIT_SHA: merged },
                ok,
            ),
        ).toBe(0);
        expect(ok).toEqual([]);

        r.change('tasks/TASK-0147.md', 'status: todo', 'status: done');
        const bad = botCommit(r, 'triage: статус\n\nAgent: triage');
        const calls: Call[] = [];
        expect(
            await run(
                r,
                'gitlab-push',
                { CI_COMMIT_BEFORE_SHA: merged, CI_COMMIT_SHA: bad, PIXO_PUSH_URL: r.origin },
                calls,
            ),
        ).toBe(1);
        const message = execFileSync(
            'git',
            ['log', '-1', '--format=%B', `policy/revert-${bad.slice(0, 8)}`],
            { cwd: r.origin, encoding: 'utf8' },
        );
        expect(message).toMatch(/\n\nAgent: policy-check\n/);
    });

    it('кто бот; ревьюер без учётной записи пропускается; автомёрдж не включился', async () => {
        expect(isBotLogin(BOT, {})).toBe(true);
        expect(isBotLogin('group_7_bot', {})).toBe(true);
        expect(isBotLogin('pixo-agents', { PIXO_AGENT_BOT: 'x, pixo-agents' })).toBe(true);
        expect(isBotLogin('ivan-petrov', {})).toBe(false);
        expect(isBotLogin(undefined, {})).toBe(false);

        const r = repo();
        const base = r.git('rev-parse', 'HEAD').trim();
        r.change('agents/triage.yml', 'notify: [ivan-petrov]', 'notify: [nobody]');
        r.commit('notify');
        const main2 = r.git('rev-parse', 'HEAD').trim();
        r.change('tasks/TASK-0147.md', 'epic: EPIC-007', 'epic: EPIC-008');
        const epic = botCommit(r, 'triage: эпик\n\nAgent: triage');
        const calls: Call[] = [];
        const lines: string[] = [];
        const mr = { CI_MERGE_REQUEST_IID: '8', CI_MERGE_REQUEST_DIFF_BASE_SHA: main2 };
        expect(await run(r, 'gitlab-mr', { ...mr, CI_COMMIT_SHA: epic }, calls, lines)).toBe(0);
        expect(lines).toContain('policy-check: nobody не найден в GitLab — не назначен ревьюером');
        expect(calls.at(-1)?.body).toEqual({ add_labels: 'needs-review' });
        expect(base).not.toBe(main2);

        r.change('tasks/TASK-0147.md', 'tags: [безопасная-сделка]', 'tags: [акт]');
        const tags = botCommit(r, 'triage: теги\n\nAgent: triage');
        const failing = (url: string) =>
            Promise.resolve({
                ok: !url.endsWith('/merge'),
                status: url.endsWith('/merge') ? 405 : 200,
                json: () => Promise.resolve({}),
                text: () => Promise.resolve('not mergeable'),
            });
        const out: string[] = [];
        const code = await main(
            ['gitlab-mr'],
            {
                ...ENV,
                ...mr,
                CI_MERGE_REQUEST_DIFF_BASE_SHA: epic,
                CI_COMMIT_SHA: tags,
                GITLAB_USER_LOGIN: BOT,
            },
            { log: (l) => out.push(l), fetch: failing as unknown as typeof fetch, cwd: r.work },
        );
        expect(code).toBe(0);
        expect(out.at(-1)).toMatch(/автомёрдж не включён — GitLab PUT .*405 not mergeable/);
    });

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

describe('messenger-push (P-37)', () => {
    it('события push в main — одним сообщением в чат; без токена и чата — пропуск', async () => {
        const r = repo();
        const base = r.git('rev-parse', 'HEAD').trim();
        r.change('tasks/TASK-0147.md', 'status: todo', 'status: in-progress');
        r.change('tasks/TASK-0147.md', 'assignee: alexey-k', 'assignee: maria-smirnova');
        r.change(
            'workspace.yml',
            'messenger: { kind: telegram, chat: "[ID ЧАТА]" }',
            'messenger: { kind: telegram, chat: "-100500" }',
        );
        const head = r.commit('task(TASK-0147): в работу');
        const sent: { url: string; body: Record<string, unknown> }[] = [];
        const lines: string[] = [];
        const env = {
            CI_COMMIT_BEFORE_SHA: base,
            CI_COMMIT_SHA: head,
            CI_PROJECT_URL: 'https://gitlab.example/pixo/data',
            GITLAB_USER_LOGIN: 'ivan-petrov',
            TELEGRAM_BOT_TOKEN: 'tg-secret',
            TELEGRAM_API_URL: 'https://tg.example',
        };
        const post = (url: string, init: { body?: string }) => {
            sent.push({ url, body: JSON.parse(init.body ?? '{}') as Record<string, unknown> });
            return Promise.resolve({
                ok: true,
                status: 200,
                json: () => Promise.resolve({}),
                text: () => Promise.resolve(''),
            });
        };
        const io = { log: (l: string) => lines.push(l), fetch: post as never, cwd: r.work };
        expect(await main(['messenger-push'], env, io)).toBe(0);
        expect(sent).toHaveLength(1);
        expect(sent[0]?.url).toBe('https://tg.example/bottg-secret/sendMessage');
        expect(sent[0]?.body.chat_id).toBe('-100500');
        const text = String(sent[0]?.body.text);
        expect(text).toContain('изменения в main');
        expect(text).toContain('исполнитель — @maria-smirnova (ivan-petrov)');
        expect(text).toContain('К работе → В работе');
        expect(text).toContain(`https://gitlab.example/pixo/data/-/commit/${head}`);
        expect(lines.join('\n')).not.toContain('tg-secret');

        sent.length = 0;
        const { TELEGRAM_BOT_TOKEN: _t, ...noToken } = env;
        expect(await main(['messenger-push'], noToken, io)).toBe(0);
        expect(
            await main(['messenger-push'], { ...env, CI_COMMIT_BEFORE_SHA: '0'.repeat(40) }, io),
        ).toBe(0);
        expect(sent).toEqual([]);

        const failing = () =>
            Promise.resolve({
                ok: false,
                status: 400,
                json: () => Promise.resolve({}),
                text: () => Promise.resolve('chat not found'),
            });
        expect(await main(['messenger-push'], env, { ...io, fetch: failing as never })).toBe(1);
        expect(lines.at(-1)).toBe('messenger: Telegram ответил 400: chat not found');
    });
});
