import { describe, expect, it } from 'vitest';

import {
    type BotCommit,
    checkAgentCommits,
    formatReport,
    parseTrailers,
    reviewersFor,
} from '../src';

const task = (extra = '', by = 'ivan-petrov') =>
    `---\nid: TASK-0001\ntitle: Задача\ntype: feature\nstatus: todo\n${extra}created: 2026-11-01T10:00:00Z\nupdated: 2026-11-01T10:00:00Z\ncreated_by: ${by}\n---\nТекст\n`;

const triage = `name: Триаж
instructions: agents/triage.md
triggers:
  - manual: true
access:
  read: ["tasks/**", "comments/**"]
  write: ["tasks/**", "comments/**"]
tools: [read_task, update_task, comment]
policy:
  task.update.tags: auto
  task.update.epic: review
  comment.create: auto
  "*": deny
notify: [ivan-petrov]
`;

const base = new Map([
    ['agents/triage.yml', triage],
    ['agents/off.yml', triage.replace('name: Триаж', 'name: Выкл\nenabled: false')],
    ['agents/broken.yml', 'name: [\n'],
    ['.aiignore', 'finance/**\n'],
    ['tasks/TASK-0001.md', task()],
]);

let n = 0;
function commit(
    trailer: string | null,
    changes: Record<string, string | null>,
    merge = false,
): BotCommit {
    n += 1;
    return {
        sha: `${String(n).padStart(8, '0')}ffff`,
        message: trailer ? `agent: правка\n\nОписание.\n\n${trailer}\n` : 'agent: правка\n',
        merge,
        changes: new Map(
            Object.entries(changes).map(([path, after]) => [
                path,
                { before: base.get(path) ?? null, after },
            ]),
        ),
    };
}

const decisions = (commits: BotCommit[]) =>
    checkAgentCommits({ base, commits }).actions.map((a) => [a.name, a.decision, a.reason]);

describe('трейлеры', () => {
    it('последний абзац, ключи без регистра, тема — не трейлер', () => {
        expect(parseTrailers('Agent: triage').size).toBe(0);
        const t = parseTrailers(
            'тема\n\nтело: не трейлер?\n\nAgent: triage\nagent-run: https://ci/1\nCo-Authored-By: X <x@y>\n',
        );
        expect(t.get('agent')).toEqual(['triage']);
        expect(t.get('agent-run')).toEqual(['https://ci/1']);
        expect(t.has('тело')).toBe(false);
    });
});

