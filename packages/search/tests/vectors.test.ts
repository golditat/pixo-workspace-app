/* eslint-disable @typescript-eslint/require-await -- выдуманные асинхронные реализации интерфейсов */
import { DEFAULT_STATUSES } from '@pixo/core';
import { describe, expect, it } from 'vitest';

import {
    type Embedder,
    matchesGlob,
    mirrorFetch,
    mirrorUrl,
    parseAiIgnore,
    reciprocalRankFusion,
    SearchIndex,
    type VectorCache,
    VectorIndex,
    vectorKey,
} from '../src';

const options = { me: 'margarita-p', statuses: DEFAULT_STATUSES };

/** Выдуманная модель: вектор — есть ли в тексте слово из словаря «смыслов». */
const MEANINGS = [
    ['деньги', 'оплата', 'выплата', 'зарплата', 'вознаграждение'],
    ['ошибка', 'сбой', 'баг', 'падение'],
    ['отпуск', 'отдых', 'каникулы'],
];

function fakeEmbedder(): Embedder & { calls: number; texts: number } {
    const embedder = {
        model: 'fake',
        calls: 0,
        texts: 0,
        async embed(texts: readonly string[]): Promise<Float32Array[]> {
            embedder.calls += 1;
            embedder.texts += texts.length;
            return texts.map((text) => {
                const lower = text.toLowerCase();
                const v = new Float32Array(MEANINGS.length + 1);
                MEANINGS.forEach((group, i) => {
                    if (group.some((w) => lower.includes(w))) v[i] = 1;
                });
                v[MEANINGS.length] = 0.1;
                const norm = Math.hypot(...v);
                return v.map((x) => x / norm);
            });
        },
    };
    return embedder;
}

function memoryCache(): VectorCache & { store: Map<string, Float32Array> } {
    const store = new Map<string, Float32Array>();
    return {
        store,
        get: async (key) => store.get(key),
        set: async (key, vector) => {
            store.set(key, vector);
        },
    };
}

const FILES = new Map([
    [
        'docs/payouts.md',
        '---\ntitle: Выплаты\n---\n# Выплаты\nКак переводим зарплата исполнителям.',
    ],
    ['docs/vacation.md', '---\ntitle: Отпуска\n---\n# Отпуска\nПравила: отдых две недели.'],
    ['docs/incidents.md', '---\ntitle: Инциденты\n---\n# Инциденты\nЧто делать при сбой сервиса.'],
    ['finance/budget.md', '# Бюджет\nДеньги на квартал.'],
    ['.aiignore', '# закрыто\nfinance/**\n\n**/*.key\n'],
]);

describe('VectorIndex', () => {
    it('находит ближайшие, учитывает фильтр путей и предел', () => {
        const index = new VectorIndex();
        index.set('a', 'a.md', Float32Array.from([1, 0]));
        index.set('b', 'b.md', Float32Array.from([0.6, 0.8]));
        index.set('c', 'c.md', Float32Array.from([0, 1]));
        expect(index.size).toBe(3);
        expect(index.has('b')).toBe(true);
        const query = Float32Array.from([1, 0]);
        expect(index.search(query, 2).map((h) => h.id)).toEqual(['a', 'b']);
        expect(index.search(query, 5, new Set(['c.md'])).map((h) => h.id)).toEqual(['c']);
        expect(index.search(Float32Array.from([0, 1]), 1).map((h) => h.id)).toEqual(['c']);
        index.delete('a');
        expect(index.has('a')).toBe(false);
        expect(index.search(query, 1).map((h) => h.id)).toEqual(['b']);
    });
});

describe('reciprocalRankFusion', () => {
    it('выше — найденное обоими списками, при равенстве — по id', () => {
        expect(
            reciprocalRankFusion([
                ['x', 'y', 'z'],
                ['y', 'w'],
            ]),
        ).toEqual(['y', 'x', 'w', 'z']);
        expect(reciprocalRankFusion([['b'], ['a']])).toEqual(['a', 'b']);
        expect(reciprocalRankFusion([])).toEqual([]);
    });
});

