import { buildTree, detectFileKind } from '@pixo/core';
import { describe, expect, it } from 'vitest';

import { checkWorkspace, createRandom, generateLargeWorkspace, planLarge } from '../src';

describe('генератор большого пространства', () => {
    it('10 000 файлов: все проходят схемы, round-trip и ссылки', () => {
        const files = generateLargeWorkspace();
        expect(files.size).toBe(10_000);
        expect(checkWorkspace(files)).toEqual([]);
        const counts: Record<string, number> = {};
        for (const path of files.keys()) {
            const kind = detectFileKind(path) ?? 'other';
            counts[kind] = (counts[kind] ?? 0) + 1;
        }
        // Бюджеты НФТ: доска на 1 000 задач, очередь из 500 — задач с запасом.
        expect(counts.task).toBeGreaterThan(3500);
        expect(counts.doc).toBeGreaterThan(2000);
        expect(counts.comment).toBeGreaterThan(2000);
    }, 60_000);

    it('одно зерно — одинаковые файлы, другое — другие', () => {
        const a = generateLargeWorkspace({ files: 300, seed: 42 });
        const b = generateLargeWorkspace({ files: 300, seed: 42 });
        const c = generateLargeWorkspace({ files: 300, seed: 43 });
        expect([...a]).toEqual([...b]);
        expect([...a]).not.toEqual([...c]);
    });

    it.each([60, 61, 999, 2500])('%i файлов — ровно столько и без ошибок', (n) => {
        const files = generateLargeWorkspace({ files: n, seed: n });
        expect(files.size).toBe(n);
        expect(checkWorkspace(files)).toEqual([]);
    });

    it('слишком мало файлов — ошибка', () => {
        expect(() => generateLargeWorkspace({ files: 10 })).toThrow(RangeError);
    });

    it('план делит файлы без остатка', () => {
        const plan = planLarge(10_000);
        const sum = Object.values(plan).reduce((a, b) => a + b, 0);
        expect(sum).toBe(10_000);
    });

    it('генератор случайных чисел детерминирован и в границах', () => {
        const r = createRandom(1);
        const values = Array.from({ length: 1000 }, () => r.int(3, 7));
        expect(Math.min(...values)).toBe(3);
        expect(Math.max(...values)).toBe(7);
        expect(createRandom(5).next()).toBe(createRandom(5).next());
        expect(typeof r.chance(0.5)).toBe('boolean');
        expect(['a', 'b']).toContain(r.pick(['a', 'b']));
    });
});

describe('бюджеты НФТ на 10 000 файлах', () => {
    it('дерево строится быстрее 2 с (холодный старт до дерева)', () => {
        const files = generateLargeWorkspace();
        // Как снимок из Rust: начало Markdown-файлов, 4 КБ.
        const entries = [...files].map(([path, text]) => ({
            path,
            head: path.endsWith('.md') ? text.slice(0, 4096) : null,
        }));
        const started = performance.now();
        const tree = buildTree(entries);
        const elapsed = performance.now() - started;
        expect(tree.find((n) => n.path === 'tasks')?.count).toBeGreaterThan(3500);
        expect(elapsed).toBeLessThan(2000);
    }, 60_000);
});