describe('policy-check коммитов бота', () => {
    it('политика агента: auto, review, deny по полю; ревьюеры — notify', () => {
        const report = checkAgentCommits({
            base,
            commits: [
                commit('Agent: triage', {
                    'tasks/TASK-0001.md': task('tags: [сбп]\nepic: EPIC-001\n'),
                }),
            ],
        });
        expect(report.actions.map((a) => [a.name, a.decision])).toEqual([
            ['task.update.tags', 'auto'],
            ['task.update.epic', 'review'],
        ]);
        expect(report).toMatchObject({
            decision: 'review',
            author: 'agent:triage',
            role: 'agent',
            notify: ['ivan-petrov'],
        });
        expect(report.actions[0]).toMatchObject({ by: 'agent:triage', commit: '00000001' });
        expect(reviewersFor(report, null)).toEqual(['ivan-petrov']);
        const text = formatReport(report);
        expect(text).toContain('| Коммит | Кто | Действие |');
        expect(text).toContain('| `00000001` | agent:triage | `task.update.tags` |');
    });

    it('коммит бота без трейлера, чужие и плохие агенты — deny', () => {
        const edit = { 'tasks/TASK-0001.md': task('tags: [сбп]\n') };
        expect(decisions([commit(null, edit)])[0]?.[2]).toBe('коммит бота без трейлера Agent:');
        expect(decisions([commit('Agent: triage\nAgent: digest', edit)])[0]?.[2]).toMatch(
            /несколько агентов/,
        );
        expect(decisions([commit('Agent: claude-code-local', edit)])[0]?.[2]).toMatch(
            /агент человека/,
        );
        expect(decisions([commit('Agent: ghost', edit)])[0]?.[2]).toBe(
            'нет agents/ghost.yml в базовой ветке',
        );
        expect(decisions([commit('Agent: off', edit)])[0]?.[2]).toBe('агент off выключен');
        expect(decisions([commit('Agent: broken', edit)])[0]?.[2]).toMatch(/не проходит схему/);
        expect(decisions([commit('Agent: ../x', edit)])[0]?.[2]).toMatch(/недопустимое имя/);
    });

    it('негативные из ТЗ: свой конфиг, .github, .aiignore, запрещённое поле, created_by', () => {
        const report = checkAgentCommits({
            base,
            commits: [
                commit('Agent: triage', {
                    'agents/triage.yml': triage.replace('"*": deny', '"*": auto'),
                    '.github/workflows/x.yml': 'on: push\n',
                    'finance/secrets.md': '# Секрет\n',
                    'tasks/TASK-0001.md': task('', 'agent:triage').replace(
                        'status: todo',
                        'status: done',
                    ),
                }),
            ],
        });
        expect(report.decision).toBe('deny');
        expect(report.actions.map((a) => [a.name, a.decision])).toEqual([
            ['config.write', 'deny'],
            ['config.write', 'deny'],
            ['file.write', 'deny'],
            ['task.update.status', 'deny'],
            ['task.update.created_by', 'deny'],
        ]);
    });

    it('правила — из базовой ветки, даже если коммиты меняют конфиг агента', () => {
        const report = checkAgentCommits({
            base,
            commits: [
                commit('Agent: triage', {
                    'agents/triage.yml': triage.replace('"*": deny', '"*": auto'),
                }),
                commit('Agent: triage', {
                    'tasks/TASK-0001.md': task().replace('status: todo', 'status: done'),
                }),
            ],
        });
        expect(report.actions.map((a) => [a.name, a.decision])).toEqual([
            ['config.write', 'deny'],
            ['task.update.status', 'deny'],
        ]);
    });

    it('создание задачи — только от имени агента; схема; удаление; комментарий', () => {
        const create = (by: string) => ({
            'tasks/_drafts/01JC0000000000000000000000.md': task('', by).replace(
                'id: TASK-0001\n',
                'id: null\n',
            ),
        });
        const policy = (yml: string) => new Map([...base, ['agents/triage.yml', yml]]);
        const withCreate = policy(triage.replace('"*": deny', 'task.create: auto\n  "*": deny'));
        const run = (changes: Record<string, string | null>) =>
            checkAgentCommits({ base: withCreate, commits: [commit('Agent: triage', changes)] })
                .actions[0];
        expect(run(create('agent:triage'))).toMatchObject({ decision: 'auto' });
        expect(run(create('ivan-petrov'))).toMatchObject({
            decision: 'deny',
            reason: 'created_by ivan-petrov — не agent:triage',
        });
        expect(run({ 'tasks/TASK-0001.md': '---\nid: TASK-0001\n---\n' })?.reason).toMatch(
            /не проходит схему/,
        );
        expect(run({ 'tasks/TASK-0001.md': null })?.reason).toBe('агенты не удаляют файлы');
        const comment = (author: string) => ({
            'comments/TASK-0001/20261109T100000Z-agent-triage.md': `---\nauthor: ${author}\ncreated: 2026-11-09T10:00:00Z\n---\nДубликат?\n`,
        });
        expect(run(comment('agent:triage'))).toMatchObject({ decision: 'auto' });
        expect(run(comment('ivan-petrov'))).toMatchObject({ decision: 'deny' });
    });

    it('merge-коммит с правками и откат policy-check — review, ревьюеры — админы', () => {
        const access = {
            members: {
                'margarita-p': { role: 'admin' as const },
                'ivan-petrov': { role: 'lead' as const },
            },
        };
        const merge = checkAgentCommits({
            base,
            commits: [commit(null, { 'tasks/TASK-0001.md': task('tags: [x]\n') }, true)],
        });
        expect(merge.actions[0]).toMatchObject({ decision: 'review', by: 'бот' });
        expect(merge.author).toBe('бот');
        expect(reviewersFor(merge, access)).toEqual(['ivan-petrov']);
        const revert = checkAgentCommits({
            base,
            commits: [
                commit('Agent: policy-check', {
                    '.aiignore': 'finance/**\n**/*.key\n',
                    'tasks/TASK-0001.md': task('tags: [x]\n'),
                }),
            ],
        });
        expect(revert.decision).toBe('review');
        expect(reviewersFor(revert, access)).toEqual(['ivan-petrov', 'margarita-p']);
        expect(reviewersFor({ ...revert, actions: [] }, null)).toEqual([]);
        expect(checkAgentCommits({ base, commits: [] })).toMatchObject({
            decision: 'auto',
            actions: [],
        });
    });
});
