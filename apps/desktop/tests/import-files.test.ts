import { Document, HeadingLevel, Packer, Paragraph, TextRun } from 'docx';
import { describe, expect, it } from 'vitest';
import * as XLSX from 'xlsx';

import { convertFile, htmlToMarkdown, titleFromName } from '../src/files/import-files';

async function makeDocx(): Promise<Uint8Array> {
    const doc = new Document({
        sections: [
            {
                children: [
                    new Paragraph({
                        heading: HeadingLevel.HEADING_1,
                        children: [new TextRun('Отчёт по выплатам')],
                    }),
                    new Paragraph({
                        children: [
                            new TextRun({ text: 'Комиссия ', bold: true }),
                            new TextRun({ text: 'считается ', italics: true }),
                            new TextRun({ text: 'по ставке', font: undefined }),
                        ],
                    }),
                    new Paragraph({
                        bullet: { level: 0 },
                        children: [new TextRun('Первый пункт')],
                    }),
                    new Paragraph({
                        bullet: { level: 0 },
                        children: [new TextRun('Второй пункт')],
                    }),
                ],
            },
        ],
    });
    const blob = await Packer.toBlob(doc);
    return new Uint8Array(await blob.arrayBuffer());
}

function makeXlsx(): Uint8Array {
    const book = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(
        book,
        XLSX.utils.aoa_to_sheet([
            ['Месяц', 'Сумма'],
            ['Октябрь', '100'],
            ['Ноябрь', '200'],
        ]),
        'Выплаты',
    );
    const bytes = XLSX.write(book, { bookType: 'xlsx', type: 'array' }) as ArrayBuffer;
    return new Uint8Array(bytes);
}

describe('импорт файлов (E-06)', () => {
    it('Excel: непустые листы — разделы с таблицами, пайпы экранируются', async () => {
        const result = await convertFile({ name: 'выплаты-2026.xlsx', bytes: makeXlsx() });
        expect(result.title).toBe('выплаты 2026');
        expect(result.warning).toBeNull();
        expect(result.markdown).toContain('## Выплаты');
        expect(result.markdown).toContain('| Месяц | Сумма |');
        expect(result.markdown).toContain('| Октябрь | 100 |');
        expect(result.markdown).toContain('| --- | --- |');
    });

    it('Word: заголовки, выделение и списки превращаются в Markdown', async () => {
        const result = await convertFile({ name: 'отчёт.docx', bytes: await makeDocx() });
        expect(result.title).toBe('Отчёт по выплатам');
        expect(result.markdown).toContain('# Отчёт по выплатам');
        expect(result.markdown).toContain('**Комиссия**');
        expect(result.markdown).toContain('*считается*');
        expect(result.markdown).toContain('- Первый пункт');
        expect(result.markdown).toContain('- Второй пункт');
    });

    it('книга без таблиц — предупреждение; неизвестное расширение — ошибка', async () => {
        const book = XLSX.utils.book_new();
        XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet([['']]), 'Пусто');
        const bytes = new Uint8Array(
            XLSX.write(book, { bookType: 'xlsx', type: 'array' }) as ArrayBuffer,
        );
        const result = await convertFile({ name: 'пусто.xlsx', bytes });
        expect(result.warning).toBe('В книге не нашлось таблиц');
        await expect(convertFile({ name: 'док.pdf', bytes: new Uint8Array([1]) })).rejects.toThrow(
            'Поддерживаются файлы Word',
        );
    });

    it('HTML → Markdown: таблица, нумерованный список, ссылки, код', () => {
        const md = htmlToMarkdown(
            '<h2>Правила</h2><p>Ставка — <strong>18 %</strong>, см. <a href="https://x.ru">сайт</a>, код <code>rate</code>.</p>' +
                '<ol><li>Шаг раз</li><li>Шаг два</li></ol>' +
                '<table><tr><th>Сумма</th></tr><tr><td>50 | 60</td></tr></table>',
        );
        expect(md).toContain('## Правила');
        expect(md).toContain('**18 %**');
        expect(md).toContain('[сайт](https://x.ru)');
        expect(md).toContain('`rate`');
        expect(md).toContain(' 1. Шаг раз');
        expect(md).toContain(' 2. Шаг два');
        expect(md).toContain('| Сумма |');
        expect(md).toContain('50 \\| 60');
    });

    it('название из имени файла: подчёркивания и дефисы — пробелы', () => {
        expect(titleFromName('выплаты_2026-июль.xlsx')).toBe('выплаты 2026 июль');
    });
});
