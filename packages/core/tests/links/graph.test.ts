import { describe, expect, it } from 'vitest';

import { bestTarget, findLinkSpans, LinkGraph, LinkResolver, planLinkRewrite } from '../../src';
import { demoEntries } from '../tree/demo';

function demoFiles(): { files: Map<string, string>; all: string[] } {
    const entries = demoEntries();
    return {
        files: new Map(
            entries.filter((e) => e.head !== null).map((e) => [e.path, e.head as string]),
        ),
        all: entries.map((e) => e.path),
    };
}

describe('ссылки с позициями', () => {
    it('цель, заголовок, подпись, встраивание; код пропускается; позиции точные', () => {
        const text =
            'См. [[sbp-spec#Поток выплаты|поток]].\n`[[нет]]` и ![[calc.artifact]]\n```\n[[нет]]\n```\n[[TASK-0142]]';
        const spans = findLinkSpans(text);
        expect(spans.map((s) => [s.target, s.heading, s.alias, s.embed])).toEqual([
            ['sbp-spec', '#Поток выплаты', '|поток', false],
            ['calc.artifact', '', '', true],
            ['TASK-0142', '', '', false],
        ]);
        for (const span of spans)
            expect(text.slice(span.start, span.end)).toMatch(/^!?\[\[.*\]\]$/);
    });
});

describe('граф workspace-demo', () => {
    const { files, all } = demoFiles();
    const graph = new LinkGraph(files, all);

    it('обратные ссылки на «СБП — спецификацию»', () => {
        const sources = graph.backlinks('docs/payouts/sbp-spec.md').map((b) => b.source);
        expect(sources).toEqual(
            expect.arrayContaining([
                'docs/payouts/commission.md',
                'docs/payouts/requisites.md',
                'docs/adr/ADR-007-payout-provider.md',
                'sprints/2026-S22.md',
                'tasks/TASK-0142.md',
            ]),
        );
        expect(
            graph
                .backlinks('docs/payouts/sbp-spec.md')
                .find((b) => b.source === 'tasks/TASK-0142.md')?.count,
        ).toBe(2);
    });

    it('связанные задачи — как на макете: TASK-0142, TASK-0139, TASK-0147', () => {
        expect(graph.linkedTasks('docs/payouts/sbp-spec.md')).toEqual([
            'tasks/TASK-0139.md',
            'tasks/TASK-0142.md',
            'tasks/TASK-0147.md',
        ]);
    });

    it('исходящие и встраивания; битых ссылок в демо нет', () => {
        expect(graph.outgoing('docs/payouts/commission.md')).toEqual([
            { target: 'sbp-spec', path: 'docs/payouts/sbp-spec.md', embed: false },
            {
                target: 'payout-calculator.artifact',
                path: 'docs/payouts/payout-calculator.artifact.html',
                embed: true,
            },
        ]);
        expect(graph.outgoing('нет.md')).toEqual([]);
        expect(graph.broken()).toEqual([]);
        const withBroken = new LinkGraph(new Map([['a.md', '[[нет]] [[a]]']]));
        expect(withBroken.broken()).toEqual([{ source: 'a.md', target: 'нет' }]);
        expect(withBroken.backlinks('a.md')).toEqual([]);
    });
});

describe('лучшая цель ссылки', () => {
    const resolver = new LinkResolver([
        'docs/a/spec.md',
        'docs/b/spec.md',
        'docs/payouts/sbp.md',
        'tasks/TASK-0142.md',
        'tasks/_drafts/01JBV4Q8R6KX2M9T3W5Y7Z0A1C.md',
        'docs/payouts/calc.artifact.html',
        'CLAUDE.md',
    ]);
    it.each([
        ['docs/payouts/sbp.md', false, 'sbp'],
        ['docs/payouts/sbp.md', true, 'payouts/sbp'],
        ['docs/a/spec.md', false, 'a/spec'],
        ['tasks/TASK-0142.md', false, 'TASK-0142'],
        ['tasks/_drafts/01JBV4Q8R6KX2M9T3W5Y7Z0A1C.md', false, 'draft:01JBV4Q8R6KX2M9T3W5Y7Z0A1C'],
        ['docs/payouts/calc.artifact.html', false, 'calc.artifact'],
        ['CLAUDE.md', true, 'CLAUDE'],
        ['docs/нет.md', false, 'docs/нет'],
    ])('%s (путь: %s) → %s', (path, preferPath, target) => {
        expect(bestTarget(path, resolver, preferPath)).toBe(target);
    });
});

