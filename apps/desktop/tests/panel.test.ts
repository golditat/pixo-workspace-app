import { flushPromises, mount } from '@vue/test-utils';
import { createPinia, setActivePinia } from 'pinia';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const tauri = vi.hoisted(() => ({ isTauri: vi.fn(() => false), invoke: vi.fn() }));
vi.mock('@tauri-apps/api/core', () => tauri);
vi.mock('mermaid', () => ({
    default: {
        initialize: vi.fn(),
        render: vi.fn((_id: string, source: string) =>
            source.includes('ошибка')
                ? Promise.reject(new Error('Parse error'))
                : Promise.resolve({ svg: `<svg data-src="${source.trim()}"></svg>` }),
        ),
    },
}));

import { ChartWidget, MermaidWidget, renderChart } from '../src/editor/blocks';
import CompareDialog from '../src/files/CompareDialog.vue';
import DocPanel from '../src/files/DocPanel.vue';
import type { HistoryEntry } from '../src/files/types';
import { MemoryWorkspace, TauriWorkspace } from '../src/files/workspace-port';
import { useWorkspaceStore } from '../src/stores/workspace';

const NOW = Date.UTC(2026, 10, 4, 12);

function entry(patch: Partial<HistoryEntry>): HistoryEntry {
    return {
        commit: 'a'.repeat(40),
        path: 'docs/a.md',
        author: 'Иван Петров',
        email: '',
        time: NOW / 1000 - 7200,
        summary: 'Уточнён поток выплаты',
        agent: null,
        ...patch,
    };
}

beforeEach(() => {
    setActivePinia(createPinia());
    tauri.invoke.mockReset();
});

afterEach(() => {
    document.body.innerHTML = '';
});

describe('правая панель документа', () => {
    const tasks = [
        {
            path: 'tasks/TASK-0142.md',
            id: 'TASK-0142',
            title: 'Выплаты через СБП',
            status: { id: 'in-progress', label: 'В работе', tone: 'success' as const },
        },
    ];
    const backlinks = [{ path: 'docs/c.md', label: 'Расчёт комиссии' }];
    const history = [
        entry({}),
        entry({
            commit: 'b'.repeat(40),
            agent: 'digest',
            author: 'bot',
            summary: 'Добавлена ссылка на TASK-0147',
            time: NOW / 1000 - 86400 * 1.2,
        }),
        entry({
            commit: 'c'.repeat(40),
            author: 'Мария Смирнова',
            summary: 'Пример расчёта',
            time: NOW / 1000 - 86400 * 3,
        }),
        entry({
            commit: 'd'.repeat(40),
            summary: 'Создан документ',
            time: NOW / 1000 - 86400 * 10,
        }),
    ];
    const author = (e: HistoryEntry) => (e.agent ? 'Агент сводок' : e.author);

    it('как на макете: задачи со статусом, обратные ссылки со счётчиком, три записи истории', async () => {
        const panel = mount(DocPanel, { props: { tasks, backlinks, history, author, now: NOW } });
        expect(panel.text()).toContain('Связанные задачи');
        expect(panel.text()).toContain('TASK-0142');
        expect(panel.text()).toContain('В работе');
        expect(panel.text()).toContain('Обратные ссылки · 1');
        expect(panel.text()).toContain('Иван Петров · 2 часа назад');
        expect(panel.text()).toContain('Агент сводок · вчера');
        expect(panel.text()).toContain('Мария Смирнова · 3 дня назад');
        expect(panel.text()).not.toContain('Создан документ');
        await panel
            .findAll('button')
            .find((b) => b.text().includes('Вся история'))
            ?.trigger('click');
        expect(panel.text()).toContain('Создан документ');
        await panel
            .findAll('button')
            .find((b) => b.text().includes('Свернуть'))
            ?.trigger('click');

        await panel.get('.doc-panel__task').trigger('click');
        await panel.get('.doc-panel__link').trigger('click');
        const buttons = panel.findAll('.doc-panel__action');
        await buttons[0]?.trigger('click');
        await buttons[1]?.trigger('click');
        expect(panel.emitted('open')).toEqual([['tasks/TASK-0142.md'], ['docs/c.md']]);
        expect(panel.emitted('compare')?.[0]?.[0]).toMatchObject({ commit: 'a'.repeat(40) });
        expect(panel.emitted('revert')?.[0]?.[0]).toMatchObject({ commit: 'a'.repeat(40) });
    });

    it('пустые секции скрыты, история без коммитов — подсказка', () => {
        const panel = mount(DocPanel, { props: { tasks: [], backlinks: [], history: [], author } });
        expect(panel.text()).not.toContain('Связанные задачи');
        expect(panel.text()).not.toContain('Обратные ссылки');
        expect(panel.text()).toContain('появится после первого коммита');
    });
});

