/* eslint-disable @typescript-eslint/require-await -- выдуманные асинхронные реализации интерфейсов */
import 'fake-indexeddb/auto';

import { DEFAULT_STATUSES } from '@pixo/core';
import type { Embedder, VectorCache } from '@pixo/search';
import { mount } from '@vue/test-utils';
import { describe, expect, it } from 'vitest';

import { InlineSearch } from '../src/search/client';
import { modelCache, openSemanticDb, vectorCache } from '../src/search/model-store';
import type { SemanticStatus } from '../src/search/protocol';
import SearchBox from '../src/search/SearchBox.vue';
import { downloadPercent, serialEmbedder } from '../src/search/semantic';
import { semanticLabel } from '../src/search/semantic-label';
import { semanticWanted } from '../src/stores/search';

const options = { me: 'margarita-p', statuses: DEFAULT_STATUSES };

/** Выдуманная модель: «смысл» — есть ли слово из группы синонимов. */
const MEANINGS = [
    ['выплат', 'вознагражден', 'деньг'],
    ['отпуск', 'отдых'],
];

function fakeEmbedder(): Embedder {
    return {
        model: 'fake',
        embed: async (texts) =>
            texts.map((text) => {
                const lower = text.toLowerCase();
                const v: number[] = MEANINGS.map((group) =>
                    group.some((w) => lower.includes(w)) ? 1 : 0,
                );
                v.push(0.1);
                const norm = Math.hypot(...v);
                return Float32Array.from(v.map((x) => x / norm));
            }),
    };
}

const FILES = new Map([
    ['docs/payouts.md', '# Выплаты\nКак переводим исполнителям.'],
    ['docs/vacation.md', '# Отпуска\nДве недели отдыха.'],
    ['finance/budget.md', '# Бюджет\nДеньги на квартал.'],
]);

function memoryVectors(): VectorCache {
    const store = new Map<string, Float32Array>();
    return { get: async (k) => store.get(k), set: async (k, v) => void store.set(k, v) };
}

async function until(check: () => boolean): Promise<void> {
    for (let i = 0; i < 200 && !check(); i += 1) await new Promise((r) => setTimeout(r, 5));
    expect(check()).toBe(true);
}

