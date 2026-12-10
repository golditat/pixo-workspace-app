import type { TreeNode } from '@pixo/core';
import { flushPromises, mount } from '@vue/test-utils';
import { createPinia, setActivePinia } from 'pinia';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const tauri = vi.hoisted(() => ({ isTauri: vi.fn(() => false), invoke: vi.fn() }));
vi.mock('@tauri-apps/api/core', () => tauri);

import FileDialogs from '../src/files/FileDialogs.vue';
import FileTree from '../src/files/FileTree.vue';
import TreeItem from '../src/files/TreeItem.vue';
import { demoWorkspace, MemoryWorkspace, TauriWorkspace } from '../src/files/workspace-port';
import { createWorkspace, useWorkspaceStore } from '../src/stores/workspace';
import { WORKSPACE_KEY } from '../src/sync/workspace-config';

const FILES = {
    'workspace.yml': 'version: 1\nsections:\n  - { path: finance, repo: pixo/finance }\n',
    'docs/payouts/index.md': '---\ntitle: Выплаты\n---\n',
    'docs/payouts/sbp-spec.md': '---\ntitle: СБП — спецификация\n---\n# Выплаты\n',
    'docs/glossary.md': '---\ntitle: Словарь\n---\nСм. [[sbp-spec]] и [[sbp-spec#Поток]].\n',
    'tasks/TASK-0142.md':
        '---\nid: TASK-0142\ntitle: Выплаты через СБП\n---\nДетали — [[sbp-spec]].\n',
    'templates/spec.md': '---\ntitle: \ntype: spec\n---\n# Название\n\n## Зачем\n',
    'finance/report.md': '# Отчёт\n',
    'agents/triage.yml': 'name: x\n',
};

async function setup() {
    const store = useWorkspaceStore();
    const port = new MemoryWorkspace({ ...FILES });
    const changed = vi.fn();
    store.onChange = changed;
    await store.load(port);
    return { store, port, changed };
}

beforeEach(() => {
    setActivePinia(createPinia());
    window.localStorage.clear();
    tauri.isTauri.mockReturnValue(false);
    tauri.invoke.mockReset();
});

