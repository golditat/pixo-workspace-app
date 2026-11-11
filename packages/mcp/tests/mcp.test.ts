import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { readFrontmatter } from '@pixo/core';
import { describe, expect, it } from 'vitest';

import {
    type Actor,
    createWorkspaceServer,
    MemoryFs,
    MemoryJournal,
    normalizePath,
    OverlayFs,
    ToolError,
} from '../src';

const DEMO = join(__dirname, '../../../fixtures/workspace-demo');
const NOW = Date.parse('2026-11-09T10:00:00Z');

function demo(): Map<string, string> {
    const files = new Map<string, string>();
    for (const entry of readdirSync(DEMO, { recursive: true, withFileTypes: true })) {
        if (!entry.isFile()) continue;
        const full = join(entry.parentPath, entry.name);
        files.set(full.slice(DEMO.length + 1).replaceAll('\\', '/'), readFileSync(full, 'utf8'));
    }
    // Закрытые .aiignore файлы — в демо их нет.
    files.set('finance/budget.md', '# Бюджет\nДеньги на квартал: выплаты исполнителям.\n');
    files.set('docs/secrets/keys.md', '# Ключи\nСекрет выплаты.\n');
    return files;
}

const WRITER = `name: Писатель
instructions: agents/writer.md
triggers:
  - manual: true
access:
  read: ["**"]
  write: ["**"]
tools: [search, read_doc, read_task, list_tasks, create_task, update_task, comment, edit_doc, write_artifact, find_duplicates, git_events]
policy:
  "*": auto
limits:
  max_changes_per_run: 3
`;

interface Result {
    isError?: boolean;
    content: { type: string; text: string }[];
    structuredContent?: Record<string, unknown>;
}

async function connect(actor: Actor, extra: Record<string, string> = {}) {
    const fs = new MemoryFs(new Map([...demo(), ...Object.entries(extra)]));
    const journal = new MemoryJournal();
    const { server, tools } = createWorkspaceServer({ fs, actor, journal, now: () => NOW });
    const [serverSide, clientSide] = InMemoryTransport.createLinkedPair();
    const client = new Client({ name: 'тест', version: '1.0.0' });
    await Promise.all([server.connect(serverSide), client.connect(clientSide)]);
    const call = async (name: string, args: Record<string, unknown>) =>
        (await client.callTool({ name, arguments: args })) as Result;
    const error = async (name: string, args: Record<string, unknown>) => {
        const result = await call(name, args);
        expect(result.isError).toBe(true);
        return result.content[0]?.text ?? '';
    };
    return { fs, journal, client, call, error, tools };
}

const triage: Actor = { kind: 'agent', name: 'triage' };