describe('смысловой поиск в приложении', () => {
    it('модель грузится в фоне, до неё — полнотекст, потом — гибрид; .aiignore соблюдается', async () => {
        const statuses: SemanticStatus[] = [];
        let release: () => void = () => undefined;
        const gate = new Promise<void>((resolve) => (release = resolve));
        const client = new InlineSearch({
            open: async () => ({
                modelCache: modelCache(await openSemanticDb()),
                vectorCache: memoryVectors(),
            }),
            loadEmbedder: async (_cache, onPercent) => {
                onPercent(40);
                await gate;
                onPercent(100);
                return fakeEmbedder();
            },
        });
        client.onStatus((status) => statuses.push(status));
        client.setAiIgnore('finance/**\n');
        client.build(FILES);
        client.setSemantic(true);
        client.setSemantic(true);

        const early = await client.search('вознаграждение', options);
        expect(early.mode).toBe('fulltext');
        await until(() => statuses.some((s) => s.state === 'loading' && s.percent === 40));
        expect((await client.search('вознаграждение', options)).mode).toBe('fulltext');

        release();
        await until(() => statuses.at(-1)?.state === 'ready');
        expect(statuses.some((s) => s.state === 'indexing')).toBe(true);
        const hybrid = await client.search('вознаграждение', options);
        expect(hybrid.mode).toBe('hybrid');
        expect(hybrid.ranked[0]).toBe('docs/payouts.md');
        expect(hybrid.ranked).not.toContain('finance/budget.md');

        // Правка файла — векторы пересчитываются, статус снова «готов».
        statuses.length = 0;
        client.update(new Map([['docs/vacation.md', '# Отпуска\nВыплаты отпускных.']]));
        await until(() => statuses.at(-1)?.state === 'ready');
        client.setAiIgnore(null);
        await until(() => statuses.at(-1)?.state === 'ready');
        const open = await client.search('вознаграждение', options);
        expect(open.ranked).toContain('finance/budget.md');
    });

    it('embeddings: off — модель не грузится, только полнотекст; включили — догружается', async () => {
        const statuses: SemanticStatus[] = [];
        let loads = 0;
        const client = new InlineSearch({
            open: async () => ({
                modelCache: modelCache(await openSemanticDb()),
                vectorCache: memoryVectors(),
            }),
            loadEmbedder: async () => {
                loads += 1;
                return fakeEmbedder();
            },
        });
        client.onStatus((status) => statuses.push(status));
        client.build(FILES);
        client.setSemantic(false);
        await until(() => statuses.at(-1)?.state === 'off');
        expect(loads).toBe(0);
        expect((await client.search('вознаграждение', options)).mode).toBe('fulltext');

        client.setSemantic(true);
        await until(() => statuses.at(-1)?.state === 'ready');
        expect((await client.search('вознаграждение', options)).mode).toBe('hybrid');

        // Выключили — сразу полнотекст; снова включили — модель уже в памяти.
        client.setSemantic(false);
        await until(() => statuses.at(-1)?.state === 'off');
        expect((await client.search('вознаграждение', options)).mode).toBe('fulltext');
        client.setSemantic(true);
        await until(() => statuses.at(-1)?.state === 'ready');
        expect((await client.search('вознаграждение', options)).mode).toBe('hybrid');
        expect(loads).toBe(1);
    });

    it('выключили, пока модель качалась, — грузится, но не включается', async () => {
        const statuses: SemanticStatus[] = [];
        let release: () => void = () => undefined;
        const gate = new Promise<void>((resolve) => (release = resolve));
        let loaded = false;
        const client = new InlineSearch({
            open: async () => ({
                modelCache: modelCache(await openSemanticDb()),
                vectorCache: memoryVectors(),
            }),
            loadEmbedder: async (_cache, onPercent) => {
                await gate;
                onPercent(100);
                loaded = true;
                return fakeEmbedder();
            },
        });
        client.onStatus((status) => statuses.push(status));
        client.build(FILES);
        client.setSemantic(true);
        await until(() => statuses.at(-1)?.state === 'loading');
        client.setSemantic(false);
        await until(() => statuses.at(-1)?.state === 'off');
        release();
        await until(() => loaded);
        await new Promise((r) => setTimeout(r, 20));
        expect(statuses.at(-1)?.state).toBe('off');
        expect((await client.search('вознаграждение', options)).mode).toBe('fulltext');
    });

    it('модель не загрузилась — ошибка в статусе, поиск по словам работает', async () => {
        const statuses: SemanticStatus[] = [];
        const client = new InlineSearch();
        client.onStatus((status) => statuses.push(status));
        client.build(FILES);
        client.setSemantic(true);
        await until(() => statuses.at(-1)?.state === 'error');
        const found = await client.search('бюджет', options);
        expect(found.mode).toBe('fulltext');
        expect(found.ranked).toContain('finance/budget.md');
    });

    it('модель упала на запросе — полнотекст', async () => {
        const statuses: SemanticStatus[] = [];
        let broken = false;
        const embedder = fakeEmbedder();
        const client = new InlineSearch({
            open: async () => ({
                modelCache: modelCache(await openSemanticDb()),
                vectorCache: memoryVectors(),
            }),
            loadEmbedder: async () => ({
                model: 'fake',
                embed: (texts, kind) =>
                    broken ? Promise.reject(new Error('сбой')) : embedder.embed(texts, kind),
            }),
        });
        client.onStatus((status) => statuses.push(status));
        client.build(FILES);
        client.setSemantic(true);
        await until(() => statuses.at(-1)?.state === 'ready');
        broken = true;
        expect((await client.search('бюджет', options)).mode).toBe('fulltext');
        client.update(new Map([['docs/new.md', '# Новое\nТекст.']]));
        await until(() => statuses.at(-1)?.state === 'error');
    });
});

