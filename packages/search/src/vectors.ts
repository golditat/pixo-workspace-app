/** Векторы фрагментов: нормированные, поэтому близость — скалярное произведение. */
export class VectorIndex {
    private vectors = new Map<string, { path: string; vector: Float32Array }>();

    get size(): number {
        return this.vectors.size;
    }

    has(id: string): boolean {
        return this.vectors.has(id);
    }

    set(id: string, path: string, vector: Float32Array): void {
        this.vectors.set(id, { path, vector });
    }

    delete(id: string): void {
        this.vectors.delete(id);
    }

    /** Ближайшие фрагменты: перебор целиком — 25 000 × 384 укладывается в десяток миллисекунд. */
    search(
        query: Float32Array,
        limit: number,
        allowed: ReadonlySet<string> | null = null,
    ): { id: string; score: number }[] {
        const best: { id: string; score: number }[] = [];
        for (const [id, entry] of this.vectors) {
            if (allowed && !allowed.has(entry.path)) continue;
            let score = 0;
            const v = entry.vector;
            for (let i = 0; i < v.length; i += 1) score += (v[i] ?? 0) * (query[i] ?? 0);
            if (best.length < limit) {
                best.push({ id, score });
                if (best.length === limit) best.sort((a, b) => b.score - a.score);
            } else if (score > (best[limit - 1]?.score ?? -Infinity)) {
                best[limit - 1] = { id, score };
                best.sort((a, b) => b.score - a.score);
            }
        }
        return best.sort((a, b) => b.score - a.score);
    }
}

/**
 * Reciprocal rank fusion (M5): итоговый ранг — сумма 1 / (k + место) по спискам полнотекста и
 * векторов; k = 60 — стандартное значение, сглаживает разницу шкал.
 */
export function reciprocalRankFusion(lists: readonly (readonly string[])[], k = 60): string[] {
    const scores = new Map<string, number>();
    for (const list of lists)
        list.forEach((id, rank) => scores.set(id, (scores.get(id) ?? 0) + 1 / (k + rank + 1)));
    return [...scores.entries()]
        .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
        .map(([id]) => id);
}

/** Ключ кэша вектора: модель + текст (FNV-1a, 52 бита — без коллизий на практике). */
export function vectorKey(model: string, text: string): string {
    let h1 = 0x811c9dc5;
    let h2 = 0x01000193;
    const input = `${model}\n${text}`;
    for (let i = 0; i < input.length; i += 1) {
        const c = input.charCodeAt(i);
        h1 = Math.imul(h1 ^ c, 0x01000193) >>> 0;
        h2 = Math.imul(h2 ^ c, 0x5bd1e995) >>> 0;
    }
    return `${h1.toString(36)}${(h2 >>> 12).toString(36)}`;
}
