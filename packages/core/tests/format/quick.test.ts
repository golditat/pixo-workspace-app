import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';
import { parseDocument } from 'yaml';

import { quickFrontmatter, readFrontmatter, splitMarkdown } from '../../src';

const DEMO = join(__dirname, '../../../../fixtures/workspace-demo');

function full(yaml: string): unknown {
    return parseDocument(yaml).toJS();
}

describe('быстрый frontmatter', () => {
    it('совпадает с полным разбором на всех Markdown-файлах workspace-demo', () => {
        let quick = 0;
        for (const entry of readdirSync(DEMO, { recursive: true, withFileTypes: true })) {
            if (!entry.isFile() || !entry.name.endsWith('.md')) continue;
            const { yaml } = splitMarkdown(
                readFileSync(join(entry.parentPath, entry.name), 'utf8'),
            );
            if (yaml === null) continue;
            const result = quickFrontmatter(yaml);
            if (result) {
                quick += 1;
                expect(result).toEqual(full(yaml));
            }
        }
        expect(quick).toBeGreaterThan(40);
    });

    it.each([
        'a: 1\nb: -2\nc: +3\nd: 007\ne: 0.8\nf: .5\ng: 1e3\nh: 1.\n',
        'a: true\nb: false\nc: null\nd: ~\ne:\nf: ""\n',
        "title: \"Кавычки: и #решётка\"\nb: 'одинарные ''внутри'''\n",
        'tags: [выплаты, сбп]\nempty: []\nmap: {}\nflow: { value: 0.8, source: ai }\n',
        'score:\n  reach: 400\n  confidence: { value: 0.8, source: ai }\nnext: x\n',
        'opened:\nafter: 1\n',
        'date: 2026-10-20T09:14:00Z\nday: 2026-11-12\nlogin: agent:statuses\n',
        'text: с пробелами и, запятой\nurl: https://example.com/a\n',
    ])('совпадает: %s', (yaml) => {
        expect(quickFrontmatter(yaml)).toEqual(full(yaml));
    });

    it.each([
        'a: 1 # комментарий\n',
        '# комментарий\na: 1\n',
        'list:\n  - a\n  - b\n',
        'a: |\n  текст\n',
        'a: &x 1\nb: *x\n',
        'a: True\n',
        'a: 0x1F\n',
        'a: .inf\n',
        'a: [x, "y, z"]\n',
        'a: { b: [1] }\n',
        'a: b: c\n',
        'a: 1\na: 2\n',
        'deep:\n  b:\n    c: 1\n',
        'a: "x\\q"\n',
        "a: 'x'y'\n",
        'a: [x, ]\n',
        'a: {b}\n',
        'a: 99999999999999999999\n',
        '  a: 1\n',
        'a: [x\n',
        'a: {b: 1\n',
        'a: -x\n',
        'a: "незакрытая\n',
        'a: { b: 1, b: 2 }\n',
        's:\n  x: 1\n  x: 2\n',
        'k: v:\n',
    ])('сомнительное — полный разбор: %s', (yaml) => {
        expect(quickFrontmatter(yaml)).toBeNull();
    });

    it('файл: быстрый путь, полный разбор, без frontmatter, битый', () => {
        expect(readFrontmatter('---\na: 1\n---\nТело')).toEqual({ data: { a: 1 }, body: 'Тело' });
        expect(readFrontmatter('---\nl:\n  - x\n---\n')).toEqual({ data: { l: ['x'] }, body: '' });
        expect(readFrontmatter('Только текст')).toEqual({ data: {}, body: 'Только текст' });
        expect(readFrontmatter('---\na: [\n---\n')).toBeNull();
        expect(readFrontmatter('---\n- a\n---\n')).toBeNull();
        expect(readFrontmatter('---\n# пусто\n---\n')).toEqual({ data: {}, body: '' });
    });
});
