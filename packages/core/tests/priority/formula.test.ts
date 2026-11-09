import { describe, expect, it } from 'vitest';

import { cachedFormula, compileFormula, FormulaError } from '../../src';

const values =
    (data: Record<string, number>) =>
    (field: string): number | null =>
        (Object.hasOwn(data, field) ? data[field] : undefined) ?? null;

function error(source: string, fields?: string[]): FormulaError {
    try {
        compileFormula(source, fields);
    } catch (e) {
        if (e instanceof FormulaError) return e;
        throw e;
    }
    throw new Error(`«${source}» разобралась`);
}

describe('своя формула', () => {
    it('порядок действий, скобки, унарный минус и знаки × ÷ −', () => {
        const f = compileFormula('reach * impact * confidence / effort');
        expect(f.fields).toEqual(['reach', 'impact', 'confidence', 'effort']);
        expect(
            f.evaluate(values({ reach: 400, impact: 2, confidence: 0.8, effort: 5 })),
        ).toBeCloseTo(128);
        expect(compileFormula('2 + 3 * 4').evaluate(values({}))).toBe(14);
        expect(compileFormula('(2 + 3) × 4').evaluate(values({}))).toBe(20);
        expect(compileFormula('10 − 4 − 3').evaluate(values({}))).toBe(3);
        expect(compileFormula('12 ÷ 3 / 2').evaluate(values({}))).toBe(2);
        expect(compileFormula('-a + +b - -1').evaluate(values({ a: 2, b: 5 }))).toBe(4);
        expect(compileFormula('0,5 * .5 * a').evaluate(values({ a: 8 }))).toBe(2);
    });

    it('нет поля, деление на ноль, бесконечность — null', () => {
        const f = compileFormula('a / b');
        expect(f.evaluate(values({ a: 1 }))).toBeNull();
        expect(f.evaluate(values({ b: 1 }))).toBeNull();
        expect(f.evaluate(values({ a: 1, b: 0 }))).toBeNull();
        expect(compileFormula('-(a)').evaluate(values({}))).toBeNull();
        expect(compileFormula('a * a').evaluate(values({ a: 1e200 }))).toBeNull();
    });

    it('имя с дефисом — только объявленное поле, иначе минус', () => {
        expect(compileFormula('a-b').evaluate(values({ a: 5, b: 2 }))).toBe(3);
        const f = compileFormula('time-criticality - risk', ['time-criticality', 'risk']);
        expect(f.fields).toEqual(['time-criticality', 'risk']);
        expect(f.evaluate(values({ 'time-criticality': 8, risk: 3 }))).toBe(5);
        expect(compileFormula('a-b-c', ['a-b', 'c']).fields).toEqual(['a-b', 'c']);
    });

    it('ошибки с позицией; eval и прочий код не проходят', () => {
        expect(error('')).toMatchObject({ message: 'Формула пустая', position: 0 });
        expect(error('a +')).toMatchObject({ message: 'Формула обрывается', position: 3 });
        expect(error('(a + b')).toMatchObject({ message: 'Не хватает «)»', position: 6 });
        expect(error('a b')).toMatchObject({ message: 'Лишний символ «b»', position: 2 });
        expect(error('a )')).toMatchObject({ position: 2 });
        expect(error('* a')).toMatchObject({ message: 'Лишний символ «*»', position: 0 });
        expect(error('alert(1)')).toMatchObject({ position: 5 });
        expect(error('Math.max(a)')).toMatchObject({ message: 'Непонятный символ «M»' });
        expect(error('a; b')).toMatchObject({ message: 'Непонятный символ «;»' });
        expect(error('a ** 2')).toMatchObject({ position: 3 });
        expect(error('reach * x', ['reach'])).toMatchObject({
            message: 'Поля «x» нет в prioritization.fields',
            position: 8,
        });
        expect(error('a'.repeat(501))).toMatchObject({ position: 500 });
        expect(error(`${'-'.repeat(60)}1`)).toMatchObject({
            message: 'Слишком глубокая вложенность',
        });
        expect(error(`${'('.repeat(60)}1${')'.repeat(60)}`)).toBeInstanceOf(FormulaError);
    });

    it('поле с именем свойства объекта — просто поле', () => {
        expect(compileFormula('constructor + 1').evaluate(values({}))).toBeNull();
        expect(compileFormula('constructor + 1').evaluate(values({ constructor: 1 }))).toBe(2);
    });

    it('кэш: одна компиляция на формулу, ошибка — null', () => {
        expect(cachedFormula('a * 2')).toBe(cachedFormula('a * 2'));
        expect(cachedFormula('a * 2', ['a'])).not.toBe(cachedFormula('a * 2'));
        expect(cachedFormula('a *')).toBeNull();
        for (let i = 0; i < 120; i += 1) cachedFormula(`a + ${i}`);
        expect(cachedFormula('a + 1')?.evaluate(values({ a: 1 }))).toBe(2);
    });
});
