import { describe, expect, it } from 'vitest';

import { checkArtifactHtml, parseArtifact, serializeArtifact } from '../../src';
import { readFixture } from './fixtures';

const html = readFixture('docs/payouts/payout-calculator.artifact.html');

function load(text: string) {
    const result = parseArtifact(text);
    if (!result.success) throw new Error(result.issues[0]?.message);
    return result.file;
}

describe('артефакт', () => {
    it('правка метаданных меняет только artifact-meta', () => {
        const file = load(html);
        (file.meta.prompt as string[]).push('Добавь переключатель НДС');
        const out = serializeArtifact(file);
        const [before, after] = html.split(
            /<script type="application\/json" id="artifact-meta">[\s\S]*?<\/script>/,
        );
        expect(out.startsWith(before ?? '')).toBe(true);
        expect(out.endsWith(after ?? '')).toBe(true);
        expect(load(out).meta.prompt).toEqual([
            'Калькулятор комиссии по сумме выплаты',
            'Добавь переключатель НДС',
        ]);
        expect(checkArtifactHtml(out).success).toBe(true);
    });

    it('сохранение состояния: добавить, изменить, убрать', () => {
        const file = load(html);
        file.state = { sum: 25000 };
        const withState = serializeArtifact(file);
        expect(withState).toContain('<script type="application/json" id="artifact-state">');
        expect(checkArtifactHtml(withState)).toMatchObject({
            success: true,
            state: { sum: 25000 },
        });

        const next = load(withState);
        next.state = { sum: 30000 };
        expect(load(serializeArtifact(next)).state).toEqual({ sum: 30000 });

        next.state = undefined;
        expect(serializeArtifact(next)).toBe(html);
    });

    it('</script> внутри строки не ломает файл', () => {
        const file = load(html);
        file.meta.title = 'Опасный </script><script>alert(1)</script>';
        const out = serializeArtifact(file);
        expect(load(out).meta.title).toBe(file.meta.title);
        expect(out.match(/<\/script>/g)?.length).toBe(html.match(/<\/script>/g)?.length);
    });

    it('ошибки разбора', () => {
        expect(parseArtifact('<html></html>').success).toBe(false);
        expect(
            parseArtifact('<script type="application/json" id="artifact-meta">{</script>').success,
        ).toBe(false);
        expect(
            parseArtifact('<script type="application/json" id="artifact-meta">[1]</script>')
                .success,
        ).toBe(false);
        expect(
            parseArtifact(
                '<script type="application/json" id="artifact-meta">{}</script><script type="application/json" id="artifact-state">{</script>',
            ).success,
        ).toBe(false);
    });
});
