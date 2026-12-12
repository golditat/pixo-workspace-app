import {
    type ExportBlock,
    type ExportModel,
    exportModel,
    findTables,
    type MarkdownTable,
} from '@pixo/core';
import { isTauri } from '@tauri-apps/api/core';
import {
    Document,
    HeadingLevel,
    type ISectionOptions,
    Packer,
    Paragraph,
    Table,
    TableCell,
    TableRow,
    TextRun,
    WidthType,
} from 'docx';
import * as XLSX from 'xlsx';

/** Аргументы сборки: модель уже посчитана в `@pixo/core`. */
export type { ExportBlock,ExportModel };

function runsOf(block: ExportBlock): TextRun[] {
    if (block.kind === 'code')
        return [new TextRun({ text: block.text, font: 'Courier New', size: 18, color: INK })];
    if (block.kind === 'table') return [];
    if (block.kind === 'meta') return [];
    const runs = block.runs;
    return runs.map(
        (run) =>
            new TextRun({
                text: run.text,
                bold: run.bold || run.code === true,
                italics: run.italic,
                ...(run.href ? { style: 'Hyperlink' } : {}),
            }),
    );
}

const HEADING: Record<number, (typeof HeadingLevel)[keyof typeof HeadingLevel]> = {
    1: HeadingLevel.HEADING_1,
    2: HeadingLevel.HEADING_2,
    3: HeadingLevel.HEADING_3,
    4: HeadingLevel.HEADING_4,
    5: HeadingLevel.HEADING_5,
    6: HeadingLevel.HEADING_6,
};

function paragraphsOf(model: ExportModel): (Paragraph | Table)[] {
    const out: (Paragraph | Table)[] = [];
    for (const block of model.blocks) {
        switch (block.kind) {
            case 'heading':
                out.push(
                    new Paragraph({
                        heading: HEADING[block.level] ?? HeadingLevel.HEADING_2,
                        children: runsOf(block),
                    }),
                );
                break;
            case 'para':
                out.push(new Paragraph({ children: runsOf(block) }));
                break;
            case 'code':
                out.push(
                    new Paragraph({
                        children: runsOf(block),
                        shading: { type: 'clear', fill: 'F5F5F5' },
                        spacing: { after: 80 },
                    }),
                );
                break;
            case 'bullet':
                out.push(new Paragraph({ bullet: { level: 0 }, children: runsOf(block) }));
                break;
            case 'ordered':
                out.push(
                    new Paragraph({
                        numbering: { reference: 'e-ordered', level: 0 },
                        children: runsOf(block),
                    }),
                );
                break;
            case 'task':
                out.push(
                    new Paragraph({
                        children: [
                            new TextRun({ text: block.checked ? '☑ ' : '☐ ' }),
                            ...runsOf(block),
                        ],
                    }),
                );
                break;
            case 'meta':
                for (const [key, value] of block.fields)
                    out.push(
                        new Paragraph({
                            children: [
                                new TextRun({ text: `${key}: `, bold: true }),
                                new TextRun({ text: value }),
                            ],
                        }),
                    );
                break;
            case 'table':
                out.push(tableOf(block));
                break;
        }
    }
    return out;
}

/**
 * Документ Word: заголовок из названия, дальше — блоки.
 * По итогам пилота («вордовские не читаемые»): базовый шрифт и межабзацные отступы, человеческие
 * размеры заголовков, рамки и шапка у таблиц, моноширинный код с подложкой.
 */

const INK = '1F2937';

/** Единые рамки таблицы: серые тонкие линии — без них таблица в Word выглядит текстом. */
const TABLE_BORDERS = {
    top: { style: 'single' as const, size: 4, color: 'BFBFBF' },
    bottom: { style: 'single' as const, size: 4, color: 'BFBFBF' },
    left: { style: 'single' as const, size: 4, color: 'BFBFBF' },
    right: { style: 'single' as const, size: 4, color: 'BFBFBF' },
    insideHorizontal: { style: 'single' as const, size: 4, color: 'BFBFBF' },
    insideVertical: { style: 'single' as const, size: 4, color: 'BFBFBF' },
};

const CELL_MARGINS = { top: 80, bottom: 80, left: 120, right: 120 };