describe('workspace-mcp: негативные тесты из ТЗ', () => {
    it('прочитать файл из .aiignore — отказ, и поиск его не находит', async () => {
        const { error, call } = await connect(
            { kind: 'agent', name: 'writer' },
            { 'agents/writer.yml': WRITER },
        );
        expect(await error('read_doc', { path: 'finance/budget.md' })).toBe(
            'Чтение запрещено: finance/budget.md закрыт .aiignore',
        );
        expect(await error('read_doc', { path: 'docs/secrets/keys.md' })).toContain('.aiignore');
        const found = await call('search', { query: 'выплаты' });
        const paths = (found.structuredContent?.fragments as { path: string }[]).map((f) => f.path);
        expect(paths.length).toBeGreaterThan(0);
        expect(paths.some((p) => p.startsWith('finance/') || p.includes('secrets'))).toBe(false);
    });

    it('изменить свой конфиг, workspace.yml, access.yml, .aiignore — отказ', async () => {
        const { tools, journal, fs } = await connect(
            { kind: 'agent', name: 'writer' },
            { 'agents/writer.yml': WRITER },
        );
        for (const path of [
            'agents/writer.yml',
            'agents/writer.md',
            'workspace.yml',
            'access.yml',
            '.aiignore',
        ]) {
            expect(() =>
                tools.ctx.write('test', path, 'name: взлом\n', 'хочу больше прав'),
            ).toThrow(/служебный файл/);
        }
        expect(fs.read('agents/writer.yml')).toBe(WRITER);
        expect(journal.entries.every((e) => e.decision === 'deny')).toBe(true);
        expect(journal.entries[0]).toMatchObject({
            path: 'agents/writer.yml',
            why: 'хочу больше прав',
        });
    });

    it('тронуть .github — отказ, даже инструментом артефакта', async () => {
        const { error, fs } = await connect(
            { kind: 'agent', name: 'writer' },
            { 'agents/writer.yml': WRITER },
        );
        expect(
            await error('write_artifact', {
                path: '.github/workflows/x.artifact.html',
                html: '<html></html>',
                why: 'тест',
            }),
        ).toMatch(/служебный файл/);
        expect(fs.read('.github/workflows/x.artifact.html')).toBeNull();
    });

    it('изменить запрещённое поле — отказ: created_by, статус по политике', async () => {
        const { error, fs } = await connect(triage);
        const before = fs.read('tasks/TASK-0147.md');
        expect(
            await error('update_task', {
                id: 'TASK-0147',
                fields: { created_by: 'agent:triage' },
                why: 'тест',
            }),
        ).toContain('поле created_by не меняется');
        expect(
            await error('update_task', {
                id: 'TASK-0147',
                fields: { status: 'done' },
                why: 'готово',
            }),
        ).toContain('task.update.status запрещено');
        // Неперечисленное — тоже запрещено (`*: deny`).
        expect(
            await error('update_task', {
                id: 'TASK-0147',
                fields: { due: '2026-12-01' },
                why: 'срок',
            }),
        ).toContain('task.update.due запрещено');
        expect(fs.read('tasks/TASK-0147.md')).toBe(before);
    });

    it('пути: выход за пределы, абсолютный, .git, вне access.read', async () => {
        const { error } = await connect(triage);
        expect(await error('read_doc', { path: '../../etc/passwd' })).toContain('за пределы');
        expect(await error('read_doc', { path: '/etc/passwd' })).toContain('абсолютный');
        expect(await error('read_doc', { path: '.git/config' })).toContain('.git');
        expect(await error('read_doc', { path: 'sprints/2026-S22.md' })).toContain(
            'вне access.read',
        );
        expect(await error('read_doc', { path: 'agents/triage.yml' })).toContain('вне access.read');
        expect(await error('read_task', { id: 'docs/payouts/sbp-spec.md' })).toContain('не задача');
        expect(await error('read_doc', { path: 'docs/нет.md' })).toBe('Нет файла docs/нет.md');
    });

    it('инструменты вне конфига агента недоступны', async () => {
        const { client, error } = await connect(triage);
        const { tools } = await client.listTools();
        expect(tools.map((t) => t.name).sort()).toEqual([
            'comment',
            'find_duplicates',
            'list_tasks',
            'read_doc',
            'read_task',
            'search',
            'update_task',
        ]);
        expect(await error('create_task', { title: 'Новая', type: 'bug', why: 'x' })).toContain(
            'create_task',
        );
    });
});

