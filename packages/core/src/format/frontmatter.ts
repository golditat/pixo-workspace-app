export interface SplitMarkdown {
    /** Был ли в начале файла BOM (U+FEFF). */
    bom: boolean;
    /** Перевод строки файла: по первой строке, по умолчанию `\n`. */
    eol: '\n' | '\r\n';
    /** Текст YAML между разделителями `---` или `null`, если frontmatter нет. */
    yaml: string | null;
    /** Всё после закрывающего `---` (или весь файл без frontmatter). */
    body: string;
    /** Исходный текст до тела: BOM, разделители и YAML как есть. */
    head: string;
}

const BOM = '﻿';

export function detectEol(text: string): '\n' | '\r\n' {
    const i = text.indexOf('\n');
    return i > 0 && text[i - 1] === '\r' ? '\r\n' : '\n';
}

/**
 * Делит Markdown на frontmatter и тело. Frontmatter — только если файл начинается со строки `---`
 * и дальше есть строка `---`. Иначе весь файл — тело.
 */
export function splitMarkdown(text: string): SplitMarkdown {
    const bom = text.startsWith(BOM);
    const rest = bom ? text.slice(1) : text;
    const eol = detectEol(rest);
    const open = /^---[ \t]*\r?\n/.exec(rest);
    if (!open) return { bom, eol, yaml: null, body: rest, head: bom ? BOM : '' };

    const start = open[0].length;
    // Закрывающий разделитель — строка `---` (сразу после открывающего, если frontmatter пуст).
    const close = /^---[ \t]*(?:\r?\n|$)/m;
    const tail = rest.slice(start);
    const match = close.exec(tail);
    if (!match) return { bom, eol, yaml: null, body: rest, head: bom ? BOM : '' };

    const bodyStart = (bom ? 1 : 0) + start + match.index + match[0].length;
    return {
        bom,
        eol,
        yaml: tail.slice(0, match.index),
        body: text.slice(bodyStart),
        head: text.slice(0, bodyStart),
    };
}

/** Собирает файл из частей; `yaml` — с закрывающим переводом строки или без. */
export function joinMarkdown(parts: Pick<SplitMarkdown, 'bom' | 'eol' | 'yaml' | 'body'>): string {
    const prefix = parts.bom ? BOM : '';
    if (parts.yaml === null) return prefix + parts.body;
    const yaml =
        parts.yaml === '' || /\r?\n$/.test(parts.yaml) ? parts.yaml : parts.yaml + parts.eol;
    return `${prefix}---${parts.eol}${yaml}---${parts.eol}${parts.body}`;
}
