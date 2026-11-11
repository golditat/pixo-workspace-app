import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { DEFAULT_STATUSES } from '@pixo/core';
import { DEMO_DIR, readWorkspace } from '@pixo/fixtures';
import { beforeAll, describe, expect, it } from 'vitest';

import { createTransformersEmbedder, type Embedder, SearchIndex } from '../src';

// Критерий P-24 (M5): на 30 эталонных вопросах нужный файл — в первой пятёрке для ≥ 80 %.
// Настоящая модель (multilingual-e5-small, ~120 МБ): первый запуск скачивает её в кэш.

const ROOT = join(import.meta.dirname, '../../..');
const CACHE = process.env.PIXO_MODEL_CACHE ?? join(ROOT, 'node_modules/.cache/pixo-models');
const QUESTIONS = JSON.parse(
    readFileSync(join(ROOT, 'fixtures/search/questions.json'), 'utf8'),
) as {
    questions: { question: string; expect: string[] }[];
};
const options = { me: 'margarita-p', statuses: DEFAULT_STATUSES, contentLimit: 20 };

describe('смысловой поиск на эталонных вопросах', () => {
    const index = new SearchIndex();
    let embedder: Embedder;

    beforeAll(async () => {
        embedder = await createTransformersEmbedder({ cacheDir: CACHE });
        index.build(readWorkspace(DEMO_DIR));
        await index.embedPending(embedder, { batch: 32 });
    }, 600_000);

    it('критерий: нужный файл в первой пятёрке для ≥ 80 % вопросов', async () => {
        let hybrid = 0;
        let lexical = 0;
        const misses: string[] = [];
        for (const { question, expect: wanted } of QUESTIONS.questions) {
            const result = await index.searchHybrid(question, options, embedder);
            expect(result.mode).toBe('hybrid');
            if (result.ranked.slice(0, 5).some((p) => wanted.includes(p))) hybrid += 1;
            else misses.push(`${question} → ${result.ranked.slice(0, 5).join(', ')}`);
            if (
                index
                    .search(question, options)
                    .ranked.slice(0, 5)
                    .some((p) => wanted.includes(p))
            )
                lexical += 1;
        }
        const total = QUESTIONS.questions.length;
        console.log(
            `Первая пятёрка: гибрид ${hybrid}/${total}, только полнотекст ${lexical}/${total}`,
        );
        if (misses.length > 0) console.log(`Мимо:\n${misses.join('\n')}`);
        expect(total).toBe(30);
        expect(hybrid / total).toBeGreaterThanOrEqual(0.8);
        expect(hybrid).toBeGreaterThanOrEqual(lexical);
    }, 120_000);

    it('.aiignore: закрытые пути без векторов, находятся только полнотекстом', async () => {
        const local = new SearchIndex();
        const files = new Map(readWorkspace(DEMO_DIR));
        files.set('finance/salaries.md', '# Зарплаты\nФонд оплаты труда команды на квартал.');
        local.build(files);
        await local.embedPending(embedder);
        const status = local.vectorStatus();
        expect(status.done).toBe(status.total);
        // Полнотекст находит, смысловой поиск — нет: вектора у закрытого файла нет.
        const exact = await local.searchHybrid('зарплаты', options, embedder);
        expect(exact.ranked.slice(0, 5)).toContain('finance/salaries.md');
        const meaning = await local.searchHybrid('вознаграждение персонала', options, embedder);
        expect(meaning.ranked).not.toContain('finance/salaries.md');
        // Без .aiignore тот же вопрос находит файл по смыслу — значит, отсекает именно .aiignore.
        local.setAiIgnore([]);
        await local.embedPending(embedder);
        const open = await local.searchHybrid('вознаграждение персонала', options, embedder);
        expect(open.ranked.slice(0, 5)).toContain('finance/salaries.md');
    }, 120_000);
});
