/** Строка сравнения двух версий: общая, удалённая (была) или добавленная (стала). */
export interface DiffLine {
    kind: 'same' | 'del' | 'add';
    text: string;
}

/** Больше — сравнение без поиска общих строк (всё старое удалено, всё новое добавлено). */
const MAX_CELLS = 4_000_000;

/** Построчное сравнение версий документа — для «Сравнить» в истории (M2). */
export function lineDiff(before: string, after: string): DiffLine[] {
    const a = before.split('\n');
    const b = after.split('\n');
    if (a.length * b.length > MAX_CELLS) {
        return [
            ...a.map((text) => ({ kind: 'del' as const, text })),
            ...b.map((text) => ({ kind: 'add' as const, text })),
        ];
    }
    const table: number[][] = Array.from({ length: a.length + 1 }, () =>
        new Array<number>(b.length + 1).fill(0),
    );
    for (let i = a.length - 1; i >= 0; i -= 1) {
        const row = table[i] as number[];
        const next = table[i + 1] as number[];
        for (let j = b.length - 1; j >= 0; j -= 1) {
            row[j] =
                a[i] === b[j]
                    ? (next[j + 1] as number) + 1
                    : Math.max(next[j] as number, row[j + 1] as number);
        }
    }
    const lines: DiffLine[] = [];
    let i = 0;
    let j = 0;
    while (i < a.length && j < b.length) {
        if (a[i] === b[j]) {
            lines.push({ kind: 'same', text: a[i] as string });
            i += 1;
            j += 1;
        } else if ((table[i + 1]?.[j] ?? 0) >= (table[i]?.[j + 1] ?? 0)) {
            lines.push({ kind: 'del', text: a[i] as string });
            i += 1;
        } else {
            lines.push({ kind: 'add', text: b[j] as string });
            j += 1;
        }
    }
    for (; i < a.length; i += 1) lines.push({ kind: 'del', text: a[i] as string });
    for (; j < b.length; j += 1) lines.push({ kind: 'add', text: b[j] as string });
    return lines;
}