describe('перепись ссылок при переименовании и переносе', () => {
    it('критерий: документ с 40 входящими ссылками разных видов — 0 битых после переименования', () => {
        const files = new Map<string, string>([
            ['docs/payouts/sbp-spec.md', '# СБП\n\n## Поток выплаты\n'],
        ]);
        const styles = [
            '[[sbp-spec]]',
            '[[sbp-spec#Поток выплаты]]',
            '[[sbp-spec|спецификация]]',
            '[[payouts/sbp-spec]]',
            '[[docs/payouts/sbp-spec#Поток выплаты|поток]]',
            '![[sbp-spec]]',
            '`[[sbp-spec]]` — в коде не трогаем',
            '[[TASK-0001]] и [[sbp-spec]] в одной строке',
        ];
        for (let i = 0; i < 40; i += 1) {
            files.set(
                `docs/notes/note-${String(i).padStart(2, '0')}.md`,
                `# Заметка ${i}\n\nСм. ${styles[i % styles.length]}.\n`,
            );
        }
        files.set('tasks/TASK-0001.md', '---\nid: TASK-0001\n---\n');
        const rename: [string, string] = [
            'docs/payouts/sbp-spec.md',
            'docs/payouts/vyplaty-po-sbp.md',
        ];
        const rewrite = planLinkRewrite([rename], files);

        // Все 40 файлов со ссылкой на документ переписаны, кроме тех, где ссылка только в коде.
        const linked = [...files.keys()].filter(
            (p) => p.startsWith('docs/notes/') && !files.get(p)?.includes('`[[sbp-spec]]`'),
        );
        expect(rewrite.texts.size).toBe(linked.length);
        expect(rewrite.links).toBe(linked.length);
        const after = new Map([...files].filter(([p]) => p !== rename[0]));
        after.set(rename[1], files.get(rename[0]) ?? '');
        for (const [path, text] of rewrite.texts) after.set(path, text);
        const graph = new LinkGraph(after);
        expect(graph.broken()).toEqual([]);
        expect(graph.backlinks(rename[1]).length).toBe(linked.length);
        // Стиль сохранился.
        expect(rewrite.texts.get('docs/notes/note-00.md')).toContain('[[vyplaty-po-sbp]]');
        expect(rewrite.texts.get('docs/notes/note-01.md')).toContain(
            '[[vyplaty-po-sbp#Поток выплаты]]',
        );
        expect(rewrite.texts.get('docs/notes/note-02.md')).toContain(
            '[[vyplaty-po-sbp|спецификация]]',
        );
        expect(rewrite.texts.get('docs/notes/note-03.md')).toContain('[[payouts/vyplaty-po-sbp]]');
        expect(rewrite.texts.get('docs/notes/note-04.md')).toContain(
            '[[payouts/vyplaty-po-sbp#Поток выплаты|поток]]',
        );
        expect(rewrite.texts.get('docs/notes/note-05.md')).toContain('![[vyplaty-po-sbp]]');
        expect(rewrite.texts.has('docs/notes/note-06.md')).toBe(false);
        expect(rewrite.texts.get('docs/notes/note-07.md')).toBe(
            '# Заметка 7\n\nСм. [[TASK-0001]] и [[vyplaty-po-sbp]] в одной строке.\n',
        );
    });

    it('перенос папки: ссылки на файлы внутри и тексты самих перенесённых файлов', () => {
        const files = new Map([
            ['docs/payouts/a.md', 'См. [[payouts/b]] и [[b]].'],
            ['docs/payouts/b.md', '# B'],
            ['docs/other.md', '[[payouts/a]], [[docs/payouts/b]], [[a#X]]'],
        ]);
        const rewrite = planLinkRewrite(
            [
                ['docs/payouts/a.md', 'docs/finance/payouts/a.md'],
                ['docs/payouts/b.md', 'docs/finance/payouts/b.md'],
            ],
            files,
        );
        expect(rewrite.texts.get('docs/finance/payouts/a.md')).toBe(
            'См. [[finance/payouts/b]] и [[b]].',
        );
        expect(rewrite.texts.get('docs/other.md')).toBe(
            '[[finance/payouts/a]], [[finance/payouts/b]], [[a#X]]',
        );
        expect(rewrite.links).toBe(3);
    });

    it('новое имя совпало с чужим коротким — чужие ссылки становятся путём, чтобы не стать неоднозначными', () => {
        const files = new Map([
            ['docs/a/spec.md', '# A'],
            ['docs/b/old.md', '# B'],
            ['docs/c.md', 'Ссылки: [[spec]] и [[old]].'],
        ]);
        const rewrite = planLinkRewrite([['docs/b/old.md', 'docs/b/spec.md']], files);
        expect(rewrite.texts.get('docs/c.md')).toBe('Ссылки: [[a/spec]] и [[b/spec]].');
    });

    it('битые ссылки и ссылки на другое не меняются; нечего переписывать — пусто', () => {
        const files = new Map([
            ['docs/a.md', '[[нет]] [[b]]'],
            ['docs/b.md', '#'],
            ['docs/c.md', '#'],
        ]);
        expect(planLinkRewrite([['docs/c.md', 'docs/d.md']], files)).toEqual({
            texts: new Map(),
            links: 0,
        });
    });
});