describe('сравнение версий', () => {
    it('строки «было / стало» и «Вернуть эту версию»', async () => {
        const dialog = mount(CompareDialog, {
            props: { comparison: null },
            attachTo: document.body,
        });
        await dialog.setProps({
            comparison: { title: 'Сравнение', before: 'a\nb', after: 'a\nc' },
        });
        await flushPromises();
        const lines = [...document.body.querySelectorAll('.compare__line')].map((el) => [
            el.className.split('--')[1],
            el.textContent?.trim(),
        ]);
        expect(lines).toEqual([
            ['same', 'a'],
            ['del', '− b'],
            ['add', '+ c'],
        ]);
        [...document.body.querySelectorAll('button')]
            .find((b) => b.textContent?.includes('Вернуть'))
            ?.click();
        [...document.body.querySelectorAll('button')]
            .find((b) => b.textContent?.trim() === 'Закрыть')
            ?.click();
        expect(dialog.emitted('revert')).toHaveLength(1);
        expect(dialog.emitted('close')).toHaveLength(1);
        await dialog.setProps({ comparison: { title: 'То же', before: 'x', after: 'x' } });
        await flushPromises();
        expect(document.body.textContent).toContain('Версия совпадает с текущим текстом');
        dialog.unmount();
    });
});

describe('графики и схемы', () => {
    const model = {
        type: 'bar' as const,
        title: 'Выплата',
        categories: ['50 000 ₽', '142 000 ₽'],
        series: [
            { name: 'С подпиской', values: [43500, 123540] },
            { name: 'Без подписки', values: [42500, null] },
        ],
        max: 150000,
        ticks: [0, 50000, 100000, 150000],
    };

    it('столбцы: легенда для двух рядов, подсказки, пропуск — без столбца, цвета из токенов', () => {
        const chart = renderChart(model);
        expect(chart.querySelector('.cm-chart__title')?.textContent).toBe('Выплата');
        expect(
            [...chart.querySelectorAll('.cm-chart__legend-item')].map((el) => el.textContent),
        ).toEqual(['С подпиской', 'Без подписки']);
        const bars = chart.querySelectorAll('path');
        expect(bars).toHaveLength(3);
        expect(bars[0]?.getAttribute('style')).toBe('fill: var(--chart-1)');
        expect(bars[1]?.getAttribute('style')).toBe('fill: var(--chart-2)');
        expect(bars[2]?.getAttribute('style')).toBe('fill: var(--chart-1)');
        expect(bars[0]?.querySelector('title')?.textContent).toBe(
            `50 000 ₽ — С подпиской: ${new Intl.NumberFormat('ru-RU').format(43500)}`,
        );
        expect(chart.querySelectorAll('line')).toHaveLength(4);
    });

    it('линия: маркеры, один ряд — без легенды, без заголовка', () => {
        const chart = renderChart({
            ...model,
            type: 'line',
            title: null,
            series: [model.series[0] as (typeof model.series)[0]],
        });
        expect(chart.querySelector('.cm-chart__legend')).toBeNull();
        expect(chart.querySelector('.cm-chart__title')).toBeNull();
        expect(chart.querySelector('polyline')?.getAttribute('points')).toMatch(/^\d/);
        expect(chart.querySelectorAll('circle')).toHaveLength(2);
        const empty = renderChart({
            ...model,
            categories: [],
            series: [{ name: 'x', values: [] }],
            max: 0,
            ticks: [0],
        });
        expect(empty.querySelectorAll('path')).toHaveLength(0);
    });

    it('виджет графика: по таблице документа или с понятной ошибкой', () => {
        const doc = '| a | b |\n| --- | --- |\n| x | 1 |\n';
        expect(new ChartWidget('type: bar', doc).toDOM().querySelector('svg')).not.toBeNull();
        expect(new ChartWidget('table: 5', doc).toDOM().textContent).toBe(
            'График не построен: Нет таблицы «5»',
        );
        expect(new ChartWidget('a', doc).eq(new ChartWidget('a', doc))).toBe(true);
        expect(new ChartWidget('a', doc).ignoreEvent()).toBe(false);
    });

    it('схема Mermaid: рисуется, повтор — из кэша, ошибка — сообщением', async () => {
        const widget = new MermaidWidget('flowchart LR\n A --> B\n');
        const box = widget.toDOM();
        expect(box.textContent).toBe('Схема рисуется…');
        await flushPromises();
        await new Promise((resolve) => setTimeout(resolve, 0));
        expect(box.innerHTML).toContain('<svg');
        expect(new MermaidWidget('flowchart LR\n A --> B\n').toDOM().innerHTML).toContain('<svg');
        const broken = new MermaidWidget('ошибка').toDOM();
        await flushPromises();
        await new Promise((resolve) => setTimeout(resolve, 0));
        expect(broken.textContent).toBe('Схема не отрисовалась: Parse error');
        expect(widget.eq(new MermaidWidget('flowchart LR\n A --> B\n'))).toBe(true);
        expect(widget.ignoreEvent()).toBe(false);
    });
});

