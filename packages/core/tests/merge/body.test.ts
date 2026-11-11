import { describe, expect, it } from 'vitest';

import { mergeBody, splitParagraphs } from '../../src';

const base = 'Первый абзац.\n\nВторой абзац.\n\nТретий абзац.\n';

describe('слияние тела по абзацам', () => {
    it('разбиение сохраняет текст байт-в-байт', () => {
        for (const text of [base, 'один', 'а\r\n\r\nб\r\n', 'а\n\n\n\nб', '', '\n\nа']) {
            expect(splitParagraphs(text).join('')).toBe(text);
        }
        expect(splitParagraphs(base)).toEqual([
            'Первый абзац.\n\n',
            'Второй абзац.\n\n',
            'Третий абзац.\n',
        ]);
    });

    it('правки разных абзацев сливаются', () => {
        const ours = base.replace('Первый', 'Новый первый');
        const theirs = base.replace('Третий', 'Новый третий');
        expect(mergeBody(base, ours, theirs)).toEqual({
            text: 'Новый первый абзац.\n\nВторой абзац.\n\nНовый третий абзац.\n',
            conflicts: [],
        });
    });

    it('одна сторона не меняла — берём другую', () => {
        expect(mergeBody(base, base, 'x').text).toBe('x');
        expect(mergeBody(base, 'y', base).text).toBe('y');
        expect(mergeBody(base, 'z', 'z').text).toBe('z');
    });

    it('один абзац с двух сторон — конфликт, решения: ваше / ихнее / оба', () => {
        const ours = base.replace('Второй абзац.', 'Второй — наш.');
        const theirs = base.replace('Второй абзац.', 'Второй — их.');
        const result = mergeBody(base, ours, theirs);
        expect(result.conflicts).toEqual([
            {
                index: 0,
                base: 'Второй абзац.\n\n',
                ours: 'Второй — наш.\n\n',
                theirs: 'Второй — их.\n\n',
            },
        ]);
        expect(result.text).toBe(ours);
        expect(mergeBody(base, ours, theirs, { 0: 'theirs' })).toEqual({
            text: theirs,
            conflicts: [],
        });
        expect(mergeBody(base, ours, theirs, { 0: 'both' }).text).toBe(
            'Первый абзац.\n\nВторой — наш.\n\nВторой — их.\n\nТретий абзац.\n',
        );
    });

    it('добавления в конец без перевода строки не склеиваются', () => {
        const b = 'А';
        const result = mergeBody(b, 'А\n\nНаше', 'А\n\nИх');
        expect(result.conflicts).toHaveLength(1);
        expect(mergeBody(b, 'А\n\nНаше', 'А\n\nИх', { 0: 'both' }).text).toBe('А\n\nНаше\n\nИх');
        expect(mergeBody('А\n\nБ', 'Ноль\n\nА\n\nБ', 'А\n\nБ\n\nВ').text).toBe(
            'Ноль\n\nА\n\nБ\n\nВ',
        );
    });
});
