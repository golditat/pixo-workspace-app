import { describe, expect, it } from 'vitest';

import { countInboundLinks, extractLinks, linkName, LinkResolver } from '../../src';

describe('ссылки', () => {
    it('разбор: ссылки, встраивания, заголовки и подписи; код пропускается', () => {
        const body =
            'См. [[sbp-spec]], [[sbp-spec#Поток]] и [[TASK-0142|задачу]].\n![[calc.artifact]]\n`[[нет]]`\n```\n[[нет]]\n```\n';
        expect(extractLinks(body)).toEqual(['sbp-spec', 'sbp-spec', 'TASK-0142', 'calc.artifact']);
    });

    it('разрешение по правилам ТЗ', () => {
        const resolver = new LinkResolver([
            'tasks/TASK-0142.md',
            'tasks/_drafts/01JBV4Q8R6KX2M9T3W5Y7Z0A1C.md',
            'docs/payouts/sbp-spec.md',
            'docs/payouts/calc.artifact.html',
            'docs/a/index.md',
            'docs/b/index.md',
        ]);
        expect(resolver.resolve('TASK-0142')).toBe('tasks/TASK-0142.md');
        expect(resolver.resolve('TASK-0999')).toBeNull();
        expect(resolver.resolve('draft:01JBV4Q8R6KX2M9T3W5Y7Z0A1C')).toBe(
            'tasks/_drafts/01JBV4Q8R6KX2M9T3W5Y7Z0A1C.md',
        );
        expect(resolver.resolve('draft:нет')).toBeNull();
        expect(resolver.resolve('docs/payouts/sbp-spec')).toBe('docs/payouts/sbp-spec.md');
        expect(resolver.resolve('payouts/sbp-spec')).toBe('docs/payouts/sbp-spec.md');
        expect(resolver.resolve('payouts/calc.artifact')).toBe('docs/payouts/calc.artifact.html');
        expect(resolver.resolve('payouts/нет')).toBeNull();
        expect(resolver.resolve('sbp-spec')).toBe('docs/payouts/sbp-spec.md');
        expect(resolver.resolve('calc.artifact')).toBe('docs/payouts/calc.artifact.html');
        expect(resolver.resolve('index')).toBeNull();
        expect(linkName('docs/x/y.md')).toBe('y');
    });

    it('входящие ссылки', () => {
        const files = new Map([
            ['docs/a.md', '[[b]] и [[b#Раздел]]'],
            ['docs/b.md', '[[a]]'],
            ['docs/c.md', '[[нет]]'],
        ]);
        expect(countInboundLinks(new Set(['docs/b.md']), files, files.keys())).toEqual({
            links: 2,
            sources: ['docs/a.md'],
        });
    });
});
