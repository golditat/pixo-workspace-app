// @vitest-environment node
/* eslint-disable @typescript-eslint/require-await -- выдуманные асинхронные реализации интерфейсов */
import { mirrorUrl, MODEL_FILES } from '@pixo/search';
import { describe, expect, it } from 'vitest';

import { FILES, mirrorFileUrl, mirrorModel, MODEL } from '../release/model';
import { MODEL_MIRROR } from '../src/search/semantic';

describe('release:model', () => {
    it('адреса и файлы — те же, что читает приложение', () => {
        expect([...FILES]).toEqual([...MODEL_FILES]);
        for (const file of FILES)
            expect(
                mirrorFileUrl(
                    'https://gitlab.com',
                    'pixo_pro/workspace-releases',
                    MODEL,
                    'main',
                    file,
                ),
            ).toBe(mirrorUrl(MODEL_MIRROR, MODEL, 'main', file));
    });

    it('качает с Hugging Face и выкладывает в пакет с токеном', async () => {
        const calls: { url: string; method: string; token: string | null }[] = [];
        const fetcher = async (url: string, init?: RequestInit): Promise<Response> => {
            const headers = new Headers(init?.headers);
            calls.push({ url, method: init?.method ?? 'GET', token: headers.get('PRIVATE-TOKEN') });
            if (url.startsWith('https://huggingface.co')) return new Response(new Uint8Array(10));
            return new Response('{}', { status: 201 });
        };
        const lines: string[] = [];
        const urls = await mirrorModel({
            base: 'https://gitlab.example/',
            project: 'team/releases',
            token: 'test-token',
            fetch: fetcher,
            log: (line) => lines.push(line),
        });
        expect(urls).toHaveLength(FILES.length);
        expect(urls.at(-1)).toBe(
            'https://gitlab.example/api/v4/projects/team%2Freleases/packages/generic/model-Xenova__multilingual-e5-small/main/onnx__model_quantized.onnx',
        );
        expect(calls.filter((c) => c.method === 'PUT').every((c) => c.token === 'test-token')).toBe(
            true,
        );
        expect(calls.filter((c) => c.method === 'GET').every((c) => c.token === null)).toBe(true);
        expect(lines[0]).toContain('config.json');
    });

    it('ошибки Hugging Face и GitLab', async () => {
        const options = { base: 'https://gitlab.example', project: 'p', token: 't' };
        await expect(
            mirrorModel({ ...options, fetch: async () => new Response('', { status: 404 }) }),
        ).rejects.toThrow('Hugging Face: config.json — 404');
        await expect(
            mirrorModel({
                ...options,
                fetch: async (url) =>
                    url.startsWith('https://huggingface.co')
                        ? new Response('x')
                        : new Response('forbidden', { status: 403 }),
            }),
        ).rejects.toThrow('GitLab: config.json — 403 forbidden');
    });
});