describe('store пространства', () => {
    it('дерево, разделы, шаблоны, имя', async () => {
        const { store } = await setup();
        expect(store.name).toBe('pixo-workspace');
        expect(store.tree.map((n) => n.path)).toEqual([
            'docs',
            'tasks',
            'sprints',
            'templates',
            'finance',
        ]);
        expect(store.sectionPaths).toEqual(['finance']);
        expect(store.templates).toEqual(['templates/spec.md']);
        expect(store.expanded.has('docs')).toBe(true);
        store.showAll = true;
        expect(store.tree.map((n) => n.path)).toContain('agents');
    });

    it('выбор файла раскрывает папки и даёт крошки; папка — место для нового документа', async () => {
        const { store } = await setup();
        expect(store.targetFolder()).toBe('docs');
        store.select('docs/payouts/sbp-spec.md');
        expect(store.expanded.has('docs/payouts')).toBe(true);
        expect(store.trail.map((n) => n.label)).toEqual(['docs', 'Выплаты', 'СБП — спецификация']);
        expect(store.targetFolder()).toBe('docs/payouts');
        expect(store.labelOf('docs/payouts')).toBe('Выплаты');
        expect(store.labelOf('нет/такого')).toBe('такого');
        store.toggle('docs/payouts');
        expect(store.expanded.has('docs/payouts')).toBe(false);
        store.toggle('templates', true);
        expect(store.targetFolder()).toBe('templates');
        store.toggle('tasks', true);
        expect(store.targetFolder()).toBe('docs');
    });

    it('что можно менять: документы, шаблоны, разделы, не корни и не задачи', async () => {
        const { store } = await setup();
        const node = (path: string) => ({
            kind: 'file' as const,
            path,
            name: '',
            label: '',
            children: [],
            hidden: false,
        });
        expect(store.editable(node('docs/payouts/sbp-spec.md'))).toBe(true);
        expect(store.editable(node('templates/spec.md'))).toBe(true);
        expect(store.editable(node('finance/report.md'))).toBe(true);
        expect(store.editable(node('docs'))).toBe(false);
        expect(store.editable(node('tasks/TASK-0142.md'))).toBe(false);
    });

    it('создание: пустой документ, из шаблона, папка', async () => {
        const { store, port, changed } = await setup();
        const path = await store.create('docs/payouts', 'Лимиты выплат', null);
        expect(path).toBe('docs/payouts/limity-vyplat.md');
        expect(await port.read(path)).toBe('---\ntitle: Лимиты выплат\n---\n# Лимиты выплат\n');
        expect(store.selected).toBe(path);
        expect(changed).toHaveBeenCalledTimes(1);

        const spec = await store.create('docs', 'Возвраты', 'templates/spec.md');
        expect(await port.read(spec)).toBe(
            '---\ntitle: Возвраты\ntype: spec\n---\n# Возвраты\n\n## Зачем\n',
        );

        const folder = await store.createFolder('docs', 'Медиация');
        expect(folder).toBe('docs/mediatsiya');
        expect(await port.read('docs/mediatsiya/index.md')).toBe('---\ntitle: Медиация\n---\n');
        expect(store.tree[0]?.children.map((n) => n.label)).toContain('Медиация');
    });

    it('переименование документа и папки: имя на диске и подпись', async () => {
        const { store, port } = await setup();
        store.select('docs/payouts/sbp-spec.md');
        const doc = store.trail.at(-1);
        if (!doc) throw new Error('нет узла');
        const to = await store.rename(doc, 'Выплаты по СБП');
        expect(to).toBe('docs/payouts/vyplaty-po-sbp.md');
        expect(await port.read(to)).toBe('---\ntitle: Выплаты по СБП\n---\n# Выплаты\n');
        expect(await port.read('docs/payouts/sbp-spec.md')).toBeNull();
        expect(store.selected).toBe(to);

        const folder = store.tree[0]?.children.find((n) => n.path === 'docs/payouts');
        if (!folder) throw new Error('нет папки');
        const renamed = await store.rename(folder, 'Payouts');
        expect(renamed).toBe('docs/payouts');
        expect(await port.read('docs/payouts/index.md')).toBe('---\ntitle: Payouts\n---\n');
        const moved = await store.rename(
            store.tree[0]?.children.find((n) => n.path === 'docs/payouts') ?? folder,
            'Деньги',
        );
        expect(moved).toBe('docs/dengi');
        expect(store.selected).toBe('docs/dengi/vyplaty-po-sbp.md');

        // Файл без frontmatter и не-Markdown.
        await port.write('docs/raw.md', 'просто текст');
        await port.write('docs/logo.png', 'x');
        await store.load();
        store.showAll = true;
        const raw = store.tree[0]?.children.find((n) => n.path === 'docs/raw.md');
        const logo = store.tree[0]?.children.find((n) => n.path === 'docs/logo.png');
        if (!raw || !logo) throw new Error('нет файлов');
        expect(await port.read(await store.rename(raw, 'Сырой'))).toBe(
            '---\ntitle: Сырой\n---\nпросто текст',
        );
        expect(await store.rename(logo, 'Логотип')).toBe('docs/logotip.png');
    });

    it('перенос перетаскиванием: только внутри своего корня, не в себя', async () => {
        const { store, port } = await setup();
        store.select('docs/glossary.md');
        expect(await store.move('docs/glossary.md', 'docs/payouts')).toBe(
            'docs/payouts/glossary.md',
        );
        expect(store.selected).toBe('docs/payouts/glossary.md');
        expect(await port.read('docs/glossary.md')).toBeNull();
        expect(await store.move('docs/payouts/glossary.md', 'templates')).toBeNull();
        expect(await store.move('docs/payouts', 'docs/payouts')).toBeNull();
        expect(await store.move('docs/payouts/glossary.md', 'docs/payouts')).toBeNull();
        await port.write('docs/sbp-spec.md', 'двойник');
        await store.load();
        expect(await store.move('docs/sbp-spec.md', 'docs/payouts')).toBeNull();
    });

    it('удаление: сколько ссылок станет битыми, затем удаление', async () => {
        const { store, port } = await setup();
        const impact = await store.impactOf('docs/payouts/sbp-spec.md');
        expect(impact).toEqual({
            files: ['docs/payouts/sbp-spec.md'],
            links: 3,
            sources: ['docs/glossary.md', 'tasks/TASK-0142.md'],
        });
        store.select('docs/payouts/sbp-spec.md');
        await store.remove('docs/payouts');
        expect(await port.read('docs/payouts/sbp-spec.md')).toBeNull();
        expect(store.selected).toBeNull();
    });

    it('без пространства операции не делают ничего', async () => {
        const store = useWorkspaceStore();
        await store.load(null);
        expect(store.tree.map((n) => n.path)).toEqual(['docs', 'tasks', 'sprints', 'templates']);
        await expect(store.create('docs', 'x', null)).rejects.toThrow('не подключено');
        await expect(store.createFolder('docs', 'x')).rejects.toThrow('не подключено');
        const node = {
            kind: 'file' as const,
            path: 'docs/a.md',
            name: 'a.md',
            label: 'a',
            children: [],
            hidden: false,
        };
        await expect(store.rename(node, 'b')).rejects.toThrow('не подключено');
        expect(await store.move('docs/a.md', 'docs/b')).toBeNull();
        await store.remove('docs/a.md');
        expect((await store.impactOf('docs/a.md')).files).toEqual([]);
    });
});

