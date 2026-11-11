import { diff3 } from './diff3';

/** Конфликт фрагмента тела: обе стороны поменяли одни и те же абзацы. */
export interface BodyConflict {
    /** Номер конфликта в теле, с 0 — ключ для выбора. */
    index: number;
    base: string;
    ours: string;
    theirs: string;
}

export type BodyChoice = 'ours' | 'theirs' | 'both';

/** Абзацы вместе с пустыми строками после них: склейка даёт исходный текст байт-в-байт. */
export function splitParagraphs(text: string): string[] {
    if (text === '') return [];
    const parts = text.split(/(\r?\n[ \t]*\r?\n(?:[ \t]*\r?\n)*)/);
    const paragraphs: string[] = [];
    for (let i = 0; i < parts.length; i += 2) {
        const chunk = (parts[i] ?? '') + (parts[i + 1] ?? '');
        if (chunk !== '') paragraphs.push(chunk);
    }
    return paragraphs;
}

/** Последний абзац без перевода строки в конце не должен склеиваться со следующим. */
function joinWithBreak(left: string, right: string): string {
    if (left === '' || right === '' || /\n$/.test(left)) return left + right;
    return `${left}\n\n${right}`;
}

/** Трёхстороннее слияние тела Markdown по абзацам. `choices` решают конфликты по номеру. */
export function mergeBody(
    base: string,
    ours: string,
    theirs: string,
    choices: Readonly<Record<number, BodyChoice>> = {},
): { text: string; conflicts: BodyConflict[] } {
    if (ours === theirs) return { text: ours, conflicts: [] };
    if (ours === base) return { text: theirs, conflicts: [] };
    if (theirs === base) return { text: ours, conflicts: [] };
    // Абзац в конце файла без перевода строки — тот же абзац, что и с ним.
    const chunks = diff3(
        splitParagraphs(base),
        splitParagraphs(ours),
        splitParagraphs(theirs),
        (x, y) => x.trimEnd() === y.trimEnd(),
    );
    const conflicts: BodyConflict[] = [];
    let text = '';
    for (const chunk of chunks) {
        if (chunk.kind !== 'conflict') {
            text = joinWithBreak(text, chunk.items.join(''));
            continue;
        }
        const index = conflicts.length;
        const o = chunk.ours.join('');
        const t = chunk.theirs.join('');
        conflicts.push({ index, base: chunk.base.join(''), ours: o, theirs: t });
        const choice = choices[index];
        // Без решения в текст идёт ваша версия: работа не теряется, push всё равно не сделается.
        const picked = choice === 'theirs' ? t : choice === 'both' ? joinWithBreak(o, t) : o;
        text = joinWithBreak(text, picked);
    }
    const unresolved = conflicts.filter((c) => choices[c.index] === undefined);
    return { text, conflicts: unresolved };
}
