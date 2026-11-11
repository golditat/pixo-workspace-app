import { describe, expect, it } from 'vitest';

import {
    type AppNotification,
    collectNotifications,
    type CommitInfo,
    DEFAULT_STATUSES,
    mergeNotifications,
} from '../../src';

const TASK = (assignee: string, status = 'todo', body = 'Описание.') =>
    `---\nid: TASK-0144\ntitle: Шаблон ADR\ntype: chore\nstatus: ${status}\nassignee: ${assignee}\n---\n${body}\n`;

/** Мини-репозиторий: коммит → файлы на нём. */
const files: Record<string, Record<string, string>> = {
    c0: {
        'tasks/TASK-0144.md': TASK('ivan-petrov'),
        'docs/adr/index.md': '---\ntitle: ADR\n---\nТекст\n',
    },
    c1: {
        'tasks/TASK-0144.md': TASK('margarita-p'),
        'docs/adr/index.md': '---\ntitle: ADR\n---\nТекст\n',
    },
    c2: {
        'tasks/TASK-0144.md': TASK('margarita-p', 'in-progress'),
        'docs/adr/index.md': '---\ntitle: ADR\n---\nТекст @margarita-p\n',
        'comments/TASK-0144/20261030T091000Z-ivan-petrov.md':
            '---\nauthor: ivan-petrov\ncreated: 2026-10-30T09:10:00Z\n---\n@margarita-p посмотри\n',
        'comments/docs/adr/index/20261030T091000Z-alexey-k.md':
            '---\nauthor: alexey-k\ncreated: 2026-10-30T09:10:00Z\n---\nВопрос @margarita-p\n',
        'comments/TASK-0144/20261030T091500Z-margarita-p.md':
            '---\nauthor: margarita-p\ncreated: 2026-10-30T09:15:00Z\n---\n@margarita-p заметка себе\n',
    },
    c3: {
        'tasks/TASK-0144.md': TASK('margarita-p', 'in-progress', 'Описание. @margarita-p'),
    },
    c4: { 'tasks/TASK-0144.md': TASK('margarita-p', 'done', 'Описание. @margarita-p') },
};
const readAt = (commit: string, path: string) => Promise.resolve(files[commit]?.[path] ?? null);

const commit = (
    id: string,
    parent: string | null,
    paths: string[],
    extra: Partial<CommitInfo> = {},
) => ({
    commit: id,
    parent,
    author: 'Иван Петров',
    email: 'ivan@example.com',
    time: Number(id.slice(1)) * 60,
    summary: '',
    agent: null,
    paths,
    ...extra,
});

const ME = { login: 'margarita-p', name: 'Маргарита П', email: 'm@example.com' };

describe('уведомления по коммитам', () => {
    it('назначение, упоминания, изменения моей задачи; свои — нет', async () => {
        const list = await collectNotifications(
            [
                commit('c4', 'c3', ['tasks/TASK-0144.md'], { email: 'm@example.com' }),
                commit('c3', 'c2', ['tasks/TASK-0144.md']),
                commit(
                    'c2',
                    'c1',
                    [
                        'tasks/TASK-0144.md',
                        'docs/adr/index.md',
                        'comments/TASK-0144/20261030T091000Z-ivan-petrov.md',
                        'comments/docs/adr/index/20261030T091000Z-alexey-k.md',
                        'comments/TASK-0144/20261030T091500Z-margarita-p.md',
                        'workspace.yml',
                    ],
                    { agent: 'statuses' },
                ),
                commit('c1', 'c0', ['tasks/TASK-0144.md']),
                commit('c0', null, ['tasks/TASK-0144.md']),
            ],
            readAt,
            ME,
            DEFAULT_STATUSES,
        );
        expect(list.map((n) => [n.kind, n.actor, n.action, n.target, n.open])).toEqual([
            [
                'mentioned',
                'Иван Петров',
                'упомянул вас в задаче',
                'TASK-0144 · Шаблон ADR',
                'tasks/TASK-0144.md',
            ],
            [
                'task-changed',
                'agent:statuses',
                'сменил статус: К работе → В работе',
                'TASK-0144 · Шаблон ADR',
                'tasks/TASK-0144.md',
            ],
            ['mentioned', 'agent:statuses', 'упомянул вас в документе', 'ADR', 'docs/adr/index.md'],
            [
                'mentioned',
                'ivan-petrov',
                'упомянул вас в комментарии',
                'TASK-0144 · Шаблон ADR',
                'tasks/TASK-0144.md',
            ],
            ['mentioned', 'alexey-k', 'упомянул вас в комментарии', 'ADR', 'docs/adr/index.md'],
            [
                'assigned',
                'Иван Петров',
                'назначил вас исполнителем',
                'TASK-0144 · Шаблон ADR',
                'tasks/TASK-0144.md',
            ],
        ]);
        expect(list[0]).toMatchObject({ id: 'c3:tasks/TASK-0144.md', time: 180_000, read: false });
    });

    it('свои коммиты по имени; удалённый и битый файл', async () => {
        const list = await collectNotifications(
            [
                commit('c1', 'c0', ['tasks/TASK-0144.md'], { author: 'Маргарита П', email: '' }),
                commit('c9', 'c0', ['tasks/TASK-0144.md', 'comments/x/1-a.md']),
            ],
            readAt,
            { login: 'margarita-p', name: 'Маргарита П' },
            DEFAULT_STATUSES,
        );
        expect(list).toEqual([]);
        const broken = await collectNotifications(
            [commit('b1', null, ['tasks/TASK-9.md'])],
            (c, p) =>
                Promise.resolve(
                    c === 'b1' && p === 'tasks/TASK-9.md' ? '---\nassignee: me\n---\n' : null,
                ),
            { login: 'me' },
            DEFAULT_STATUSES,
        );
        expect(broken.map((n) => n.target)).toEqual(['TASK-9']);
    });

    it('слияние: без повторов, прочитанное остаётся прочитанным, лимит', () => {
        const n = (id: string, time: number, read = false): AppNotification => ({
            id,
            kind: 'mentioned',
            actor: 'a',
            action: '',
            target: '',
            open: '',
            time,
            read,
        });
        const merged = mergeNotifications([n('a', 1, true), n('b', 2)], [n('a', 1), n('c', 3)], 2);
        expect(merged.map((x) => [x.id, x.read])).toEqual([
            ['c', false],
            ['b', false],
        ]);
        expect(mergeNotifications([n('a', 1, true)], [n('a', 1)])[0]?.read).toBe(true);
    });
});
