import { describe, expect, it } from 'vitest';

import { diff3 } from '../../src';

const s = (text: string) => text.split('');

describe('diff3', () => {
    it('правки в разных местах сливаются', () => {
        const chunks = diff3(s('abcde'), s('aXcde'), s('abcdY'));
        expect(chunks.flatMap((c) => (c.kind === 'conflict' ? ['!'] : c.items)).join('')).toBe(
            'aXcdY',
        );
        expect(chunks.map((c) => c.kind)).toEqual(['stable', 'resolved', 'stable', 'resolved']);
    });

    it('одинаковая правка с двух сторон — один раз', () => {
        const chunks = diff3(s('abc'), s('aXc'), s('aXc'));
        expect(chunks).toEqual([
            { kind: 'stable', items: ['a'] },
            { kind: 'resolved', items: ['X'], from: 'both' },
            { kind: 'stable', items: ['c'] },
        ]);
    });

    it('разные правки одного места — конфликт', () => {
        expect(diff3(s('abc'), s('aXc'), s('aYc'))).toEqual([
            { kind: 'stable', items: ['a'] },
            { kind: 'conflict', base: ['b'], ours: ['X'], theirs: ['Y'] },
            { kind: 'stable', items: ['c'] },
        ]);
    });

    it('вставки, удаления и пустые последовательности', () => {
        const join = (chunks: ReturnType<typeof diff3<string>>) =>
            chunks.flatMap((c) => (c.kind === 'conflict' ? ['!'] : c.items)).join('');
        expect(join(diff3(s('abc'), s('abcX'), s('Yabc')))).toBe('YabcX');
        expect(join(diff3(s('abc'), s('ac'), s('abc')))).toBe('ac');
        expect(diff3([], [], [])).toEqual([]);
        expect(join(diff3([], s('a'), []))).toBe('a');
        expect(diff3([], s('a'), s('b'))).toEqual([
            { kind: 'conflict', base: [], ours: ['a'], theirs: ['b'] },
        ]);
    });

    it('своё сравнение элементов', () => {
        const chunks = diff3(['A'], ['a'], ['A'], (x, y) => x.toLowerCase() === y.toLowerCase());
        expect(chunks).toEqual([{ kind: 'stable', items: ['a'] }]);
    });
});