describe('store пространства: редактор', () => {
    it('текст открытого файла, подсказки, участники, разрешение ссылок', async () => {
        const { store, port } = await setup();
        await port.write('access.yml', 'members:\n  ivan-petrov: { role: lead }\n');
        await store.load();
        expect(store.members).toEqual([{ login: 'ivan-petrov', role: 'lead' }]);
        expect(store.links.map((l) => l.target)).toEqual(
            expect.arrayContaining(['sbp-spec', 'TASK-0142', 'glossary']),
        );
        expect(store.resolve('sbp-spec')).toBe(true);
        expect(store.resolve('нет')).toBe(false);
        store.select('docs/glossary.md');
        await flushPromises();
        expect(store.openText).toBe(FILES['docs/glossary.md']);
        store.selected = null;
        await flushPromises();
        expect(store.openText).toBeNull();
    });

    it('переход по ссылке', async () => {
        const { store } = await setup();
        expect(store.openLink('TASK-0142')).toBe(true);
        expect(store.selected).toBe('tasks/TASK-0142.md');
        expect(store.openLink('нет-такого')).toBe(false);
    });

    it('сохранение из редактора: на диск, текст открытого файла, коммит по бездействию', async () => {
        const { store, port, changed } = await setup();
        store.select('docs/glossary.md');
        await flushPromises();
        await store.save('docs/glossary.md', 'новый текст');
        expect(await port.read('docs/glossary.md')).toBe('новый текст');
        expect(store.openText).toBe('новый текст');
        expect(changed).toHaveBeenCalled();
        await store.save('docs/other.md', 'x');
        expect(store.openText).toBe('новый текст');
    });

    it('задача из выделения — черновик и ссылка', async () => {
        const { store, port } = await setup();
        const link = await store.createTaskFromSelection(
            'Повторять выплату при ошибке',
            'ivan-petrov',
        );
        expect(link).toMatch(/^\[\[draft:[0-9A-Z]{26}\]\]$/);
        const path = `tasks/_drafts/${(link ?? '').slice(8, -2)}.md`;
        expect(await port.read(path)).toContain('title: Повторять выплату при ошибке');
        expect(await store.createTaskFromSelection('ок', 'a')).toBeNull();
        await store.load(null);
        expect(await store.createTaskFromSelection('Без пространства', 'a')).toBeNull();
        await store.save('docs/a.md', 'x');
    });
});

