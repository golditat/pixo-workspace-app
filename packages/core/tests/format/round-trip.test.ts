import { describe, expect, it } from 'vitest';

import {
    canonicalMarkdown,
    checkArtifactHtml,
    checkFileData,
    fieldOrderFor,
    parseDataFile,
    parseMarkdown,
    parseYaml,
    serializeDataFile,
    type Workspace,
} from '../../src';
import { fixturePaths, readFixture } from './fixtures';

const paths = fixturePaths();

function workspace(): Workspace {
    const parsed = parseYaml(readFixture('workspace.yml'));
    if (!parsed.success) throw new Error('workspace.yml не читается');
    return parsed.file.data as Workspace;
}

describe('round-trip на фикстурах', () => {
    it('фикстуры на месте', () => {
        expect(paths.length).toBeGreaterThanOrEqual(12);
    });

    it.each(paths)('%s: прочитал → записал → байт-в-байт', (path) => {
        const text = readFixture(path);
        const parsed = parseDataFile(path, text);
        expect(parsed.success).toBe(true);
        if (!parsed.success) return;
        expect(serializeDataFile(path, parsed.value)).toBe(text);
    });

    it.each(paths)('%s: проходит схему', (path) => {
        const text = readFixture(path);
        if (path.endsWith('.artifact.html')) {
            expect(checkArtifactHtml(text)).toMatchObject({ success: true });
            return;
        }
        const parsed = parseDataFile(path, text);
        if (!parsed.success || parsed.value.format === 'artifact') throw new Error(path);
        const data = parsed.value.file.data;
        expect(checkFileData(path, data, { workspace: workspace() })).toMatchObject({
            success: true,
        });
    });
});

describe('канонический вид', () => {
    // Файлы, записанные приложением, уже канонические: перезапись с нуля даёт тот же текст.
    it.each([
        'tasks/TASK-0142.md',
        'tasks/_drafts/01JBQ7ZK3X4Y5Z6A7B8C9D0E1F.md',
        'comments/TASK-0142/20261029T101200Z-ivan-petrov.md',
        'sprints/2026-S22.md',
        'docs/payouts/sbp-spec.md',
        'docs/notes/только-frontmatter.md',
    ])('%s совпадает с каноническим', (path) => {
        const text = readFixture(path);
        const parsed = parseMarkdown(text);
        if (!parsed.success) throw new Error(path);
        expect(canonicalMarkdown(parsed.file, fieldOrderFor(path))).toBe(text);
    });
});