describe('vectorKey', () => {
    it('зависит от модели и текста', () => {
        expect(vectorKey('m', 'текст')).toBe(vectorKey('m', 'текст'));
        expect(vectorKey('m', 'текст')).not.toBe(vectorKey('n', 'текст'));
        expect(vectorKey('m', 'текст')).not.toBe(vectorKey('m', 'текст.'));
    });
});

describe('.aiignore', () => {
    it('разбирает шаблоны и сопоставляет пути', () => {
        expect(
            parseAiIgnore('# c\nfinance/**\n\n  **/secrets/**  \n/root.md\n*.key\nprivate/\n!x\n'),
        ).toEqual(['finance/**', '**/secrets/**', 'root.md', '**/*.key', 'private/**']);
        expect(matchesGlob('finance/a/b.md', 'finance/**')).toBe(true);
        expect(matchesGlob('docs/finance.md', 'finance/**')).toBe(false);
        expect(matchesGlob('a/secrets/x.md', '**/secrets/**')).toBe(true);
        expect(matchesGlob('keys/prod.key', '**/*.key')).toBe(true);
        expect(matchesGlob('prod.key', '**/*.key')).toBe(true);
        expect(matchesGlob('docs/a.md', 'docs/?.md')).toBe(true);
        expect(matchesGlob('docs/ab.md', 'docs/?.md')).toBe(false);
    });
});

describe('гибридный поиск с выдуманной моделью', () => {
    it('считает векторы пачками, берёт из кэша, пропускает .aiignore', async () => {
        const index = new SearchIndex();
        index.build(FILES);
        const embedder = fakeEmbedder();
        const cache = memoryCache();
        const progress: number[] = [];
        const status = index.vectorStatus();
        expect(status.done).toBe(0);
        const count = await index.embedPending(embedder, {
            batch: 1,
            cache,
            onProgress: (done) => progress.push(done),
        });
        expect(count).toBe(status.total);
        expect(index.vectorStatus()).toEqual({ done: status.total, total: status.total });
        expect(progress.at(-1)).toBe(status.total);
        expect(cache.store.size).toBe(status.total);

        // Второе пространство с тем же кэшем — модель не вызывается.
        const again = new SearchIndex();
        again.build(FILES);
        const second = fakeEmbedder();
        await again.embedPending(second, { cache });
        expect(second.texts).toBe(0);
        expect(again.vectorStatus().done).toBe(status.total);
    });

    it('находит по смыслу то, чего нет в словах, и не находит закрытое', async () => {
        const index = new SearchIndex();
        index.build(FILES);
        const embedder = fakeEmbedder();
        await index.embedPending(embedder);
        const plain = index.search('вознаграждение', options);
        expect(plain.mode).toBe('fulltext');
        expect(plain.ranked).toEqual([]);
        const hybrid = await index.searchHybrid('вознаграждение', options, embedder);
        expect(hybrid.mode).toBe('hybrid');
        expect(hybrid.ranked[0]).toBe('docs/payouts.md');
        expect(hybrid.ranked).not.toContain('finance/budget.md');
        // Полнотекстом закрытый файл находится.
        const exact = await index.searchHybrid('бюджет', options, embedder);
        expect(exact.ranked).toContain('finance/budget.md');
    });

    it('без модели, без векторов и с пустым запросом — обычный поиск', async () => {
        const index = new SearchIndex();
        index.build(FILES);
        expect((await index.searchHybrid('сбой', options, null)).mode).toBe('fulltext');
        const embedder = fakeEmbedder();
        expect((await index.searchHybrid('сбой', options, embedder)).mode).toBe('fulltext');
        await index.embedPending(embedder);
        expect((await index.searchHybrid('status:todo', options, embedder)).mode).toBe('fulltext');
    });

    it('останавливается по shouldStop и досчитывает потом', async () => {
        const index = new SearchIndex();
        index.build(FILES);
        const embedder = fakeEmbedder();
        let calls = 0;
        const first = await index.embedPending(embedder, {
            batch: 1,
            shouldStop: () => ++calls > 1,
        });
        expect(first).toBe(1);
        const rest = await index.embedPending(embedder);
        expect(first + rest).toBe(index.vectorStatus().total);
    });

    it('правка файла и .aiignore пересчитывают векторы', async () => {
        const index = new SearchIndex();
        index.build(FILES);
        const embedder = fakeEmbedder();
        await index.embedPending(embedder);
        const before = index.vectorStatus();
        index.update(
            new Map([
                ['docs/vacation.md', '---\ntitle: Отпуска\n---\n# Отпуска\nКаникулы и отдых.'],
                ['.aiignore', null],
            ]),
        );
        const after = index.vectorStatus();
        expect(after.total).toBeGreaterThan(before.total);
        expect(after.done).toBeLessThan(after.total);
        await index.embedPending(embedder);
        const hybrid = await index.searchHybrid('зарплата деньги', options, embedder);
        expect(hybrid.ranked).toContain('finance/budget.md');
        index.update(new Map([['.aiignore', 'finance/**']]));
        expect(index.vectorStatus().done).toBe(index.vectorStatus().total);
        const closed = await index.searchHybrid('вознаграждение', options, embedder);
        expect(closed.ranked).not.toContain('finance/budget.md');
    });

    it('файл, изменённый во время подсчёта, не получает старый вектор', async () => {
        const index = new SearchIndex();
        index.build(FILES);
        const inner = fakeEmbedder();
        const embedder: Embedder = {
            model: 'fake',
            async embed(texts, kind) {
                index.update(new Map([['docs/payouts.md', '# Выплаты\nНовый текст.']]));
                return inner.embed(texts, kind);
            },
        };
        await index.embedPending(embedder, { batch: 100 });
        const status = index.vectorStatus();
        expect(status.done).toBeLessThan(status.total);
    });
});

