import { parseMarkdown } from '../format/markdown';

function cells(line: string): string[] {
    return line
        .trim()
        .replace(/^\||\|$/g, '')
        .split('|')
        .map((cell) => cell.trim());
}

/** Текст с оформлением: для Word — абзац из таких отрезков. */
export interface ExportRun {
    text: string;
    bold?: boolean;
    italic?: boolean;
    code?: boolean;
    href?: string;
}

export type ExportBlock =
    | { kind: 'heading'; level: number; runs: ExportRun[] }
    | { kind: 'para'; runs: ExportRun[] }
    /** Элемент списка: `- текст`. */
    | { kind: 'bullet'; runs: ExportRun[] }
    /** Элемент нумерованного списка: `1. текст`. */
    | { kind: 'ordered'; n: number; runs: ExportRun[] }
    /** Задача списка: `- [ ]` / `- [x]`. */
    | { kind: 'task'; checked: boolean; runs: ExportRun[] }
    | { kind: 'code'; text: string }
    | { kind: 'table'; header: string[]; rows: string[][] }
    /** Frontmatter документа — таблица «Свойства» в начале файла Word. */
    | { kind: 'meta'; fields: [string, string][] };

export interface ExportModel {
    title: string;
    blocks: ExportBlock[];
}

const DELIMITER = /^\s*\|?\s*:?-{3,}:?\s*(\|\s*:?-{3,}:?\s*)*\|?\s*$/;

/** Строчная разметка: **жирный**, *курсив*, `код`, [[вики-ссылка]] и [текст](адрес). */
export function inlineRuns(text: string): ExportRun[] {
    const runs: ExportRun[] = [];
    const pattern =
        /\*\*([^*]+)\*\*|\*([^*]+)\*|`([^`]+)`|\[\[([^\]|]+)(?:\|([^\]]+))?\]]|\[([^\]]+)\]\(([^)]+)\)/g;
    let last = 0;
    for (const match of text.matchAll(pattern)) {
        const plain = text.slice(last, match.index);
        if (plain) runs.push({ text: plain });
        const [all, bold, italic, code, wiki, wikiLabel, linkText, linkHref] = match;
        if (bold !== undefined) runs.push({ text: bold, bold: true });
        else if (italic !== undefined) runs.push({ text: italic, italic: true });
        else if (code !== undefined) runs.push({ text: code, code: true });
        else if (wiki !== undefined) runs.push({ text: (wikiLabel ?? wiki).trim() });
        else if (linkText !== undefined && linkHref !== undefined)
            runs.push({ text: linkText, href: linkHref });
        else runs.push({ text: all });
        last = (match.index ?? 0) + all.length;
    }
    const tail = text.slice(last);
    if (tail) runs.push({ text: tail });
    return runs.length > 0 ? runs : [{ text: '' }];
}

/** Файл → заголовок и блоки для Word/Excel. Блоки кода и графики — кодом. */
export function exportModel(markdown: string): ExportModel {
    const parsed = parseMarkdown(markdown);
    const data = parsed.success ? parsed.file.data : {};
    const body = parsed.success ? parsed.file.body : markdown;
    const title = typeof data.title === 'string' && data.title.trim() ? data.title.trim() : '';
    const metaFields: [string, string][] = Object.entries(data)
        .filter(([, value]) => value !== null && value !== undefined && value !== '')
        .map(([key, value]) => [key, Array.isArray(value) ? value.join(', ') : String(value)]);

    const lines = body.split('\n');
    const blocks: ExportBlock[] = [];
    if (metaFields.length > 0) blocks.push({ kind: 'meta', fields: metaFields });

    let fence = false;
    let code: string[] = [];
    let i = 0;
    while (i < lines.length) {
        const line = lines[i] ?? '';
        if (/^\s*(```|~~~)/.test(line)) {
            if (!fence) {
                fence = true;
                code = [];
            } else {
                fence = false;
                blocks.push({ kind: 'code', text: code.join('\n') });
            }
            i += 1;
            continue;
        }
        if (fence) {
            code.push(line);
            i += 1;
            continue;
        }
        if (!line.trim()) {
            i += 1;
            continue;
        }
        const heading = /^(#{1,6})\s+(.+)$/.exec(line);
        if (heading) {
            blocks.push({
                kind: 'heading',
                level: heading[1]!.length,
                runs: inlineRuns(heading[2]!),
            });
            i += 1;
            continue;
        }
        if (line.trim().startsWith('|') && DELIMITER.test(lines[i + 1] ?? '')) {
            const header = cells(line);
            const rows: string[][] = [];
            let j = i + 2;
            for (; j < lines.length && (lines[j] ?? '').trim().startsWith('|'); j += 1)
                rows.push(cells(lines[j] ?? ''));
            blocks.push({ kind: 'table', header, rows });
            i = j;
            continue;
        }
        const task = /^\s*[-*]\s+\[( |x|X)\]\s+(.*)$/.exec(line);
        if (task) {
            blocks.push({
                kind: 'task',
                checked: task[1] !== ' ',
                runs: inlineRuns(task[2] ?? ''),
            });
            i += 1;
            continue;
        }
        const bullet = /^\s*[-*]\s+(.*)$/.exec(line);
        if (bullet) {
            blocks.push({ kind: 'bullet', runs: inlineRuns(bullet[1] ?? '') });
            i += 1;
            continue;
        }
        const ordered = /^\s*(\d+)[.)]\s+(.*)$/.exec(line);
        if (ordered) {
            blocks.push({
                kind: 'ordered',
                n: Number(ordered[1]),
                runs: inlineRuns(ordered[2] ?? ''),
            });
            i += 1;
            continue;
        }
        // Абзац — до пустой строки.
        const para: string[] = [line];
        let j = i + 1;
        while (
            j < lines.length &&
            (lines[j] ?? '').trim() &&
            !/^\s*([-*#`]|```)/.test(lines[j] ?? '')
        )
            para.push(lines[j++] ?? '');
        blocks.push({ kind: 'para', runs: inlineRuns(para.join(' ')) });
        i = j;
    }
    return {
        title:
            title || (blocks[0]?.kind === 'heading' ? String(blocks[0].runs[0]?.text ?? '') : ''),
        blocks,
    };
}
