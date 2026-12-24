import { describe, expect, it } from 'vitest';

import { buildTree, findTrail, type TreeNode } from '../../src';
import { demoEntries } from './demo';

describe('дерево workspace-demo', () => {
    const tree = buildTree(demoEntries());

    it('как на макете: docs, tasks и sprints со счётчиком, templates; служебное скрыто', () => {
        expect(tree.map((n) => n.label)).toEqual(['docs', 'tasks', 'sprints', 'templates']);
        expect(tree.find((n) => n.path === 'tasks')?.count).toBe(16);
        expect(tree.find((n) => n.path === 'sprints')?.count).toBe(4);
        expect(tree.find((n) => n.path === 'docs')?.count).toBeUndefined();
    });

    it('папки — подписями из index.md, документы — title, папки раньше файлов', () => {
        const docs = tree[0] as TreeNode;
        expect(docs.children.map((n) => n.label)).toEqual([
            'Архитектура',
            'Безопасная сделка',
            'Выплаты',
            'Медиация',
            'Сводки',
            'ADR',
            'Словарь терминов',
        ]);
        const payouts = docs.children.find((n) => n.path === 'docs/payouts') as TreeNode;
        expect(payouts.children.map((n) => n.label)).toEqual([
            'Расчёт комиссии',
            'Реквизиты исполнителей',
            'СБП — спецификация',
        ]);
        expect(payouts.children.map((n) => n.path)).not.toContain('docs/payouts/index.md');
        expect(payouts.children.map((n) => n.path)).not.toContain(
            'docs/payouts/payout-calculator.artifact.html',
        );
    });

    it('задачи — «номер · название», черновики — «Новая» в папке «Черновики»', () => {
        const tasks = tree[1] as TreeNode;
        expect(tasks.children[0]).toMatchObject({ label: 'Черновики', kind: 'folder' });
        expect(tasks.children[0]?.children[0]?.label).toBe(
            'Новая · Повторная отправка выплаты при ошибке банка',
        );
        expect(tasks.children[1]?.label).toBe('TASK-0131 · Импорт задач из старого трекера');
        expect(tasks.children.at(-1)?.label).toBe('TASK-0163 · Поиск по чату проекта');
        const sprints = tree[2] as TreeNode;
        expect(sprints.children.map((n) => n.label)).toEqual([
            '2026-S20',
            '2026-S21',
            '2026-S22',
            '2026-S23',
        ]);
        expect((tree[3] as TreeNode).children.map((n) => n.label)).toEqual(['bug', 'spec', 'task']);
    });

    it('«Показать всё»: служебные папки, файлы в корне, артефакты и index.md', () => {
        const all = buildTree(demoEntries(), { showAll: true });
        expect(all.slice(0, 4).map((n) => n.path)).toEqual([
            'docs',
            'tasks',
            'sprints',
            'templates',
        ]);
        expect(all.slice(4, 10).map((n) => n.path)).toEqual([
            '.gitlab',
            '.pixo',
            'agents',
            'availability',
            'comments',
            'views',
        ]);
        expect(new Set(all.slice(10).map((n) => n.path))).toEqual(
            new Set(['.aiignore', '.gitlab-ci.yml', 'access.yml', 'CLAUDE.md', 'workspace.yml']),
        );
        expect(all.find((n) => n.path === 'agents')?.hidden).toBe(true);
        const payouts = all[0]?.children.find((n) => n.path === 'docs/payouts');
        expect(payouts?.children.find((n) => n.name === 'index.md')?.hidden).toBe(true);
        expect(payouts?.children.find((n) => n.name.endsWith('.artifact.html'))).toMatchObject({
            hidden: true,
            label: 'payout-calculator.artifact.html',
        });
    });

    it('хлебные крошки', () => {
        expect(findTrail(tree, 'docs/payouts/sbp-spec.md').map((n) => n.label)).toEqual([
            'docs',
            'Выплаты',
            'СБП — спецификация',
        ]);
        expect(findTrail(tree, 'нет.md')).toEqual([]);
    });
});

describe('дерево: крайние случаи', () => {
    it('пустое пространство — только корни ТЗ; разделы — после них', () => {
        expect(buildTree([]).map((n) => n.label)).toEqual([
            'docs',
            'tasks',
            'sprints',
            'templates',
        ]);
        const tree = buildTree([{ path: 'finance/report.md', head: '# Отчёт\n' }], {
            sections: ['finance'],
        });
        expect(tree.map((n) => n.path)).toEqual([
            'docs',
            'tasks',
            'sprints',
            'templates',
            'finance',
        ]);
        expect(tree[4]?.children[0]?.label).toBe('Отчёт');
    });

    it('заголовок: title → первый # → имя файла; битый frontmatter не роняет дерево', () => {
        const tree = buildTree([
            { path: 'docs/a.md', head: '---\ntitle: Из title\n---\n# Из H1\n' },
            { path: 'docs/b.md', head: '# Из H1\n' },
            { path: 'docs/c.md', head: '---\na: [\n---\n' },
            { path: 'docs/d.md' },
            { path: 'docs/.hidden.md', head: '' },
            { path: 'tasks/TASK-0001.md', head: '---\nid: TASK-0001\n---\n' },
        ]);
        expect(tree[0]?.children.map((n) => n.label)).toEqual(['Из H1', 'Из title', 'c', 'd']);
        expect(tree[1]?.children[0]?.label).toBe('TASK-0001 · TASK-0001');
    });
});

describe('быстрое чтение заголовков', () => {
    it.each([
        ['---\ntitle: Простой   # комментарий\n---\n', 'Простой'],
        ['---\ntitle: "В кавычках: да"\n---\n', 'В кавычках: да'],
        ["---\ntitle: 'Одинарные ''кавычки'''\n---\n", "Одинарные 'кавычки'"],
        ['---\ntitle: |\n  Блоком\n---\n', 'Блоком'],
        // Битый frontmatter — подпись по имени файла, как при полном разборе.
        ['---\ntitle: "битая\n---\n# Из H1\n', 'a'],
        ["---\ntitle: 'без конца\n---\n# Из H1\n", 'a'],
        ['---\ntitle:\nowner: ivan\n---\n# Из H1\n', 'Из H1'],
        ['---\ntitle: "123"\n---\n', '123'],
        ['---\r\ntitle: CRLF\r\n---\r\n', 'CRLF'],
    ])('%j → %s', (head, label) => {
        expect(buildTree([{ path: 'docs/a.md', head }])[0]?.children[0]?.label).toBe(label);
    });

    it('номер задачи: null у черновика, сложное значение — полный разбор', () => {
        const tree = buildTree([
            {
                path: 'tasks/_drafts/01JBV4Q8R6KX2M9T3W5Y7Z0A1C.md',
                head: '---\nid: ~\ntitle: Черновик\n---\n',
            },
            { path: 'tasks/TASK-0001.md', head: '---\nid: [TASK-0001]\ntitle: Странная\n---\n' },
            { path: 'tasks/TASK-0002.md', head: '---\nid: "x\ntitle: битая\n---\n' },
        ]);
        expect(tree[1]?.children[0]?.children[0]?.label).toBe('Новая · Черновик');
        expect(tree[1]?.children[1]?.label).toBe('Новая · Странная');
        expect(tree[1]?.children[2]?.label).toBe('Новая · TASK-0002');
    });
});