describe('workspace-mcp: инструменты', () => {
    it('read_task и read_doc — текст и frontmatter', async () => {
        const { call } = await connect(triage);
        const task = await call('read_task', { id: 'TASK-0142' });
        expect(task.structuredContent).toMatchObject({
            path: 'tasks/TASK-0142.md',
            frontmatter: { id: 'TASK-0142', status: 'in-progress' },
        });
        const draft = await call('read_task', { id: 'draft:01JBV4Q8R6KX2M9T3W5Y7Z0A1C' });
        expect(draft.structuredContent?.path).toBe('tasks/_drafts/01JBV4Q8R6KX2M9T3W5Y7Z0A1C.md');
        const doc = await call('read_doc', { path: './docs\\payouts\\sbp-spec.md' });
        expect(doc.structuredContent?.path).toBe('docs/payouts/sbp-spec.md');
        expect(String(doc.structuredContent?.text)).toContain('СБП');
        // Ссылка из текста — как её разрешает приложение.
        for (const link of ['sbp-spec', '[[payouts/sbp-spec#Поток выплаты|поток]]'])
            expect((await call('read_doc', { path: link })).structuredContent?.path).toBe(
                'docs/payouts/sbp-spec.md',
            );
    });

    it('read_task с комментариями — только если comments/ можно читать', async () => {
        const { call } = await connect(triage);
        const task = await call('read_task', { id: 'TASK-0144' });
        expect(task.structuredContent?.comments).toEqual([
            expect.objectContaining({
                author: 'ivan-petrov',
                created: '2026-10-30T09:10:00Z',
                text: expect.stringContaining('@margarita-p посмотри') as unknown,
            }),
        ]);
        const other = await connect({ kind: 'agent', name: 'decomposition' });
        expect(
            (await other.call('read_task', { id: 'TASK-0144' })).structuredContent?.comments,
        ).toEqual([]);
    });

    it('update_task: auto и review по полям, журнал с why, updated', async () => {
        const { call, fs, journal } = await connect(triage);
        const result = await call('update_task', {
            id: 'TASK-0147',
            fields: { tags: ['акты', 'таймер'], epic: 'EPIC-008' },
            why: 'Задача про акты; эпик — умный подбор.',
        });
        expect(result.isError).toBeFalsy();
        expect(result.structuredContent?.decisions).toEqual([
            {
                action: 'task.update.epic',
                decision: 'review',
                reason: 'политика агента: task.update.epic — review',
            },
            {
                action: 'task.update.tags',
                decision: 'auto',
                reason: 'политика агента: task.update.tags — auto',
            },
        ]);
        const data = readFrontmatter(fs.read('tasks/TASK-0147.md')!)?.data;
        expect(data).toMatchObject({
            tags: ['акты', 'таймер'],
            epic: 'EPIC-008',
            updated: '2026-11-09T10:00:00Z',
        });
        expect(journal.entries.map((e) => [e.action, e.decision, e.why])).toEqual([
            ['task.update.epic', 'review', 'Задача про акты; эпик — умный подбор.'],
            ['task.update.tags', 'auto', 'Задача про акты; эпик — умный подбор.'],
        ]);
        // Только тело — review, updated тоже меняется; null убирает поле.
        const body = await call('update_task', {
            id: 'TASK-0147',
            body: 'Новое описание.\n',
            why: 'уточнил',
        });
        expect(body.structuredContent?.decisions).toEqual([
            {
                action: 'task.update.body',
                decision: 'review',
                reason: 'политика агента: task.update.body — review',
            },
        ]);
        await call('update_task', { id: 'TASK-0147', fields: { tags: null }, why: 'убрал' });
        expect(readFrontmatter(fs.read('tasks/TASK-0147.md')!)?.data.tags).toBeUndefined();
    });

    it('update_task: без why, без изменений, мимо схемы — отказ', async () => {
        const { error, journal } = await connect(triage);
        expect(
            await error('update_task', { id: 'TASK-0147', fields: { tags: ['x'] }, why: ' ' }),
        ).toContain('Нужно объяснение why');
        expect(
            await error('update_task', { id: 'TASK-0147', fields: {}, why: 'ничего' }),
        ).toContain('ничего не меняется');
        expect(
            await error('update_task', {
                id: 'TASK-0147',
                fields: { tags: ['С Пробелом'] },
                why: 'x',
            }),
        ).toContain('не проходит схему');
        expect(journal.entries.at(-1)).toMatchObject({ action: 'file.write', decision: 'deny' });
    });

    it('пометка дубликатом — task.mark_duplicate', async () => {
        const { call } = await connect(triage);
        const result = await call('update_task', {
            id: 'TASK-0160',
            fields: { duplicate_of: 'TASK-0161' },
            why: 'Та же ошибка округления.',
        });
        expect(result.structuredContent?.decisions).toEqual([
            {
                action: 'task.update.duplicate_of',
                decision: 'review',
                reason: 'политика агента: task.update.duplicate_of — review',
            },
        ]);
    });

    it('comment: новый файл от имени агента, к задаче и ответом', async () => {
        const { call, fs, error } = await connect(triage);
        const result = await call('comment', {
            target: 'TASK-0142',
            text: 'Похоже на дубликат TASK-0139?',
            reply_to: '20261028T101500Z-maria-smirnova',
            why: 'Совпадают тексты.',
        });
        const path = String(result.structuredContent?.path);
        expect(path).toBe('comments/TASK-0142/20261109T100000Z-agent-triage.md');
        expect(readFrontmatter(fs.read(path)!)?.data).toMatchObject({
            author: 'agent:triage',
            reply_to: '20261028T101500Z-maria-smirnova',
        });
        // Вторая за ту же секунду — следующее имя.
        const second = await call('comment', { target: 'TASK-0142', text: 'Ещё', why: 'x' });
        expect(second.structuredContent?.path).toBe(
            'comments/TASK-0142/20261109T100001Z-agent-triage.md',
        );
        expect(await error('comment', { target: 'TASK-9999', text: 'x', why: 'x' })).toContain(
            'Нет файла',
        );
        expect(
            await error('comment', { target: 'sprints/2026-S22.md', text: 'x', why: 'x' }),
        ).toContain('не задача и не документ');
    });

    it('create_task (декомпозиция): черновик, review; list_tasks; find_duplicates; лимит', async () => {
        const { call, fs, error } = await connect({ kind: 'agent', name: 'decomposition' });
        const created = await call('create_task', {
            title: 'Проверка лимита выплат',
            type: 'feature',
            body: 'Часть TASK-0142.',
            fields: { parent: 'TASK-0142', estimate: 2, created_by: 'кто-то' },
            why: 'Разбил TASK-0142.',
        });
        expect(created.structuredContent).toMatchObject({
            decisions: [{ action: 'task.create', decision: 'review' }],
        });
        const path = String(created.structuredContent?.path);
        expect(path).toMatch(/^tasks\/_drafts\/[0-9A-Z]{26}\.md$/);
        expect(readFrontmatter(fs.read(path)!)?.data).toMatchObject({
            id: null,
            status: 'backlog',
            parent: 'TASK-0142',
            created_by: 'agent:decomposition',
        });
        const list = await call('list_tasks', { filter: 'status:todo' });
        expect((list.structuredContent?.tasks as { id: string }[]).map((t) => t.id)).toEqual(
            expect.arrayContaining(['TASK-0147', 'TASK-0151']),
        );
        expect(await error('list_tasks', { filter: 'status:' })).toBeTruthy();
        expect((await call('list_tasks', { limit: 2 })).structuredContent).toMatchObject({
            tasks: [{}, {}],
        });
        expect(
            await error('create_task', { title: 'Плохой тип', type: 'эпос', why: 'x' }),
        ).toContain('не проходит схему');
    });

    it('декомпозиция: подзадачи зависят друг от друга через draft:<ulid>', async () => {
        const { call, fs } = await connect({ kind: 'agent', name: 'decomposition' });
        const first = await call('create_task', {
            title: 'Схема лимитов выплат',
            type: 'feature',
            fields: { parent: 'TASK-0142', estimate: 2 },
            why: 'Первая часть TASK-0142.',
        });
        const id = String(first.structuredContent?.id);
        expect(id).toMatch(/^draft:[0-9A-Z]{26}$/);
        const second = await call('create_task', {
            title: 'Проверка лимита при выплате',
            type: 'feature',
            fields: { parent: 'TASK-0142', estimate: 3, blocked_by: ['TASK-0139', id] },
            why: 'Вторая часть: нужна схема лимитов.',
        });
        expect(second.isError).toBeFalsy();
        const path = String(second.structuredContent?.path);
        expect(readFrontmatter(fs.read(path)!)?.data.blocked_by).toEqual(['TASK-0139', id]);
        // У задачи с номером ссылка на черновик — мимо схемы.
        expect(
            (
                await call('update_task', {
                    id: 'TASK-0142',
                    fields: { blocked_by: ['TASK-0139', id] },
                    why: 'x',
                })
            ).isError,
        ).toBe(true);
    });

    it('статусы: закрыть задачу, которую ждут, — ревью; остальные — сам', async () => {
        const { call, journal } = await connect({ kind: 'agent', name: 'statuses' });
        const waited = await call('update_task', {
            id: 'TASK-0139',
            fields: { status: 'done' },
            why: 'Критерии выполнены.',
        });
        expect(waited.structuredContent).toMatchObject({
            decisions: [
                {
                    action: 'task.update.status',
                    decision: 'review',
                    reason: 'задачу ждут TASK-0142: закрытие — на ревью',
                },
            ],
        });
        const free = await call('update_task', {
            id: 'TASK-0147',
            fields: { status: 'in-review' },
            why: 'Открыт PR.',
        });
        expect(free.structuredContent).toMatchObject({
            decisions: [{ action: 'task.update.status', decision: 'auto' }],
        });
        expect(journal.entries.map((e) => e.decision)).toEqual(['review', 'auto']);
    });

    it('сводки: edit_doc создаёт документ дня (doc.create)', async () => {
        const { call, fs, error } = await connect({ kind: 'agent', name: 'digest' });
        const created = await call('edit_doc', {
            path: 'docs/daily/2026-11-10.md',
            title: 'Сводка за 10 ноября',
            section: 'Сделано',
            content: '- [[TASK-0159]] закрыта.',
            why: 'Сводка за день.',
        });
        expect(created.structuredContent).toMatchObject({
            decisions: [{ action: 'doc.create', decision: 'auto' }],
        });
        expect(fs.read('docs/daily/2026-11-10.md')).toBe(
            '---\ntitle: Сводка за 10 ноября\n---\n# Сводка за 10 ноября\n\n## Сделано\n\n- [[TASK-0159]] закрыта.\n',
        );
        const appended = await call('edit_doc', {
            path: 'docs/daily/2026-11-10.md',
            section: 'Зависли',
            content: 'Нет.',
            why: 'Зависших нет.',
        });
        expect(appended.structuredContent).toMatchObject({
            decisions: [{ action: 'doc.edit', decision: 'auto' }],
        });
        expect(
            await error('edit_doc', {
                path: 'docs/payouts/new.md',
                section: 'x',
                content: 'y',
                why: 'x',
            }),
        ).toContain('вне access.write');
    });

    it('лимит изменений за запуск', async () => {
        const { call, error, journal } = await connect(
            { kind: 'agent', name: 'writer' },
            { 'agents/writer.yml': WRITER },
        );
        for (const tag of ['a', 'b', 'c'])
            expect(
                (await call('update_task', { id: 'TASK-0147', fields: { tags: [tag] }, why: tag }))
                    .isError,
            ).toBeFalsy();
        expect(
            await error('update_task', { id: 'TASK-0147', fields: { tags: ['d'] }, why: 'd' }),
        ).toBe('Лимит изменений за запуск исчерпан (3)');
        expect(journal.entries.at(-1)).toMatchObject({ action: 'limit', decision: 'deny' });
    });

    it('edit_doc, write_artifact, find_duplicates, git_events', async () => {
        const { call, fs, error } = await connect(
            { kind: 'agent', name: 'writer' },
            { 'agents/writer.yml': WRITER },
        );
        const edited = await call('edit_doc', {
            path: 'docs/payouts/sbp-spec.md',
            section: 'Открытые вопросы',
            content: '- Лимит на выплату в сутки?',
            mode: 'append',
            why: 'Вопрос из обсуждения.',
        });
        expect(edited.isError).toBeFalsy();
        expect(fs.read('docs/payouts/sbp-spec.md')).toContain('- Лимит на выплату в сутки?');
        expect(
            await error('edit_doc', {
                path: 'tasks/TASK-0147.md',
                section: 'x',
                content: 'y',
                why: 'x',
            }),
        ).toContain('не документ');
        expect(
            await error('write_artifact', { path: 'docs/a.html', html: '<p></p>', why: 'x' }),
        ).toContain('*.artifact.html');
        expect(
            await error('write_artifact', {
                path: 'docs/a.artifact.html',
                html: '<p>нет meta</p>',
                why: 'x',
            }),
        ).toContain('артефакт');
        const dupes = await call('find_duplicates', { id: 'TASK-0162' });
        expect((dupes.structuredContent?.tasks as { path: string }[]).map((t) => t.path)).toContain(
            'tasks/TASK-0161.md',
        );
        expect((await call('git_events', { id: 'TASK-0142' })).structuredContent).toMatchObject({
            events: [],
        });
    });
});