describe('store пространства: ссылки при переименовании', () => {
    it('переименование документа переписывает ссылки и отдаёт одну группу на коммит', async () => {
        const { store, port } = await setup();
        const groups: { paths: string[]; summary: string }[] = [];
        store.onGroup = (g) => groups.push(g);
        expect(store.graph.backlinks('docs/payouts/sbp-spec.md').map((b) => b.source)).toEqual([
            'docs/glossary.md',
            'tasks/TASK-0142.md',
        ]);
        store.select('docs/payouts/sbp-spec.md');
        const doc = store.trail.at(-1);
        if (!doc) throw new Error('нет узла');
        const to = await store.rename(doc, 'Выплаты по СБП');
        expect(await port.read('docs/glossary.md')).toBe(
            '---\ntitle: Словарь\n---\nСм. [[vyplaty-po-sbp]] и [[vyplaty-po-sbp#Поток]].\n',
        );
        expect(await port.read('tasks/TASK-0142.md')).toContain('Детали — [[vyplaty-po-sbp]].');
        expect(store.lastRewrite).toEqual({ links: 3, files: 2 });
        expect(groups).toEqual([
            {
                paths: ['docs/payouts/sbp-spec.md', to, 'docs/glossary.md', 'tasks/TASK-0142.md'],
                summary: 'docs: rename payouts/sbp-spec → payouts/vyplaty-po-sbp',
            },
        ]);
        expect(store.graph.broken()).toEqual([]);
        expect(store.graph.backlinks(to)).toHaveLength(2);
    });

    it('перенос папки — ссылки на файлы внутри обновлены, удаление папки — одной группой', async () => {
        const { store, port } = await setup();
        const groups: { paths: string[]; summary: string }[] = [];
        store.onGroup = (g) => groups.push(g);
        await port.write('docs/glossary.md', 'См. [[payouts/sbp-spec]].\n');
        await store.load();
        await store.createFolder('docs', 'Архив');
        groups.length = 0;
        expect(await store.move('docs/payouts', 'docs/arhiv')).toBe('docs/arhiv/payouts');
        expect(await port.read('docs/glossary.md')).toBe('См. [[arhiv/payouts/sbp-spec]].\n');
        expect(groups[0]?.summary).toBe('docs: move payouts → arhiv/payouts');

        await store.remove('docs/arhiv');
        expect(groups.at(-1)?.summary).toBe('docs: delete arhiv');
        expect(groups.at(-1)?.paths).toEqual(
            expect.arrayContaining(['docs/arhiv/index.md', 'docs/arhiv/payouts/sbp-spec.md']),
        );
    });

    it('сохранение обновляет граф', async () => {
        const { store } = await setup();
        await store.save('docs/glossary.md', 'Без ссылок.\n');
        expect(store.graph.backlinks('docs/payouts/sbp-spec.md').map((b) => b.source)).toEqual([
            'tasks/TASK-0142.md',
        ]);
        expect((await store.impactOf('docs/payouts/sbp-spec.md')).links).toBe(1);
    });
});

describe('откуда берутся файлы', () => {
    it('в браузере — workspace-demo из fixtures', async () => {
        const port = createWorkspace();
        expect(port).toBeInstanceOf(MemoryWorkspace);
        const entries = await demoWorkspace().snapshot();
        expect(entries.map((e) => e.path)).toContain('docs/payouts/sbp-spec.md');
        expect(entries.map((e) => e.path)).toContain('.aiignore');
        expect(entries.find((e) => e.path === 'workspace.yml')?.head).toBeNull();
    });

    it('в Tauri — команды Rust, если пространство подключено', async () => {
        tauri.isTauri.mockReturnValue(true);
        expect(createWorkspace()).toBeNull();
        window.localStorage.setItem(
            WORKSPACE_KEY,
            JSON.stringify({
                path: '/Users/demo/pixo-workspace',
                host: { kind: 'gitlab' },
                author: { name: 'a', email: 'a@x' },
            }),
        );
        const port = createWorkspace() as TauriWorkspace;
        expect(port).toBeInstanceOf(TauriWorkspace);
        expect(port.name).toBe('pixo-workspace');
        tauri.invoke.mockResolvedValue(null);
        await port.snapshot();
        await port.read('a.md');
        await port.write('a.md', 'x');
        await port.move('a.md', 'b.md');
        await port.remove('b.md');
        tauri.invoke.mockResolvedValueOnce({ 'a.md': 'текст', 'нет.md': null });
        expect(await port.readMany(['a.md', 'нет.md'])).toEqual(new Map([['a.md', 'текст']]));
        const path = '/Users/demo/pixo-workspace';
        expect(tauri.invoke.mock.calls).toEqual([
            ['repo_snapshot', { path }],
            ['repo_read_work', { path, file: 'a.md' }],
            ['repo_write_work', { path, file: 'a.md', text: 'x' }],
            ['repo_move', { path, from: 'a.md', to: 'b.md' }],
            ['repo_remove', { path, file: 'b.md' }],
            ['repo_read_many', { path, files: ['a.md', 'нет.md'] }],
        ]);
    });

    it('память: перенос в занятое место — ошибка', async () => {
        const port = new MemoryWorkspace({ 'a.md': '1', 'b.md': '2' });
        await expect(port.move('a.md', 'b.md')).rejects.toThrow('уже существует');
    });
});

