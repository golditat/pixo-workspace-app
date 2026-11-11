import { describe, expect, it } from 'vitest';

import {
    checkFileData,
    deleteImpact,
    moveTarget,
    parseMarkdown,
    planCreate,
    planMove,
    planRename,
    slugify,
    uniquePath,
} from '../../src';
import { demoEntries } from './demo';

describe('имена файлов', () => {
    it.each([
        ['СБП — спецификация', 'sbp-spetsifikatsiya'],
        ['Расчёт комиссии', 'raschet-komissii'],
        ['ADR-008 · Новый провайдер', 'adr-008-novyi-provaider'],
        ['   ', 'document'],
        ['Щука и ёжик', 'schuka-i-ezhik'],
        ['a'.repeat(100), 'a'.repeat(80)],
    ])('%s → %s', (title, slug) => {
        expect(slugify(title)).toBe(slug);
    });

    it('свободный путь', () => {
        const existing = new Set(['docs/a.md', 'docs/a-2.md']);
        expect(uniquePath('docs', 'a', existing)).toBe('docs/a-3.md');
        expect(uniquePath('docs', 'b', existing)).toBe('docs/b.md');
        expect(uniquePath('', 'b', existing)).toBe('b.md');
    });
});

describe('создание документа', () => {
    it('пустой: title и заголовок, проходит схему', () => {
        const { path, text } = planCreate('docs/payouts', 'Лимиты выплат', new Set());
        expect(path).toBe('docs/payouts/limity-vyplat.md');
        expect(text).toBe('---\ntitle: Лимиты выплат\n---\n# Лимиты выплат\n');
        const parsed = parseMarkdown(text);
        expect(parsed.success && checkFileData(path, parsed.file.data).success).toBe(true);
    });

    it('из шаблона: поля шаблона без пустых, заголовок заменён', () => {
        const template = '---\ntitle: \ntype: spec\nstatus: draft\n---\n# Название\n\n## Зачем\n';
        const { text } = planCreate('docs', 'Возвраты', new Set(), template);
        expect(text).toBe(
            '---\ntitle: Возвраты\ntype: spec\nstatus: draft\n---\n# Возвраты\n\n## Зачем\n',
        );
        expect(planCreate('docs', '', new Set(['docs/novyi-dokument.md'])).path).toBe(
            'docs/novyi-dokument-2.md',
        );
        expect(planCreate('docs', 'x', new Set(), '---\na: [\n---\n').text).toBe(
            '---\ntitle: x\n---\n# x\n',
        );
    });
});

describe('переименование и перенос', () => {
    const paths = new Set([
        'docs/payouts/sbp-spec.md',
        'docs/payouts/a.artifact.html',
        'docs/adr/x.md',
        'docs/limits/y.md',
    ]);

    it('новый путь из названия, расширение сохраняется', () => {
        expect(planRename('docs/payouts/sbp-spec.md', 'Выплаты по СБП', paths, false)).toBe(
            'docs/payouts/vyplaty-po-sbp.md',
        );
        expect(planRename('docs/payouts/sbp-spec.md', 'sbp spec', paths, false)).toBe(
            'docs/payouts/sbp-spec.md',
        );
        expect(planRename('docs/payouts/a.artifact.html', 'Калькулятор', paths, false)).toBe(
            'docs/payouts/kalkulyator.artifact.html',
        );
        expect(planRename('docs/adr', 'Limits', paths, true)).toBe('docs/limits-2');
        expect(planRename('docs/adr', 'Решения', paths, true)).toBe('docs/resheniya');
        expect(planRename('top.md', 'Верх', new Set(['top.md']), false)).toBe('verh.md');
        expect(planRename('docs', 'Документы', paths, true)).toBe('dokumenty');
    });

    it('перенос файла и папки целиком', () => {
        expect(planMove('docs/payouts', 'docs/finance/payouts', paths)).toEqual([
            ['docs/payouts/a.artifact.html', 'docs/finance/payouts/a.artifact.html'],
            ['docs/payouts/sbp-spec.md', 'docs/finance/payouts/sbp-spec.md'],
        ]);
        expect(planMove('docs/adr/x.md', 'docs/x.md', paths)).toEqual([
            ['docs/adr/x.md', 'docs/x.md'],
        ]);
    });

    it('куда можно переносить', () => {
        expect(moveTarget('docs/payouts/sbp-spec.md', 'docs/adr')).toBe('docs/adr/sbp-spec.md');
        expect(moveTarget('docs/payouts', 'docs/payouts/sub')).toBeNull();
        expect(moveTarget('docs/payouts', 'docs/payouts')).toBeNull();
        expect(moveTarget('docs/payouts/sbp-spec.md', 'docs/payouts')).toBeNull();
        expect(moveTarget('docs/x.md', '')).toBe('x.md');
    });
});

describe('удаление: сколько ссылок станет битыми', () => {
    const entries = demoEntries();
    const all = entries.map((e) => e.path);
    const markdown = new Map(entries.filter((e) => e.head).map((e) => [e.path, e.head as string]));

    it('документ «СБП — спецификация»', () => {
        const impact = deleteImpact('docs/payouts/sbp-spec.md', markdown, all);
        expect(impact.files).toEqual(['docs/payouts/sbp-spec.md']);
        expect(impact.sources).toEqual(
            expect.arrayContaining([
                'docs/payouts/commission.md',
                'sprints/2026-S22.md',
                'tasks/TASK-0142.md',
            ]),
        );
        expect(impact.links).toBeGreaterThanOrEqual(impact.sources.length);
    });

    it('папка целиком — ссылки изнутри не считаются', () => {
        const impact = deleteImpact('docs/payouts', markdown, all);
        expect(impact.files).toContain('docs/payouts/payout-calculator.artifact.html');
        expect(impact.sources).not.toContain('docs/payouts/commission.md');
        expect(impact.sources).toContain('tasks/TASK-0142.md');
    });

    it('файл, на который никто не ссылается', () => {
        expect(deleteImpact('templates/bug.md', markdown, all)).toEqual({
            files: ['templates/bug.md'],
            links: 0,
            sources: [],
        });
    });
});
