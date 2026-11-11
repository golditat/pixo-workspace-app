/** Кусок трёхстороннего слияния: совпал у всех, взят с одной стороны или конфликт. */
export type Diff3Chunk<T> =
    | { kind: 'stable'; items: T[] }
    | { kind: 'resolved'; items: T[]; from: 'ours' | 'theirs' | 'both' }
    | { kind: 'conflict'; base: T[]; ours: T[]; theirs: T[] };

/** Пары индексов наибольшей общей подпоследовательности `a` и `b`. */
function lcsPairs<T>(
    a: readonly T[],
    b: readonly T[],
    eq: (x: T, y: T) => boolean,
): Map<number, number> {
    const n = a.length;
    const m = b.length;
    const table: number[][] = Array.from({ length: n + 1 }, () => new Array<number>(m + 1).fill(0));
    for (let i = n - 1; i >= 0; i -= 1) {
        const row = table[i] as number[];
        const next = table[i + 1] as number[];
        for (let j = m - 1; j >= 0; j -= 1) {
            row[j] = eq(a[i] as T, b[j] as T)
                ? (next[j + 1] as number) + 1
                : Math.max(next[j] as number, row[j + 1] as number);
        }
    }
    const pairs = new Map<number, number>();
    let i = 0;
    let j = 0;
    while (i < n && j < m) {
        if (eq(a[i] as T, b[j] as T)) {
            pairs.set(i, j);
            i += 1;
            j += 1;
        } else if ((table[i + 1]?.[j] ?? 0) >= (table[i]?.[j + 1] ?? 0)) {
            i += 1;
        } else {
            j += 1;
        }
    }
    return pairs;
}

function same<T>(x: readonly T[], y: readonly T[], eq: (a: T, b: T) => boolean): boolean {
    return x.length === y.length && x.every((item, i) => eq(item, y[i] as T));
}

/**
 * Трёхстороннее слияние последовательностей (diff3): куски, где изменилась одна сторона, берутся
 * с неё; одинаковые изменения — один раз; разные изменения одного места — конфликт.
 */
export function diff3<T>(
    base: readonly T[],
    ours: readonly T[],
    theirs: readonly T[],
    eq: (x: T, y: T) => boolean = Object.is,
): Diff3Chunk<T>[] {
    const toOurs = lcsPairs(base, ours, eq);
    const toTheirs = lcsPairs(base, theirs, eq);
    const chunks: Diff3Chunk<T>[] = [];
    const push = (chunk: Diff3Chunk<T>) => {
        const last = chunks[chunks.length - 1];
        if (chunk.kind === 'stable' && last?.kind === 'stable') last.items.push(...chunk.items);
        else chunks.push(chunk);
    };
    let i = 0;
    let j = 0;
    let k = 0;
    for (;;) {
        // Следующая строка базы, которая осталась на месте у обеих сторон.
        let anchor = -1;
        for (let x = i; x < base.length; x += 1) {
            const o = toOurs.get(x);
            const t = toTheirs.get(x);
            if (o !== undefined && t !== undefined && o >= j && t >= k) {
                anchor = x;
                break;
            }
        }
        const baseEnd = anchor === -1 ? base.length : anchor;
        const oursEnd = anchor === -1 ? ours.length : (toOurs.get(anchor) as number);
        const theirsEnd = anchor === -1 ? theirs.length : (toTheirs.get(anchor) as number);
        const b = base.slice(i, baseEnd);
        const o = ours.slice(j, oursEnd);
        const t = theirs.slice(k, theirsEnd);
        if (b.length + o.length + t.length > 0) {
            if (same(o, t, eq))
                push(
                    same(o, b, eq)
                        ? { kind: 'stable', items: o }
                        : { kind: 'resolved', items: o, from: 'both' },
                );
            else if (same(o, b, eq)) push({ kind: 'resolved', items: t, from: 'theirs' });
            else if (same(t, b, eq)) push({ kind: 'resolved', items: o, from: 'ours' });
            else push({ kind: 'conflict', base: b, ours: o, theirs: t });
        }
        if (anchor === -1) break;
        // Совпавший элемент — в нашей записи: при своём сравнении она может отличаться от базы.
        push({ kind: 'stable', items: [ours[oursEnd] as T] });
        i = anchor + 1;
        j = oursEnd + 1;
        k = theirsEnd + 1;
    }
    return chunks;
}