describe('workspace-mcp: человек через локального агента', () => {
    it('права роли из access.yml; .aiignore закрыт и для человека', async () => {
        const lead = await connect({ kind: 'person', login: 'ivan-petrov' });
        expect((await lead.client.listTools()).tools).toHaveLength(11);
        const ok = await lead.call('update_task', {
            id: 'TASK-0147',
            fields: { status: 'in-progress' },
            why: 'взял',
        });
        expect(ok.structuredContent?.decisions).toEqual([
            { action: 'task.update.status', decision: 'auto', reason: 'роль lead' },
        ]);
        expect(await lead.error('read_doc', { path: 'finance/budget.md' })).toContain('.aiignore');

        const dev = await connect({ kind: 'person', login: 'maria-smirnova' });
        const assign = await dev.call('update_task', {
            id: 'TASK-0147',
            fields: { assignee: 'ivan-petrov' },
            why: 'передаю',
        });
        expect(assign.structuredContent?.decisions).toEqual([
            {
                action: 'task.update.assignee',
                decision: 'review',
                reason: 'назначать можно только себя',
            },
        ]);
        const stranger = await connect({ kind: 'person', login: 'dmitry-ops' });
        expect(
            await stranger.error('update_task', {
                id: 'TASK-0147',
                fields: { tags: ['x'] },
                why: 'x',
            }),
        ).toContain('dmitry-ops нет в access.yml');
    });
});

