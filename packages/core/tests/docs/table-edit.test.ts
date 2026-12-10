import { describe, expect, it } from 'vitest';

import { applyTableEdit, editTable, findTableSpans } from '../../src/docs/table-edit';

const DOC = [
    '# Платежи',
    '',
    '| Месяц | Сумма |',
    '| --- | --- |',
    '| Октябрь | 100 |',
    '| Ноябрь | 200 |',
    '',
    '```chart',
    'type: bar',
    'x: Месяц',
    'y: Сумма',
    '```',
    '',
    '| Один |',
    '| --- |',
    '| 1 |',
]
    .join('\n')
    .concat('\n');

describe('табличный редактор (E-04)', () => {
    it('находит таблицы с номерами строк; код-блоки пропускает', () => {
        const spans = findTableSpans(DOC);
        expect(spans).toHaveLength(2);
        expect(spans[0]).toMatchObject({ startLine: 2, endLine: 5, header: ['Месяц', 'Сумма'] });
        expect(spans[1]).toMatchObject({ startLine: 13, endLine: 15 });
    });

    it('правка ячейки: меняется одна таблица, остальное — байт в байт', () => {
        const result = applyTableEdit(DOC, 0, {
            kind: 'set',
            row: 1,
            col: 1,
            value: '150 | без пайпа',
        });
        if ('error' in result) throw new Error(result.error);
        expect(result.text).toContain('| Октябрь | 150 \\| без пайпа |');
        expect(result.text).toContain('| Ноябрь | 200 |');
        // Код-блок и вторая таблица не тронуты.
        expect(result.text.endsWith('| 1 |\n')).toBe(true);
        expect(result.text).toContain('```chart');
        // Переводы строк не потеряны.
        expect(result.text.split('\n')).toHaveLength(DOC.split('\n').length);
    });

    it('шапка правится как строка 0', () => {
        const span = findTableSpans(DOC)[0]!;
        const next = editTable(span, { kind: 'set', row: 0, col: 1, value: 'Руб.' });
        expect(next?.[0]).toBe('| Месяц | Руб. |');
        expect(next?.[1]).toBe('| --- | --- |');
    });

    it('строки и столбцы: добавить, удалить, границы', () => {
        const span = findTableSpans(DOC)[0]!;
        expect(editTable(span, { kind: 'add-row', after: 0 })).toEqual([
            '| Месяц | Сумма |',
            '| --- | --- |',
            '|  |  |',
            '| Октябрь | 100 |',
            '| Ноябрь | 200 |',
        ]);
        expect(editTable(span, { kind: 'add-row', after: 2 })?.[4]).toBe('|  |  |');
        expect(editTable(span, { kind: 'remove-row', row: 1 })?.map((l) => l.trim())).toEqual([
            '| Месяц | Сумма |',
            '| --- | --- |',
            '| Ноябрь | 200 |',
        ]);
        const wider = editTable(span, { kind: 'add-col', after: 1 });
        expect(wider?.[0]).toBe('| Месяц | Сумма |  |');
        expect(wider?.[2]).toBe('| Октябрь | 100 |  |');
        expect(editTable(span, { kind: 'remove-col', col: 1 })?.[0]).toBe('| Месяц |');
    });

    it('операции вне таблицы — null или ошибка', () => {
        const span = findTableSpans(DOC)[0]!;
        expect(editTable(span, { kind: 'set', row: 5, col: 0, value: 'x' })).toBeNull();
        expect(editTable(span, { kind: 'remove-row', row: 9 })).toBeNull();
        const one = findTableSpans(DOC)[1]!;
        expect(editTable(one, { kind: 'remove-col', col: 0 })).toBeNull(); // один столбец
        expect(editTable(one, { kind: 'add-col', after: 9 })).toBeNull();
        expect(applyTableEdit(DOC, 7, { kind: 'add-row', after: 0 })).toEqual({
            error: 'В документе нет такой таблицы',
        });
    });

    it('короткие строки добиваются пустыми ячейками; шапка короче данных', () => {
        const doc = '| A | B |\n| --- | --- |\n| только |\n';
        const span = findTableSpans(doc)[0]!;
        const next = editTable(span, { kind: 'add-col', after: 1 });
        expect(next).toEqual(['| A | B |  |', '| --- | --- | --- |', '| только |  |  |']);
        expect(applyTableEdit(doc, 0, { kind: 'remove-col', col: 1 })).toEqual({
            text: '| A |\n| --- |\n| только |\n',
        });
    });

    it('CRLF сохраняется', () => {
        const crlf = DOC.replaceAll('\n', '\r\n');
        const result = applyTableEdit(crlf, 0, { kind: 'remove-row', row: 1 });
        if ('error' in result) throw new Error(result.error);
        expect(result.text).toContain('| Месяц | Сумма |\r\n| --- | --- |\r\n| Ноябрь | 200 |');
        expect(result.text).not.toContain('Октябрь');
    });
});