describe('компоненты дерева', () => {
    const doc = {
        kind: 'file' as const,
        path: 'docs/a.md',
        name: 'a.md',
        label: 'Документ',
        children: [],
        hidden: false,
    };
    const folder = {
        kind: 'folder' as const,
        path: 'docs',
        name: 'docs',
        label: 'docs',
        children: [doc],
        hidden: false,
    };

    function mountItem(node: TreeNode = folder, extra: Record<string, unknown> = {}) {
        return mount(TreeItem, {
            props: {
                node,
                level: 1,
                selected: null,
                expanded: new Set(['docs']),
                canEdit: () => true,
                ...extra,
            },
        });
    }

    it('папка: раскрыта, стрелки и Enter; файл: выбор, F2, Delete', async () => {
        const item = mountItem();
        expect(item.get('li').attributes('aria-expanded')).toBe('true');
        const buttons = item.findAll('.tree-item__main');
        await buttons[0]?.trigger('keydown', { key: 'ArrowLeft' });
        await buttons[0]?.trigger('keydown', { key: 'ArrowRight' });
        await buttons[0]?.trigger('keydown', { key: 'Enter' });
        await buttons[0]?.trigger('keydown', { key: 'x' });
        expect(item.emitted('toggle')).toEqual([['docs', false], ['docs', true], ['docs']]);
        await buttons[1]?.trigger('click');
        await buttons[1]?.trigger('keydown', { key: 'F2' });
        await buttons[1]?.trigger('keydown', { key: 'Delete' });
        await buttons[1]?.trigger('keydown', { key: ' ' });
        expect(item.emitted('select')).toEqual([['docs/a.md'], ['docs/a.md']]);
        expect(item.emitted('rename')?.[0]?.[0]).toMatchObject({ path: 'docs/a.md' });
        expect(item.emitted('remove')?.[0]?.[0]).toMatchObject({ path: 'docs/a.md' });
        await item.findAll('.tree-item__action')[1]?.trigger('click');
        await item.findAll('.tree-item__action')[0]?.trigger('click');
        expect(item.emitted('rename')).toHaveLength(2);
        expect(item.emitted('remove')).toHaveLength(2);
    });

    it('перетаскивание файла на папку', async () => {
        const item = mountItem();
        const store = new Map<string, string>();
        const dataTransfer = {
            types: ['text/x-pixo-path'],
            setData: (k: string, v: string) => store.set(k, v),
            getData: (k: string) => store.get(k) ?? '',
            effectAllowed: '',
        };
        const rows = item.findAll('.tree-item__row');
        await rows[1]?.trigger('dragstart', { dataTransfer });
        await rows[0]?.trigger('dragover', { dataTransfer });
        expect(rows[0]?.classes()).toContain('tree-item__row--drop');
        await rows[0]?.trigger('dragleave');
        await rows[0]?.trigger('drop', { dataTransfer });
        expect(item.emitted('move')).toEqual([['docs/a.md', 'docs']]);
        // На файл не бросают, без данных — ничего.
        await rows[1]?.trigger('dragover', { dataTransfer });
        await rows[1]?.trigger('drop', { dataTransfer });
        await rows[0]?.trigger('drop', { dataTransfer: { types: [], getData: () => '' } });
        await rows[0]?.trigger('dragover', { dataTransfer: { types: [] } });
        expect(item.emitted('move')).toHaveLength(1);
    });

    it('нельзя менять — нет кнопок и перетаскивания', async () => {
        const item = mountItem(doc, { canEdit: () => false, selected: 'docs/a.md' });
        expect(item.find('.tree-item__actions').exists()).toBe(false);
        expect(item.get('.tree-item__row').attributes('draggable')).toBe('false');
        await item.get('.tree-item__main').trigger('keydown', { key: 'F2' });
        await item.get('.tree-item__row').trigger('dragstart', { dataTransfer: null });
        expect(item.emitted('rename')).toBeUndefined();
        expect(item.get('li').attributes('aria-selected')).toBe('true');
    });

    it('колонка: имя, ветка, «+», «Показать всё», статус', async () => {
        const tree = mount(FileTree, {
            props: {
                name: 'pixo-workspace',
                tree: [{ ...folder, path: 'tasks', label: 'tasks', count: 16 }],
                selected: null,
                expanded: new Set<string>(),
                showAll: false,
                canEdit: () => false,
                syncStatus: 'Синхронизировано 2 минуты назад',
                syncTone: 'ok',
            },
        });
        expect(tree.text()).toContain('PIXO-WORKSPACE');
        expect(tree.text()).toContain('main');
        expect(tree.get('[aria-label="16 файлов"]').text()).toBe('16');
        expect(tree.get('[role="status"]').text()).toBe('Синхронизировано 2 минуты назад');
        await tree.get('[aria-label="Создать документ"]').trigger('click');
        await tree.get('.file-tree__show-all').trigger('click');
        expect(tree.emitted('create')).toHaveLength(1);
        expect(tree.emitted('update:showAll')).toEqual([[true]]);
        await tree.setProps({ showAll: true, syncTone: 'none' });
        expect(tree.text()).toContain('Скрыть служебное');
        expect(tree.get('[role="status"]').find('svg').exists()).toBe(false);
    });
});