describe('зеркало модели', () => {
    const HF =
        'https://huggingface.co/Xenova/multilingual-e5-small/resolve/main/onnx/model_quantized.onnx';
    const MIRROR = 'https://gitlab.example/api/v4/projects/1/packages/generic/';

    it('строит адрес файла в generic-пакете', () => {
        expect(
            mirrorUrl(MIRROR, 'Xenova/multilingual-e5-small', 'main', 'onnx/model_quantized.onnx'),
        ).toBe(
            'https://gitlab.example/api/v4/projects/1/packages/generic/model-Xenova__multilingual-e5-small/main/onnx__model_quantized.onnx',
        );
    });

    it('берёт с зеркала, при отказе — с Hugging Face и больше зеркало не трогает', async () => {
        const calls: string[] = [];
        let mirrorOk = true;
        const base = async (input: string | URL): Promise<Response> => {
            const url = String(input);
            calls.push(url);
            if (url.startsWith('https://gitlab.example')) {
                if (!mirrorOk) return new Response('нет', { status: 404 });
                return new Response('зеркало');
            }
            return new Response('hf');
        };
        const fetcher = mirrorFetch(base, MIRROR);
        expect(await (await fetcher(HF)).text()).toBe('зеркало');
        mirrorOk = false;
        expect(await (await fetcher(HF)).text()).toBe('hf');
        calls.length = 0;
        expect(await (await fetcher(HF)).text()).toBe('hf');
        expect(calls).toEqual([HF]);
        expect(await (await fetcher('https://example.org/x')).text()).toBe('hf');
    });

    it('нет сети до зеркала — Hugging Face', async () => {
        const base = async (input: string | URL): Promise<Response> => {
            if (String(input).startsWith('https://gitlab.example')) throw new TypeError('offline');
            return new Response('hf');
        };
        expect(await (await mirrorFetch(base, MIRROR)(HF)).text()).toBe('hf');
    });
});
