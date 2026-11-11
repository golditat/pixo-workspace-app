import { describe, expect, it } from 'vitest';
import { parse } from 'yaml';

import { emitFlow, emitFrontmatter, emitScalar } from '../../src';

const tricky = [
    '',
    ' с пробелом',
    'a: b',
    '#тег',
    'см. #12',
    'true',
    'null',
    '123',
    '0.5',
    '2026-10-20',
    'x, y',
    '[a]',
    '{a}',
    'кавычка "внутри"',
    "апостроф 'внутри'",
    '- пункт',
    '@maria',
    '*',
    'task.update.*',
    'обычный текст',
    'tab\there',
];

describe('канонический YAML', () => {
    it('пишет пример задачи из ТЗ в его стиле', () => {
        const out = emitFrontmatter(
            {
                blocked_by: ['TASK-0139'],
                score: { reach: 400, confidence: { value: 0.8, source: 'ai' } },
                id: null,
            },
            ['id', 'blocked_by', 'score'],
        );
        expect(out).toBe(
            'id: null\nblocked_by: [TASK-0139]\nscore:\n  reach: 400\n  confidence: { value: 0.8, source: ai }\n',
        );
    });

    it.each(tricky)(
        'строка %j читается обратно той же — в блоке, в списке и в объекте',
        (value) => {
            const data = { a: value, b: [value, 'x'], c: { d: value, e: { f: value } } };
            const yaml = emitFrontmatter(data, ['a', 'b', 'c']);
            expect(parse(yaml)).toEqual(data);
        },
    );

    it('многострочный текст — блочным скаляром', () => {
        const data = { note: 'первая строка\nвторая', title: 'А' };
        const yaml = emitFrontmatter(data, ['title', 'note']);
        expect(yaml).toContain('note: |');
        expect(parse(yaml)).toEqual(data);
    });

    it('списки объектов — блоком, элементы в строку', () => {
        const data = { links: [{ url: 'a', kind: 'b' }, ['x']] };
        expect(emitFrontmatter(data, ['links'])).toBe('links:\n  - { url: a, kind: b }\n  - [x]\n');
    });

    it('пустые коллекции, ключи с символами и CRLF', () => {
        const data = { 'ключ с пробелом': [], e: {}, n: { x: undefined } };
        const yaml = emitFrontmatter(data, Object.keys(data), '\r\n');
        expect(yaml).toBe('"ключ с пробелом": []\r\ne: {}\r\nn: {}\r\n');
        expect(parse(yaml)).toEqual({ 'ключ с пробелом': [], e: {}, n: {} });
    });

    it('пропускает undefined', () => {
        expect(emitFrontmatter({ a: undefined, b: 1 }, ['a', 'b'])).toBe('b: 1\n');
        expect(emitFlow({ a: undefined, b: 1 })).toBe('{ b: 1 }');
    });

    it('числа и логические значения', () => {
        expect(emitScalar(true, 'block')).toBe('true');
        expect(emitScalar(false, 'flow')).toBe('false');
        expect(emitScalar(0.25, 'flow')).toBe('0.25');
        expect(emitScalar(Number.NaN, 'block')).toBe('.nan');
        expect(emitScalar(Infinity, 'block')).toBe('.inf');
        expect(emitScalar(-Infinity, 'block')).toBe('-.inf');
        expect(() => emitScalar(Symbol('x'), 'block')).toThrow(TypeError);
    });
});
