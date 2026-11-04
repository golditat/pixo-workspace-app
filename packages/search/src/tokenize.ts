import { stemmer as englishStemmer } from '@orama/stemmers/english';
import { stemmer as russianStemmer } from '@orama/stemmers/russian';

const WORD = /[\p{L}\p{N}]+/gu;
const CYRILLIC = /[а-я]/;
const cache = new Map<string, string>();

/** Нормализация слова: нижний регистр, ё → е. */
export function normalize(word: string): string {
    return word.toLowerCase().replace(/ё/g, 'е');
}

/** Основа слова: кириллица — русский стеммер, латиница — английский, числа — как есть. */
export function stem(word: string): string {
    const normal = normalize(word);
    const known = cache.get(normal);
    if (known !== undefined) return known;
    let result = normal;
    if (/^\p{N}+$/u.test(normal) || normal.length < 3) result = normal;
    else if (CYRILLIC.test(normal)) result = russianStemmer(normal);
    else if (/^[a-z]+$/.test(normal)) result = englishStemmer(normal);
    if (cache.size > 50_000) cache.clear();
    cache.set(normal, result);
    return result;
}

/** Слова текста с позициями — для подсветки совпадений. */
export function words(text: string): { word: string; start: number; end: number }[] {
    return [...text.matchAll(WORD)].map((m) => ({
        word: m[0],
        start: m.index,
        end: m.index + m[0].length,
    }));
}

/** Основы слов текста без повторов — так Orama индексирует и ищет (морфология M5). */
export function tokenize(text: string): string[] {
    return [...new Set(words(text).map((w) => stem(w.word)))];
}

/** Токенизатор для Orama: смешанный русский и английский текст в одном поле. */
export function oramaTokenizer() {
    return {
        language: 'russian',
        normalizationCache: new Map<string, string>(),
        tokenize: (raw: string) => tokenize(raw),
    };
}