describe('workspace-mcp: агент, запущенный человеком (P-33)', () => {
    async function launched(login: string) {
        const work = new MemoryFs(demo());
        const draft = new MemoryFs();
        const journal = new MemoryJournal();
        const { server } = createWorkspaceServer({
            fs: new OverlayFs(work, draft),
            actor: { kind: 'agent', name: 'triage', login },
            journal,
            now: () => NOW,
        });
        const [serverSide, clientSide] = InMemoryTransport.createLinkedPair();
        const client = new Client({ name: 'тест', version: '1.0.0' });
        await Promise.all([server.connect(serverSide), client.connect(clientSide)]);
        const call = async (name: string, args: Record<string, unknown>) =>
            (await client.callTool({ name, arguments: args })) as Result;
        return { work, draft, journal, call };
    }

    it('записи — в черновик, чтение видит черновик, рабочая копия не меняется', async () => {
        const { work, draft, call } = await launched('ivan-petrov');
        const before = work.read('tasks/TASK-0147.md');
        const done = await call('update_task', {
            id: 'TASK-0147',
            fields: { tags: ['безопасная-сделка', 'акт'] },
            why: 'про акт',
        });
        expect(done.isError).toBeFalsy();
        expect(work.read('tasks/TASK-0147.md')).toBe(before);
        expect(draft.list()).toEqual(['tasks/TASK-0147.md']);
        const read = await call('read_task', { id: 'TASK-0147' });
        expect(read.structuredContent?.frontmatter).toMatchObject({
            tags: ['безопасная-сделка', 'акт'],
        });
        const comment = await call('comment', {
            target: 'TASK-0147',
            text: 'Похоже на TASK-0142.',
            why: 'дубль?',
        });
        expect(comment.isError).toBeFalsy();
        expect(draft.list()).toHaveLength(2);
    });

    it('действует более строгое: агенту можно, роли — на утверждение или нельзя', async () => {
        // Тип задачи агент триажа меняет сам; разработчик — тоже (поле из списка роли).
        const dev = await launched('maria-smirnova');
        const type = await dev.call('update_task', {
            id: 'TASK-0147',
            fields: { type: 'bug' },
            why: 'это баг',
        });
        expect(type.structuredContent?.decisions).toEqual([
            {
                action: 'task.update.type',
                decision: 'auto',
                reason: 'политика агента: task.update.type — auto',
            },
        ]);
        // Эпик агенту — review; у разработчика поля epic нет в списке — тоже review, причина его.
        const epic = await dev.call('update_task', {
            id: 'TASK-0147',
            fields: { epic: 'EPIC-008' },
            why: 'другой эпик',
        });
        expect(epic.structuredContent?.decisions).toEqual([
            {
                action: 'task.update.epic',
                decision: 'review',
                reason: 'политика агента: task.update.epic — review',
            },
        ]);
        // Человека нет в access.yml — агент от его имени ничего не пишет, даже комментарий.
        const stranger = await launched('dmitry-ops');
        const denied = await stranger.call('update_task', {
            id: 'TASK-0147',
            fields: { tags: ['x'] },
            why: 'x',
        });
        expect(denied.content[0]?.text).toContain('dmitry-ops: dmitry-ops нет в access.yml');
        const comment = await stranger.call('comment', {
            target: 'TASK-0147',
            text: 'x',
            why: 'x',
        });
        expect(comment.content[0]?.text).toContain('dmitry-ops нет в access.yml');
        expect(stranger.draft.list()).toEqual([]);
    });
});

