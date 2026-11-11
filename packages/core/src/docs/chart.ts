import { parseYaml } from '../format/yaml';

/** Таблица Markdown из документа: раздел, в котором она стоит, шапка и строки. */
export interface MarkdownTable {
    /** Заголовок ближайшего раздела выше таблицы. */
    section: string | null;
    header: string[];
    rows: string[][];
}

function cells(line: string): string[] {
    return line
        .trim()
        .replace(/^\||\|$/g, '')
        .split('|')
        .map((cell) => cell.trim());
}

/** Таблицы GFM в тексте документа, по порядку. Блоки кода пропускаются. */
export function findTables(markdown: string): MarkdownTable[] {
    const lines = markdown.split(/\r?\n/);
    const tables: MarkdownTable[] = [];
    let section: string | null = null;
    let fence = false;
    for (let i = 0; i < lines.length; i += 1) {
        const line = lines[i] ?? '';
        if (/^\s*(```|~~~)/.test(line)) fence = !fence;
        if (fence) continue;
        const heading = /^#{1,6}\s+(.+?)\s*#*\s*$/.exec(line);
        if (heading) section = heading[1] ?? null;
        const delimiter = lines[i + 1] ?? '';
        if (
            line.trim().startsWith('|') &&
            /^\s*\|?\s*:?-{3,}:?\s*(\|\s*:?-{3,}:?\s*)*\|?\s*$/.test(delimiter)
        ) {
            const rows: string[][] = [];
            let j = i + 2;
            for (; j < lines.length && (lines[j] ?? '').trim().startsWith('|'); j += 1)
                rows.push(cells(lines[j] ?? ''));
            tables.push({ section, header: cells(line), rows });
            i = j - 1;
        }
    }
    return tables;
}

/** Число из ячейки: «142 000 ₽» → 142000, «13 %» → 13, «1,5» → 1.5; не число — `null`. */
export function cellNumber(cell: string): number | null {
    const clean = cell
        .replace(/[\s\u00a0\u202f]/g, '')
        .replace(/[₽$€%]/g, '')
        .replace(',', '.');
    if (!/^-?\d+(\.\d+)?$/.test(clean)) return null;
    return Number(clean);
}

export interface ChartSeries {
    name: string;
    values: (number | null)[];
}

export interface ChartModel {
    type: 'bar' | 'line';
    title: string | null;
    categories: string[];
    series: ChartSeries[];
    /** Верх оси и деления — «круглые» числа. */
    max: number;
    ticks: number[];
}

/** Не больше трёх рядов: столько цветов в палитре графиков прошли проверку на различимость. */
export const MAX_CHART_SERIES = 3;

/** «Круглый» шаг делений: 1, 2, 5 × 10ⁿ. */
function niceTicks(max: number, count = 4): number[] {
    if (max <= 0) return [0];
    const raw = max / count;
    const power = 10 ** Math.floor(Math.log10(raw));
    const step = [1, 2, 5, 10].map((m) => m * power).find((s) => s >= raw) ?? raw;
    const ticks: number[] = [];
    for (let v = 0; v < max + step / 2; v += step) ticks.push(Math.round(v * 1e6) / 1e6);
    if ((ticks.at(-1) ?? 0) < max) ticks.push((ticks.at(-1) ?? 0) + step);
    return ticks;
}

/**
 * График из блока ```chart (AR-1): YAML с `type: bar | line`, `table:` — номер таблицы в документе
 * (с 1) или заголовок её раздела, `x:` — колонка подписей (по умолчанию первая), `y:` — колонки значений
 * (по умолчанию все числовые), `title:`.
 */
export function buildChart(spec: string, markdown: string): ChartModel | { error: string } {
    const parsed = parseYaml(spec);
    if (!parsed.success) return { error: 'Описание графика — не YAML' };
    const data = parsed.file.data;
    const type =
        data.type === 'line'
            ? 'line'
            : data.type === 'bar' || data.type === undefined
              ? 'bar'
              : null;
    if (type === null) return { error: 'type: bar или line' };
    const tables = findTables(markdown);
    const ref = data.table ?? 1;
    if (typeof ref !== 'number' && typeof ref !== 'string')
        return { error: 'table: номер или заголовок раздела' };
    const table =
        typeof ref === 'number'
            ? tables[ref - 1]
            : tables.find((t) => t.section?.toLowerCase() === ref.toLowerCase());
    if (!table) return { error: `Нет таблицы «${ref}»` };

    const column = (name: unknown): number => table.header.findIndex((h) => h === String(name));
    const x = data.x === undefined ? 0 : column(data.x);
    if (x === -1) return { error: `Нет колонки «${String(data.x)}»` };
    const wanted = data.y === undefined ? null : Array.isArray(data.y) ? data.y : [data.y];
    const yColumns = wanted
        ? wanted.map(column)
        : table.header
              .map((_, i) => i)
              .filter(
                  (i) => i !== x && table.rows.some((row) => cellNumber(row[i] ?? '') !== null),
              );
    if (yColumns.includes(-1)) return { error: 'Нет колонки из y' };
    if (yColumns.length === 0) return { error: 'В таблице нет чисел' };
    if (yColumns.length > MAX_CHART_SERIES)
        return { error: `Не больше ${MAX_CHART_SERIES} рядов на графике` };

    const series = yColumns.map((i) => ({
        name: table.header[i] ?? '',
        values: table.rows.map((row) => cellNumber(row[i] ?? '')),
    }));
    const max = Math.max(
        0,
        ...series.flatMap((s) => s.values.filter((v): v is number => v !== null)),
    );
    const ticks = niceTicks(max);
    return {
        type,
        title: typeof data.title === 'string' ? data.title : null,
        categories: table.rows.map((row) => row[x] ?? ''),
        series,
        max: ticks.at(-1) ?? max,
        ticks,
    };
}
