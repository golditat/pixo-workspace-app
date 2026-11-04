import { normalize } from './tokenize';

/**
 * Нечёткое совпадение названия (Ctrl K, M5): точное и с начала — выше, подстрока, затем буквы
 * по порядку с пропусками (`сбпспец` → «СБП — спецификация»). `null` — не подходит.
 */
export function fuzzyScore(query: string, target: string): number | null {
    const q = normalize(query).replace(/\s+/g, ' ').trim();
    const t = normalize(target);
    if (!q) return null;
    if (t === q) return 1000;
    const at = t.indexOf(q);
    if (at === 0) return 900 - t.length / 100;
    if (at > 0) {
        // Начало слова ценнее середины.
        const wordStart = /[^\p{L}\p{N}]/u.test(t[at - 1] ?? '');
        return (wordStart ? 800 : 700) - at - t.length / 100;
    }
    const compact = q.replace(/\s+/g, '');
    let ti = 0;
    let gaps = 0;
    let last = -1;
    for (const ch of compact) {
        const found = t.indexOf(ch, ti);
        if (found < 0) return null;
        if (last >= 0 && found > last + 1) gaps += 1;
        last = found;
        ti = found + 1;
    }
    // Слишком рваное совпадение — шум.
    if (gaps > Math.max(2, compact.length / 2)) return null;
    return 500 - gaps * 20 - t.length / 100;
}
