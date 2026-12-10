function cells(line: string): string[] {
    return line
        .trim()
        .replace(/^\||\|$/g, '')
        .split('|')
        .map((cell) => cell.trim());
}

/** Таблица с позициями строк в документе (E-04): правка меняет только эти строки. */
export interface TableSpan {
    /** Строка шапки; разделитель — `startLine + 1`. */
    startLine: number;
    /** Последняя строка данных. */
    endLine: number;
    header: string[];
    rows: string[][];
}

const DELIMITER = /^\s*\|?\s*:?-{3,}:?\s*(\|\s*:?-{3,}:?\s*)*\|?\s*$/;

/** Таблицы GFM с номерами строк. Блоки кода пропускаются; индексация строк с 0. */
export function findTableSpans(markdown: string): TableSpan[] {
    const lines = markdown.split('\n');
    const spans: TableSpan[] = [];
    let fence = false;
    for (let i = 0; i < lines.length; i += 1) {
        const line = lines[i] ?? '';
        if (/^\s*(```|~~~)/.test(line)) fence = !fence;
        if (fence) continue;
        if (line.trim().startsWith('|') && DELIMITER.test(lines[i + 1] ?? '')) {
            const rows: string[][] = [];
            let j = i + 2;
            for (; j < lines.length && (lines[j] ?? '').trim().startsWith('|'); j += 1)
                rows.push(cells(lines[j] ?? ''));
            spans.push({ startLine: i, endLine: j - 1, header: cells(line), rows });
            i = j - 1;
        }
    }
    return spans;
}

export type TableOp =
    /** Строка 0 — шапка. */
    | { kind: 'set'; row: number; col: number; value: string }
    | { kind: 'add-row'; after: number }
    | { kind: 'remove-row'; row: number }
    /** Столбцы добавляются пустыми, последние удалять нельзя. */
    | { kind: 'add-col'; after: number }
    | { kind: 'remove-col'; col: number };

function build(header: string[], rows: string[][]): string[] {
    const width = header.length;
    const line = (cellsRow: string[]): string =>
        `| ${cellsRow
            .slice(0, width)
            .map((c) => (c ?? '').trim().replace(/\|/g, '\\|'))
            .join(' | ')} |`;
    const out = [line(header)];
    out.push(`| ${Array.from({ length: width }, () => '---').join(' | ')} |`);
    for (const row of rows) out.push(line(row));
    return out;
}

/**
 * Новые строки таблицы после операции: `null` — операция вне таблицы (номер строки/столбца,
 * удаление последнего столбца). Пайпы в значении экранируются.
 */
export function editTable(span: TableSpan, op: TableOp): string[] | null {
    const width = span.header.length;
    const header = [...span.header];
    const rows = span.rows.map((row) => {
        const full = [...row];
        while (full.length < width) full.push('');
        return full.slice(0, width);
    });

    switch (op.kind) {
        case 'set': {
            if (op.row < 0 || op.col < 0) return null;
            if (op.row === 0) {
                if (op.col >= width) return null;
                header[op.col] = op.value;
            } else {
                const row = rows[op.row - 1];
                if (!row || op.col >= width) return null;
                row[op.col] = op.value;
            }
            break;
        }
        case 'add-row': {
            // После шапки (-1) и после любой строки; вставка пустой строки.
            if (op.after < -1 || op.after > rows.length) return null;
            rows.splice(
                op.after,
                0,
                Array.from({ length: width }, () => ''),
            );
            break;
        }
        case 'remove-row': {
            if (op.row < 1 || op.row > rows.length) return null;
            rows.splice(op.row - 1, 1);
            break;
        }
        case 'add-col': {
            if (op.after < 0 || op.after >= width) return null;
            // «После столбца N»: вставка на N+1.
            header.splice(op.after + 1, 0, '');
            for (const row of rows) row.splice(op.after + 1, 0, '');
            break;
        }
        case 'remove-col': {
            if (width <= 1 || op.col < 0 || op.col >= width) return null;
            header.splice(op.col, 1);
            for (const row of rows) row.splice(op.col, 1);
            break;
        }
        default:
            return null;
    }
    return build(header, rows);
}

/**
 * Текст документа после правки таблицы: меняются только её строки, остальное — байт в байт
 * (переводы строк сохраняются). `table` — номер таблицы по `findTableSpans`.
 */
export function applyTableEdit(
    markdown: string,
    table: number,
    op: TableOp,
): { text: string } | { error: string } {
    const eol = markdown.includes('\r\n') ? '\r\n' : '\n';
    const lines = markdown.split(eol);
    const spans = findTableSpans(markdown);
    const span = spans[table];
    if (!span) return { error: 'В документе нет такой таблицы' };
    const next = editTable(span, op);
    if (!next) return { error: 'Операция вне таблицы' };
    lines.splice(span.startLine, span.endLine - span.startLine + 1, ...next);
    return { text: lines.join(eol) };
}
