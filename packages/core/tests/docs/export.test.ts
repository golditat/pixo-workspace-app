import { describe, expect, it } from 'vitest';

import { exportModel, inlineRuns } from '../../src/docs/export';

describe('модель экспорта (E-05)', () => {
    it('строчная разметка: жирный, курсив, код, вики и ссылки', () => {
        expect(inlineRuns('**важно** и *тихо*, `код`')).toEqual([
            { text: 'важно', bold: true },
            { text: ' и ' },
            { text: 'тихо', italic: true },
            { text: ', ' },
            { text: 'код', code: true },
        ]);
        expect(inlineRuns('см. [[sbp-spec|спеку]] и [сайт](https://x.ru)')).toEqual([
            { text: 'см. ' },
            { text: 'спеку' },
            { text: ' и ' },
            { text: 'сайт', href: 'https://x.ru' },
        ]);
        expect(inlineRuns('просто текст')).toEqual([{ text: 'просто текст' }]);
    });

    const DOC = [
        '---',
        'title: Расчёт комиссии',
        'type: spec',
        'tags: [выплаты]',
        '---',
        '# Комиссия',
        '',
        'Доля платформы: **18 %** с подпиской.',
        '',
        '- [x] Ставка готова',
        '- [ ] Лимит',
        '',
        '1. Первый шаг',
        '2. Второй шаг',
        '',
        '| Сумма | Комиссия |',
        '| --- | ---: |',
        '| 50 000 ₽ | 6 500 ₽ |',
        '',
        '```chart',
        'type: bar',
        '```',
    ].join('\n');

    it('документ: свойства, заголовки, списки, задачи, таблица и код', () => {
        const model = exportModel(DOC);
        expect(model.title).toBe('Расчёт комиссии');
        expect(model.blocks[0]).toEqual({
            kind: 'meta',
            fields: [
                ['title', 'Расчёт комиссии'],
                ['type', 'spec'],
                ['tags', 'выплаты'],
            ],
        });
        expect(model.blocks).toContainEqual({
            kind: 'heading',
            level: 1,
            runs: [{ text: 'Комиссия' }],
        });
        expect(model.blocks).toContainEqual({
            kind: 'para',
            runs: [
                { text: 'Доля платформы: ' },
                { text: '18 %', bold: true },
                { text: ' с подпиской.' },
            ],
        });
        expect(model.blocks).toContainEqual({
            kind: 'task',
            checked: true,
            runs: [{ text: 'Ставка готова' }],
        });
        expect(model.blocks).toContainEqual({
            kind: 'task',
            checked: false,
            runs: [{ text: 'Лимит' }],
        });
        expect(model.blocks).toContainEqual({
            kind: 'ordered',
            n: 1,
            runs: [{ text: 'Первый шаг' }],
        });
        expect(model.blocks).toContainEqual({
            kind: 'ordered',
            n: 2,
            runs: [{ text: 'Второй шаг' }],
        });
        expect(model.blocks).toContainEqual({
            kind: 'table',
            header: ['Сумма', 'Комиссия'],
            rows: [['50 000 ₽', '6 500 ₽']],
        });
        expect(model.blocks).toEqual(
            expect.arrayContaining([expect.objectContaining({ kind: 'code', text: 'type: bar' })]),
        );
    });

    it('без frontmatter: заголовок первого уровня, маркированные списки', () => {
        const model = exportModel('# Заметка\n\n- пункт\n');
        expect(model.title).toBe('Заметка');
        expect(model.blocks).toContainEqual({ kind: 'bullet', runs: [{ text: 'пункт' }] });
        expect(model.blocks.some((b) => b.kind === 'meta')).toBe(false);
    });
});