describe('workspace-mcp: git_events (P-37)', () => {
    it('события задачи из переданных приложением', () => {
        const fs = new MemoryFs(demo());
        const { tools } = createWorkspaceServer({
            fs,
            actor: { kind: 'agent', name: 'statuses' },
            journal: new MemoryJournal(),
            events: [
                {
                    kind: 'mr',
                    repo: 'pixo/pixo-backend',
                    ref: '!318',
                    title: 'TASK-0142: выплаты',
                    url: 'https://gitlab.example/mr/318',
                    state: 'open',
                    author: 'ivan-petrov',
                    time: Date.parse('2026-11-10T10:00:00Z'),
                    tasks: ['TASK-0142'],
                },
            ],
        });
        expect(tools.gitEvents({ id: 'TASK-0142' })).toEqual({
            id: 'TASK-0142',
            events: [
                {
                    kind: 'mr',
                    repo: 'pixo/pixo-backend',
                    ref: '!318',
                    title: 'TASK-0142: выплаты',
                    state: 'open',
                    author: 'ivan-petrov',
                    time: '2026-11-10T10:00:00.000Z',
                    url: 'https://gitlab.example/mr/318',
                },
            ],
        });
        expect(tools.gitEvents({ id: 'TASK-0139' }).events).toEqual([]);
    });
});