describe('диалоги операций', () => {
    afterEach(() => {
        document.body.innerHTML = '';
    });

    const node = {
        kind: 'file' as const,
        path: 'docs/a.md',
        name: 'a.md',
        label: 'Документ',
        children: [],
        hidden: false,
    };

    function button(text: RegExp): HTMLButtonElement | undefined {
        return [...document.body.querySelectorAll('button')].find((b) =>
            text.test((b.textContent ?? '').trim()),
        );
    }

    it('создать документ из шаблона или папку', async () => {
        const wrapper = mount(FileDialogs, {
            props: { dialog: null, templates: ['templates/spec.md'] },
            attachTo: document.body,
        });
        await wrapper.setProps({
            dialog: { kind: 'create', folder: 'docs/payouts', folderLabel: 'Выплаты' },
        });
        await flushPromises();
        expect(document.body.textContent).toContain('В папке «Выплаты»');
        expect(button(/^Создать$/)?.disabled).toBe(true);
        const input = document.body.querySelector<HTMLInputElement>('input[type=text]');
        if (!input) throw new Error('нет поля');
        input.value = 'Лимиты';
        input.dispatchEvent(new Event('input'));
        button(/^spec$/)?.click();
        await flushPromises();
        button(/^Создать$/)?.click();
        expect(wrapper.emitted('submit')?.[0]).toEqual([
            { title: 'Лимиты', template: 'templates/spec.md', folder: false, form: null, file: null },
        ]);

        button(/^Пустой$/)?.click();
        button(/^Папка$/)?.click();
        await flushPromises();
        expect(document.body.textContent).toContain('Название папки');
        button(/^Создать$/)?.click();
        expect(wrapper.emitted('submit')?.[1]).toEqual([
            { title: 'Лимиты', template: null, folder: true, form: null, file: null },
        ]);
        button(/^Отмена$/)?.click();
        expect(wrapper.emitted('close')).toHaveLength(1);
        wrapper.unmount();
    });

    it('переименовать и удалить', async () => {
        const wrapper = mount(FileDialogs, { props: { dialog: null }, attachTo: document.body });
        await wrapper.setProps({ dialog: { kind: 'rename', node } });
        await flushPromises();
        expect(document.body.querySelector<HTMLInputElement>('input')?.value).toBe('Документ');
        button(/^Переименовать$/)?.click();
        expect(wrapper.emitted('submit')?.[0]).toEqual([
            { title: 'Документ', template: null, folder: false, form: null, file: null },
        ]);

        await wrapper.setProps({
            dialog: { kind: 'delete', node, files: 1, links: 3, sources: ['a', 'b'] },
        });
        await flushPromises();
        expect(document.body.textContent).toContain('3 ссылки станут битыми — в 2 файлах');
        button(/^Удалить$/)?.click();
        expect(wrapper.emitted('submit')).toHaveLength(2);

        await wrapper.setProps({
            dialog: {
                kind: 'delete',
                node: { ...node, kind: 'folder' },
                files: 5,
                links: 0,
                sources: [],
            },
        });
        await flushPromises();
        expect(document.body.textContent).toContain('и всё внутри — 5 файлов');
        expect(document.body.textContent).toContain('Ссылок на это нет');
        await wrapper.setProps({ dialog: { kind: 'folder', folder: 'docs', folderLabel: 'docs' } });
        await flushPromises();
        expect(document.body.textContent).toContain('Название папки');
        await wrapper.setProps({ dialog: { kind: 'rename', node: { ...node, kind: 'folder' } } });
        await flushPromises();
        expect(document.body.textContent).toContain('Переименовать папку');
        await wrapper.setProps({ dialog: null });
        wrapper.unmount();
    });
});