function tableOf(block: Extract<ExportBlock, { kind: 'table' }>): Table {
    return new Table({
        width: { size: 100, type: WidthType.PERCENTAGE },
        borders: TABLE_BORDERS,
        margins: CELL_MARGINS,
        rows: [
            new TableRow({
                tableHeader: true,
                children: block.header.map(
                    (cell) =>
                        new TableCell({
                            shading: { type: 'clear', fill: 'F2F2F2' },
                            children: [
                                new Paragraph({
                                    children: [new TextRun({ text: cell, bold: true })],
                                }),
                            ],
                        }),
                ),
            }),
            ...block.rows.map(
                (row) =>
                    new TableRow({
                        children: row.map(
                            (cell) =>
                                new TableCell({
                                    children: [new Paragraph({ text: cell })],
                                }),
                        ),
                    }),
            ),
        ],
    });
}

export async function buildDocx(model: ExportModel): Promise<Blob> {
    const section: ISectionOptions = {
        properties: {},
        children: [
            new Paragraph({
                heading: HeadingLevel.TITLE,
                children: [new TextRun({ text: model.title || 'Документ', bold: true })],
            }),
            ...paragraphsOf(model),
        ],
    };
    return Packer.toBlob(
        new Document({
            numbering: {
                config: [
                    {
                        reference: 'e-ordered',
                        levels: [{ level: 0, format: 'decimal', text: '%1.', alignment: 'start' }],
                    },
                ],
            },
            styles: {
                default: {
                    document: {
                        run: { font: 'Calibri', size: 22, color: INK },
                        paragraph: { spacing: { after: 160, line: 276 } },
                    },
                },
                paragraphStyles: [
                    {
                        id: 'Title',
                        name: 'Title',
                        basedOn: 'Normal',
                        run: { size: 40, bold: true, color: INK },
                        paragraph: { spacing: { after: 240 } },
                    },
                    {
                        id: 'Heading1',
                        name: 'Heading 1',
                        basedOn: 'Normal',
                        next: 'Normal',
                        quickFormat: true,
                        run: { size: 32, bold: true, color: INK },
                        paragraph: { spacing: { before: 320, after: 160 } },
                    },
                    {
                        id: 'Heading2',
                        name: 'Heading 2',
                        basedOn: 'Normal',
                        next: 'Normal',
                        quickFormat: true,
                        run: { size: 26, bold: true, color: INK },
                        paragraph: { spacing: { before: 280, after: 140 } },
                    },
                    {
                        id: 'Heading3',
                        name: 'Heading 3',
                        basedOn: 'Normal',
                        next: 'Normal',
                        quickFormat: true,
                        run: { size: 24, bold: true, color: INK },
                        paragraph: { spacing: { before: 240, after: 120 } },
                    },
                ],
            },
            sections: [section],
        }),
    );
}

/** Книга Excel: каждая таблица документа — лист (по названию раздела). */
export function sheetName(table: MarkdownTable, index: number): string {
    const base = table.section ?? `Таблица ${index + 1}`;
    // В имени листа Excel запрещены : \ / ? * [ ] и длина 31.
    return base.replace(/[:\\/?*[\]]/g, ' ').slice(0, 31) || `Таблица ${index + 1}`;
}

export function buildXlsx(markdown: string): Blob {
    const tables = findTables(markdown);
    const book = XLSX.utils.book_new();
    tables.forEach((table, index) => {
        const sheet = XLSX.utils.aoa_to_sheet([table.header, ...table.rows]);
        XLSX.utils.book_append_sheet(book, sheet, sheetName(table, index));
    });
    const bytes = XLSX.write(book, { bookType: 'xlsx', type: 'array' }) as ArrayBuffer;
    return new Blob([bytes], {
        type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    });
}

/** Сохранить на диск: в Tauri — Rust-команда в «Загрузки», в браузере — скачивание. */
export async function saveExport(name: string, blob: Blob): Promise<string> {
    if (isTauri()) {
        const { invoke } = await import('@tauri-apps/api/core');
        const bytes = new Uint8Array(await blob.arrayBuffer());
        return invoke<string>('save_export', { name, bytes });
    }
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = name;
    link.click();
    URL.revokeObjectURL(url);
    return name;
}

/** Собрать Word из текста документа. */
export async function docxBlob(markdown: string): Promise<Blob> {
    return buildDocx(exportModel(markdown));
}

/** Печать/PDF: движок просмотра + системный диалог печати. */
export function printDocument(): void {
    window.print();
}
