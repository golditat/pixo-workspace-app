import { describe, expect, it } from 'vitest';

import { ARTIFACT_MAX_BYTES, artifactMetaSchema, checkArtifactHtml } from '../../src';
import { artifactHtml, artifactMeta, withFields } from './examples';

function issues(html: string): string[] {
    const result = checkArtifactHtml(html);
    return result.success ? [] : result.issues.map((i) => i.message);
}

describe('artifact-meta', () => {
    it('принимает пример и минимальные метаданные', () => {
        expect(artifactMetaSchema.safeParse(artifactMeta).success).toBe(true);
        expect(
            artifactMetaSchema.safeParse({
                title: 'Схема',
                kind: 'diagram',
                created_by: 'agent:digest',
            }).success,
        ).toBe(true);
    });

    it.each([
        ['неизвестный вид', { kind: 'game' }],
        ['незаявленная сущность', { data: ['comments'] }],
        ['prompt строкой', { prompt: 'одной строкой' }],
        ['пустой запрос в истории', { prompt: [''] }],
        ['нет автора', { created_by: undefined }],
    ])('отклоняет: %s', (_name, patch) => {
        expect(artifactMetaSchema.safeParse(withFields(artifactMeta, patch)).success).toBe(false);
    });
});

describe('HTML артефакта', () => {
    it('принимает самодостаточный файл', () => {
        const result = checkArtifactHtml(artifactHtml());
        expect(result.success).toBe(true);
        expect(result.success && result.meta.kind).toBe('calculator');
        expect(result.success && 'state' in result).toBe(false);
    });

    it('читает сохранённое состояние', () => {
        const html = artifactHtml(
            artifactMeta,
            '<script type="application/json" id="artifact-state">{"vat":true}</script>',
        );
        const result = checkArtifactHtml(html);
        expect(result.success && result.state).toEqual({ vat: true });
    });

    it.each([
        ['внешний скрипт', '<script src="app.js"></script>', 'script src'],
        ['link на стили', '<link rel="stylesheet" href="style.css">', '<link>'],
        ['картинка по https', '<img src="https://example.com/a.png">', 'Внешний адрес'],
        ['адрес без схемы', "<img src='//cdn.example.com/a.png'>", 'Внешний адрес'],
        ['ссылка без кавычек', '<a href=http://example.com>x</a>', 'Внешний адрес'],
        ['javascript: в ссылке', '<a href="javascript:alert(1)">x</a>', 'Внешний адрес'],
        ['форма наружу', '<form action="https://example.com/send"></form>', 'Внешний адрес'],
        [
            'srcset наружу',
            '<img srcset="data:image/png;base64,AA 1x, https://e.com/b.png 2x">',
            'Внешний адрес',
        ],
        [
            'шрифт по url()',
            '<style>@font-face { src: url("https://e.com/f.woff2"); }</style>',
            'CSS',
        ],
        ['@import', '<style>@import "//e.com/x.css";</style>', 'CSS'],
        [
            'битое состояние',
            '<script type="application/json" id="artifact-state">{oops</script>',
            'artifact-state',
        ],
    ])('отклоняет: %s', (_name, extra, text) => {
        expect(issues(artifactHtml(artifactMeta, extra)).join(' ')).toContain(text);
    });

    it('отклоняет файл без метаданных, с битым JSON и с повтором', () => {
        expect(issues('<html><body></body></html>').join(' ')).toContain('artifact-meta');
        expect(
            issues('<script type="application/json" id="artifact-meta">{oops</script>').join(' '),
        ).toContain('не JSON');
        const twice = artifactHtml(
            artifactMeta,
            `<script id="artifact-meta" type="application/json">${JSON.stringify(artifactMeta)}</script>`,
        );
        expect(issues(twice).join(' ')).toContain('больше одного раза');
    });

    it('показывает путь ошибки в метаданных', () => {
        const result = checkArtifactHtml(artifactHtml(withFields(artifactMeta, { kind: 'game' })));
        expect(result.success).toBe(false);
        expect(!result.success && result.issues[0]?.path).toEqual(['artifact-meta', 'kind']);
    });

    it('отклоняет файл больше 512 КБ', () => {
        const big = artifactHtml(artifactMeta, `<!-- ${'я'.repeat(ARTIFACT_MAX_BYTES / 2)} -->`);
        expect(issues(big).join(' ')).toContain('512 КБ');
    });
});