describe('история в хранилище и store', () => {
    it('демо: каждая запись — версия, история идёт за файлом при переносе', async () => {
        let now = NOW;
        const port = new MemoryWorkspace({ 'docs/a.md': 'v1' }, 'demo', () => now);
        now += 60_000;
        await port.write('docs/a.md', 'v2');
        const history = await port.history('docs/a.md');
        expect(history.map((h) => [h.summary, h.author])).toEqual([
            ['Правка в приложении', 'Вы'],
            ['Пространство Pixo: демо-данные', 'Pixo Demo'],
        ]);
        expect(await port.readAtCommit(history[1]?.commit ?? '', 'docs/a.md')).toBe('v1');
        expect(await port.readAtCommit('нет', 'docs/a.md')).toBeNull();
        await port.move('docs/a.md', 'docs/b.md');
        expect(await port.history('docs/b.md', 1)).toHaveLength(1);
        expect(await port.history('docs/a.md')).toEqual([]);
    });

    it('Tauri: команды истории', async () => {
        const port = new TauriWorkspace('/demo');
        tauri.invoke.mockResolvedValue([]);
        await port.history('docs/a.md');
        await port.readAtCommit('abc', 'docs/a.md');
        expect(tauri.invoke.mock.calls).toEqual([
            ['repo_file_history', { path: '/demo', file: 'docs/a.md', limit: 50 }],
            ['repo_read_at_commit', { path: '/demo', commit: 'abc', file: 'docs/a.md' }],
        ]);
    });

    it('store: связанные задачи, обратные ссылки, автор истории, сравнение и откат одним коммитом', async () => {
        const store = useWorkspaceStore();
        const port = new MemoryWorkspace({
            'workspace.yml': 'statuses:\n  - { id: in-progress, label: В работе, tone: success }\n',
            'agents/digest.yml': 'name: Агент сводок\n',
            'agents/broken.yml': 'a: [',
            'docs/spec.md': '# Спека\n\n[[TASK-0142]]\n',
            'docs/other.md': 'См. [[spec]].',
            'sprints/2026-S22.md': '[[spec]]',
            'tasks/TASK-0142.md':
                '---\nid: TASK-0142\ntitle: Выплаты\nstatus: in-progress\n---\n[[spec]]\n',
        });
        const groups: { summary: string }[] = [];
        store.onGroup = (g) => groups.push(g);
        await store.load(port);
        store.select('docs/spec.md');
        await flushPromises();
        expect(store.linkedTasks).toEqual([
            {
                path: 'tasks/TASK-0142.md',
                id: 'TASK-0142',
                title: 'Выплаты',
                status: { id: 'in-progress', label: 'В работе', tone: 'success' },
            },
        ]);
        expect(store.backlinkItems).toEqual([
            { path: 'docs/other.md', label: 'other' },
            { path: 'sprints/2026-S22.md', label: 'Спринт 2026-S22' },
        ]);
        expect(store.history).toHaveLength(1);
        const first = store.history[0] as HistoryEntry;
        expect(store.historyAuthor(first)).toBe('Pixo Demo');
        expect(store.historyAuthor({ ...first, agent: 'digest' })).toBe('Агент сводок');
        expect(store.historyAuthor({ ...first, agent: 'новый' })).toBe('Агент новый');

        await store.save('docs/spec.md', '# Спека v2\n');
        expect(store.history).toHaveLength(2);
        expect(await store.compareWith(first)).toEqual({
            before: '# Спека\n\n[[TASK-0142]]\n',
            after: '# Спека v2\n',
        });
        await store.revert(first);
        expect(await port.read('docs/spec.md')).toBe('# Спека\n\n[[TASK-0142]]\n');
        expect(store.openText).toBe('# Спека\n\n[[TASK-0142]]\n');
        expect(groups.at(-1)?.summary).toBe(`docs: revert spec to ${first.commit.slice(0, 7)}`);

        store.selected = null;
        await flushPromises();
        expect(store.linkedTasks).toEqual([]);
        expect(store.backlinkItems).toEqual([]);
        expect(store.history).toEqual([]);
        await store.revert(first);
    });
});