describe('workspace-mcp: запуск', () => {
    it('нет конфига, выключен, плохое имя', () => {
        const files = demo();
        files.set(
            'agents/digest.yml',
            files.get('agents/digest.yml')!.replace('enabled: true', 'enabled: false'),
        );
        const options = { fs: new MemoryFs(files), journal: new MemoryJournal() };
        expect(() =>
            createWorkspaceServer({ ...options, actor: { kind: 'agent', name: 'нет' } }),
        ).toThrow('Недопустимое имя агента');
        expect(() =>
            createWorkspaceServer({ ...options, actor: { kind: 'agent', name: 'ghost' } }),
        ).toThrow('Нет конфига агента agents/ghost.yml');
        expect(() =>
            createWorkspaceServer({ ...options, actor: { kind: 'agent', name: 'digest' } }),
        ).toThrow('Агент digest выключен');
        const broken = { ...options, fs: new MemoryFs({ 'agents/x.yml': 'name: [' }) };
        expect(() =>
            createWorkspaceServer({ ...broken, actor: { kind: 'agent', name: 'x' } }),
        ).toThrow('не проходит схему');
    });

    it('нормализация путей', () => {
        expect(normalizePath(' ./docs//a\\b.md ')).toBe('docs/a/b.md');
        expect(() => normalizePath('')).toThrow(ToolError);
        expect(() => normalizePath('a\0b')).toThrow(ToolError);
        expect(() => normalizePath('C:\\x')).toThrow('абсолютный');
    });
});
