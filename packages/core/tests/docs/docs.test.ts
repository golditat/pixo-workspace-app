import { describe, expect, it } from 'vitest';

import {
    buildChart,
    cellNumber,
    DEFAULT_STATUSES,
    findTables,
    lineDiff,
    statusInfo,
    workspaceStatuses,
} from '../../src';

describe('сравнение версий', () => {
    it('общие, удалённые и добавленные строки', () => {
        expect(lineDiff('a\nb\nc', 'a\nB\nc\nd')).toEqual([
            { kind: 'same', text: 'a' },
            { kind: 'del', text: 'b' },
            { kind: 'add', text: 'B' },
            { kind: 'same', text: 'c' },
            { kind: 'add', text: 'd' },
        ]);
        expect(lineDiff('x', 'x')).toEqual([{ kind: 'same', text: 'x' }]);
        expect(lineDiff('a\nb', '')).toEqual([
            { kind: 'del', text: 'a' },
            { kind: 'del', text: 'b' },
            { kind: 'add', text: '' },
        ]);
    });

    it('очень большие файлы — без поиска общих строк', () => {
        const big = Array.from({ length: 2100 }, (_, i) => `строка ${i}`).join('\n');
        const result = lineDiff(big, `${big}\nещё`);
        expect(result.filter((l) => l.kind === 'del')).toHaveLength(2100);
    });
});

const DOC = `# Выплаты

## Пример расчёта

| Сумма сделки | С подпиской, 13 % | Без подписки, 15 % | Заметка |
| --- | ---: | ---: | --- |
| 50 000 ₽ | 43 500 ₽ | 42 500 ₽ | малая |
| 142 000 ₽ | 123 540 ₽ | 120 700 ₽ | средняя |
| 300 000 ₽ | 261 000 ₽ | — | крупная |

\`\`\`
| не | таблица |
| --- | --- |
\`\`\`

## Сроки

| Этап | Дни |
| --- | --- |
| Приёмка | 3 |
| Выплата | 1,5 |
`;

describe('таблицы и числа', () => {
    it('таблицы с разделами, код пропускается', () => {
        const tables = findTables(DOC);
        expect(tables.map((t) => [t.section, t.header[0], t.rows.length])).toEqual([
            ['Пример расчёта', 'Сумма сделки', 3],
            ['Сроки', 'Этап', 2],
        ]);
    });

    it.each([
        ['142 000 ₽', 142000],
        ['13 %', 13],
        ['1,5', 1.5],
        ['-7', -7],
        ['—', null],
        ['малая', null],
        ['1 200', 1200],
    ])('%s → %s', (cell, value) => {
        expect(cellNumber(cell)).toBe(value);
    });
});

describe('график из таблицы', () => {
    it('столбцы по разделу: числовые колонки — ряды, пропуски — null, круглые деления', () => {
        const chart = buildChart(
            'type: bar\ntable: Пример расчёта\ntitle: Выплата исполнителю',
            DOC,
        );
        if ('error' in chart) throw new Error(chart.error);
        expect(chart.categories).toEqual(['50 000 ₽', '142 000 ₽', '300 000 ₽']);
        expect(chart.series).toEqual([
            { name: 'С подпиской, 13 %', values: [43500, 123540, 261000] },
            { name: 'Без подписки, 15 %', values: [42500, 120700, null] },
        ]);
        expect(chart.ticks).toEqual([0, 100000, 200000, 300000]);
        expect(chart.max).toBe(300000);
        expect(chart.title).toBe('Выплата исполнителю');
    });

    it('линия по номеру таблицы и выбранной колонке', () => {
        const chart = buildChart('type: line\ntable: 2\nx: Этап\ny: Дни', DOC);
        expect(chart).toMatchObject({
            type: 'line',
            categories: ['Приёмка', 'Выплата'],
            series: [{ name: 'Дни', values: [3, 1.5] }],
        });
        expect(buildChart('', DOC)).toMatchObject({ type: 'bar', title: null });
    });

    it.each([
        ['a: [', 'не YAML'],
        ['type: pie', 'bar или line'],
        ['table: [1]', 'номер или заголовок'],
        ['table: 9', 'Нет таблицы'],
        ['table: Нет такого', 'Нет таблицы'],
        ['x: Нет', 'Нет колонки'],
        ['y: [Нет]', 'Нет колонки'],
    ])('ошибка: %s', (spec, text) => {
        const chart = buildChart(spec, DOC);
        expect('error' in chart ? chart.error : '').toContain(text);
    });

    it('колонка без чисел — ряд из пропусков', () => {
        expect(buildChart('y: Заметка', DOC)).toMatchObject({
            series: [{ name: 'Заметка', values: [null, null, null] }],
        });
    });

    it('без чисел и больше трёх рядов — ошибка', () => {
        expect(buildChart('', '| a | b |\n| --- | --- |\n| x | y |\n')).toEqual({
            error: 'В таблице нет чисел',
        });
        const wide =
            '| a | b | c | d | e |\n| --- | --- | --- | --- | --- |\n| x | 1 | 2 | 3 | 4 |\n';
        expect(buildChart('', wide)).toEqual({ error: 'Не больше 3 рядов на графике' });
        expect(buildChart('', '| a | b |\n| --- | --- |\n| x | 0 |\n')).toMatchObject({
            ticks: [0],
            max: 0,
        });
    });
});

describe('статусы задач', () => {
    it('из workspace.yml и по умолчанию', () => {
        const yml =
            'statuses:\n  - { id: todo, label: Сделать, tone: primary }\n  - { id: x, tone: pink }\n  - 5\n';
        expect(workspaceStatuses(yml)).toEqual([
            { id: 'todo', label: 'Сделать', tone: 'primary' },
            { id: 'x', label: 'x', tone: 'neutral' },
        ]);
        expect(workspaceStatuses(null)).toEqual(DEFAULT_STATUSES);
        expect(workspaceStatuses('a: [')).toEqual(DEFAULT_STATUSES);
        expect(statusInfo('in-review', DEFAULT_STATUSES)).toEqual({
            id: 'in-review',
            label: 'На ревью',
            tone: 'violet',
        });
        expect(statusInfo('archived', DEFAULT_STATUSES)).toEqual({
            id: 'archived',
            label: 'archived',
            tone: 'neutral',
        });
        expect(statusInfo(undefined, DEFAULT_STATUSES).label).toBe('—');
    });
});
