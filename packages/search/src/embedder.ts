/** Локальная модель эмбеддингов (M5): текст → нормированный вектор. */
export interface Embedder {
    /** Имя модели — часть ключа кэша векторов. */
    readonly model: string;
    embed(texts: readonly string[], kind: 'query' | 'passage'): Promise<Float32Array[]>;
}

/** Модель по умолчанию: многоязычная, ~120 МБ, 384 измерения, хорошо понимает русский. */
export const DEFAULT_MODEL = 'Xenova/multilingual-e5-small';

/** Файлы модели, которые читает transformers.js (q8): их же выкладывает `pnpm release:model`. */
export const MODEL_FILES = [
    'config.json',
    'tokenizer.json',
    'tokenizer_config.json',
    'onnx/model_quantized.onnx',
] as const;

/**
 * Зеркало модели в generic-пакетах GitLab: пакет `model-<владелец>__<имя>`, версия — ревизия,
 * файл — путь с `/` → `__` (в имени файла пакета косая черта запрещена).
 */
export function mirrorUrl(mirror: string, model: string, revision: string, file: string): string {
    const name = `model-${model.replace('/', '__')}`;
    return `${mirror.replace(/\/+$/, '')}/${name}/${revision}/${file.replaceAll('/', '__')}`;
}

type Fetch = (input: string | URL, init?: RequestInit) => Promise<Response>;

const HF_FILE = /^https:\/\/huggingface\.co\/([^/]+\/[^/]+)\/resolve\/([^/]+)\/(.+)$/;

/**
 * Скачивание модели: сначала зеркало (GitLab команды), не вышло — Hugging Face. После первого
 * отказа зеркала остальные файлы идут сразу с Hugging Face.
 */
export function mirrorFetch(base: Fetch, mirror: string): Fetch {
    let mirrorDown = false;
    return async (input, init) => {
        const url = String(input);
        const match = HF_FILE.exec(url);
        if (!match || mirrorDown) return base(input, init);
        const [, model = '', revision = '', file = ''] = match;
        try {
            const response = await base(mirrorUrl(mirror, model, revision, file), init);
            if (response.ok) return response;
        } catch {
            // Нет сети до зеркала — пробуем Hugging Face.
        }
        mirrorDown = true;
        return base(input, init);
    };
}

/** Ход загрузки модели: файл, сколько скачано из скольких байт. */
export interface ModelProgress {
    file: string;
    loaded: number;
    total: number;
}

export interface TransformersOptions {
    model?: string;
    /** Папка кэша модели в Node (тесты, CLI); в браузере — Cache API. */
    cacheDir?: string;
    onProgress?: (progress: ModelProgress) => void;
    /** Настройка библиотеки до загрузки (пути к wasm, зеркало и т. п.). */
    configure?: (env: Record<string, unknown>) => void;
}

/**
 * Эмбеддинги через transformers.js (ONNX): в Node — onnxruntime-node, в приложении — WASM в воркере
 * поиска. Модель e5 ждёт префиксы «query:» и «passage:».
 */
export async function createTransformersEmbedder(
    options: TransformersOptions = {},
): Promise<Embedder> {
    const model = options.model ?? DEFAULT_MODEL;
    const transformers = await import('@huggingface/transformers');
    const env = transformers.env as unknown as Record<string, unknown>;
    if (options.cacheDir) env.cacheDir = options.cacheDir;
    options.configure?.(env);
    const extract = await transformers.pipeline('feature-extraction', model, {
        dtype: 'q8',
        progress_callback: (event: unknown) => {
            const e = event as { status?: string; file?: string; loaded?: number; total?: number };
            if (e.status === 'progress' && options.onProgress)
                options.onProgress({
                    file: e.file ?? '',
                    loaded: e.loaded ?? 0,
                    total: e.total ?? 0,
                });
        },
    });
    return {
        model,
        async embed(texts, kind) {
            if (texts.length === 0) return [];
            const output = await extract(
                texts.map((t) => `${kind}: ${t}`),
                { pooling: 'mean', normalize: true },
            );
            const [count, dims] = output.dims as [number, number];
            const data = output.data as Float32Array;
            return Array.from({ length: count }, (_, i) => data.slice(i * dims, (i + 1) * dims));
        },
    };
}
