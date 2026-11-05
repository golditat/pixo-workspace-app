import {
    createTransformersEmbedder,
    type Embedder,
    mirrorFetch,
    type ModelProgress,
} from '@pixo/search';
import ortMjs from 'onnxruntime-web/ort-wasm-simd-threaded.mjs?url';
import ortWasm from 'onnxruntime-web/ort-wasm-simd-threaded.wasm?url';

import type { ModelCache } from './model-store';

/** Зеркало модели — generic-пакеты публичного проекта релизов (туда же, где обновления). */
export const MODEL_MIRROR =
    'https://gitlab.com/api/v4/projects/pixo_pro%2Fworkspace-releases/packages/generic';

/** Доля скачанного по всем файлам модели, 0…100. */
export function downloadPercent(files: ReadonlyMap<string, ModelProgress>): number {
    let loaded = 0;
    let total = 0;
    for (const file of files.values()) {
        loaded += file.loaded;
        total += file.total;
    }
    return total > 0 ? Math.min(100, Math.round((loaded / total) * 100)) : 0;
}

/**
 * Модель в воркере поиска: файлы — с зеркала GitLab или Hugging Face, хранятся в IndexedDB;
 * WASM onnxruntime — из сборки приложения (без CDN). Вызовы модели идут по одному: сессия ONNX
 * не любит параллельных запусков, а запрос человека ждёт не дольше одной пачки фрагментов.
 */
export async function loadEmbedder(
    cache: ModelCache,
    onPercent: (percent: number) => void,
): Promise<Embedder> {
    const files = new Map<string, ModelProgress>();
    const embedder = await createTransformersEmbedder({
        onProgress: (progress) => {
            files.set(progress.file, progress);
            onPercent(downloadPercent(files));
        },
        configure: (env) => {
            env.allowLocalModels = false;
            env.useBrowserCache = false;
            env.useCustomCache = true;
            env.customCache = cache;
            env.useWasmCache = false;
            env.fetch = mirrorFetch(fetch.bind(globalThis), MODEL_MIRROR);
            const onnx = (env.backends as { onnx: { wasm?: Record<string, unknown> } }).onnx;
            if (onnx.wasm) onnx.wasm.wasmPaths = { mjs: ortMjs, wasm: ortWasm };
        },
    });
    return serialEmbedder(embedder);
}

export function serialEmbedder(embedder: Embedder): Embedder {
    let chain: Promise<unknown> = Promise.resolve();
    return {
        model: embedder.model,
        embed(texts, kind) {
            const next = chain.then(() => embedder.embed(texts, kind));
            chain = next.catch(() => undefined);
            return next;
        },
    };
}
