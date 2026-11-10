import { lineDiff } from '@pixo/core';

/** Строка выдержки диффа: удалено, добавлено, без изменений или пропуск «…». */
export interface ExcerptLine {
    kind: string;
    text: string;
}

/** Изменённые строки с одной строкой контекста; пропуски — «…». */
export function excerpt(before: string | null, after: string): ExcerptLine[] {
    const lines = lineDiff(before ?? '', after);
    const keep = new Set<number>();
    lines.forEach((line, index) => {
        if (line.kind === 'same') return;
        for (let i = index - 1; i <= index + 1; i += 1) keep.add(i);
    });
    const out: ExcerptLine[] = [];
    let gap = false;
    lines.forEach((line, index) => {
        if (!keep.has(index)) {
            gap = true;
            return;
        }
        if (gap && out.length > 0) out.push({ kind: 'gap', text: '…' });
        gap = false;
        out.push(line);
    });
    return out;
}

export function mark(kind: string): string {
    return kind === 'del' ? '−' : kind === 'add' ? '+' : ' ';
}