describe('включение смыслового поиска', () => {
    it('off в workspace.yml выключает и в приложении, и с ?semantic=1', () => {
        expect(semanticWanted()).toBe(false);
        window.history.replaceState(null, '', '/?semantic=1');
        expect(semanticWanted()).toBe(true);
        expect(semanticWanted('local')).toBe(true);
        expect(semanticWanted('off')).toBe(false);
        window.history.replaceState(null, '', '/');
    });
});

describe('хранилище модели и векторов', () => {
    it('файлы модели и векторы переживают переоткрытие базы', async () => {
        const db = await openSemanticDb();
        const models = modelCache(db);
        expect(await models.match('https://example.org/config.json')).toBeUndefined();
        await models.put(
            'https://example.org/config.json',
            new Response('{"a":1}', { headers: { 'content-type': 'application/json' } }),
        );
        await models.put('https://example.org/model.onnx', new Response(new Uint8Array([1, 2, 3])));
        const vectors = vectorCache(db);
        await vectors.set('k', Float32Array.from([0.5, 0.25]));
        db.close();

        const again = await openSemanticDb();
        const config = await modelCache(again).match('https://example.org/config.json');
        expect(await config?.json()).toEqual({ a: 1 });
        expect(config?.headers.get('content-type')).toBe('application/json');
        const onnx = await modelCache(again).match('https://example.org/model.onnx');
        expect(onnx?.headers.get('content-length')).toBe('3');
        expect(onnx?.headers.get('content-type')).toBe('application/octet-stream');
        expect([...((await vectorCache(again).get('k')) ?? [])]).toEqual([0.5, 0.25]);
        expect(await vectorCache(again).get('нет')).toBeUndefined();
        again.close();
    });
});

describe('загрузка модели', () => {
    it('процент — по всем файлам', () => {
        expect(downloadPercent(new Map())).toBe(0);
        expect(
            downloadPercent(
                new Map([
                    ['a', { file: 'a', loaded: 10, total: 10 }],
                    ['b', { file: 'b', loaded: 20, total: 90 }],
                ]),
            ),
        ).toBe(30);
    });

    it('вызовы модели идут по одному', async () => {
        let active = 0;
        let most = 0;
        const slow: Embedder = {
            model: 'slow',
            async embed(texts) {
                active += 1;
                most = Math.max(most, active);
                await new Promise((r) => setTimeout(r, 5));
                active -= 1;
                if (texts[0] === 'сбой') throw new Error('сбой');
                return texts.map(() => new Float32Array(1));
            },
        };
        const serial = serialEmbedder(slow);
        expect(serial.model).toBe('slow');
        const results = await Promise.allSettled([
            serial.embed(['a'], 'passage'),
            serial.embed(['сбой'], 'passage'),
            serial.embed(['b', 'c'], 'query'),
        ]);
        expect(results.map((r) => r.status)).toEqual(['fulfilled', 'rejected', 'fulfilled']);
        expect(most).toBe(1);
    });
});

describe('строка состояния', () => {
    it('подписи по состояниям', () => {
        expect(semanticLabel({ state: 'off' })).toBeNull();
        expect(semanticLabel({ state: 'loading', percent: 34 })).toContain('34 %');
        expect(semanticLabel({ state: 'indexing', done: 5, total: 9 })).toContain('5 из 9');
        expect(semanticLabel({ state: 'ready' })).toContain('по смыслу');
        expect(semanticLabel({ state: 'error', message: 'нет сети' })).toContain('нет сети');
    });

    it('SearchBox показывает состояние под результатами', async () => {
        const client = new InlineSearch();
        client.build(FILES);
        const result = await client.search('выплаты', options);
        const wrapper = mount(SearchBox, {
            props: {
                modelValue: 'выплаты',
                result,
                semantic: { state: 'loading', percent: 12 },
            },
        });
        await wrapper.find('input').trigger('focusin');
        expect(wrapper.find('.search-box__status').text()).toContain('12 %');
        await wrapper.setProps({ semantic: { state: 'off' } });
        expect(wrapper.find('.search-box__status').exists()).toBe(false);
    });
});
