/** Таблица из CSV: заголовки (могут повторяться — так Jira выгружает метки, спринты, комментарии). */
export interface CsvTable {
    headers: string[];
    rows: string[][];
}

/** Разделитель по первой строке вне кавычек: `,`, `;` или табуляция — чего больше. */
export function detectDelimiter(text: string): string {
    const counts: Record<string, number> = { ',': 0, ';': 0, '\t': 0 };
    let quoted = false;
    for (const ch of text) {
        if (ch === '"') quoted = !quoted;
        else if (!quoted && (ch === '\n' || ch === '\r')) break;
        else if (!quoted && ch in counts) counts[ch] = (counts[ch] ?? 0) + 1;
    }
    return Object.entries(counts).sort((a, b) => b[1] - a[1])[0]?.[0] ?? ',';
}

/**
 * CSV по RFC 4180: поля в кавычках с `""`, переводы строк внутри кавычек, CRLF, BOM.
 * Пустые строки пропускаются; короткие строки дополняются пустыми полями.
 */
export function parseCsv(text: string, delimiter = detectDelimiter(text)): CsvTable {
    const source = text.replace(/^\uFEFF/, '');
    const records: string[][] = [];
    let record: string[] = [];
    let field = '';
    let quoted = false;
    for (let i = 0; i < source.length; i += 1) {
        const ch = source[i];
        if (quoted) {
            if (ch === '"') {
                if (source[i + 1] === '"') {
                    field += '"';
                    i += 1;
                } else quoted = false;
            } else field += ch;
            continue;
        }
        if (ch === '"' && field === '') quoted = true;
        else if (ch === delimiter) {
            record.push(field);
            field = '';
        } else if (ch === '\n' || ch === '\r') {
            if (ch === '\r' && source[i + 1] === '\n') i += 1;
            record.push(field);
            records.push(record);
            record = [];
            field = '';
        } else field += ch;
    }
    if (field !== '' || record.length > 0) {
        record.push(field);
        records.push(record);
    }
    const nonEmpty = records.filter((r) => r.some((value) => value.trim() !== ''));
    const headers = (nonEmpty[0] ?? []).map((h) => h.trim());
    const rows = nonEmpty
        .slice(1)
        .map((r) => [...r, ...Array<string>(Math.max(0, headers.length - r.length)).fill('')]);
    return { headers, rows };
}

/** Все значения колонки с таким заголовком в строке (повторы заголовка — несколько значений). */
export function cells(table: CsvTable, row: readonly string[], header: string): string[] {
    const values: string[] = [];
    table.headers.forEach((name, i) => {
        if (name === header) {
            const value = (row[i] ?? '').trim();
            if (value !== '') values.push(value);
        }
    });
    return values;
}
