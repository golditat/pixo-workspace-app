import type { VectorCache } from '@pixo/search';

// Хранилище смыслового поиска в IndexedDB: файлы модели (~140 МБ, скачиваются один раз) и векторы
// фрагментов по ключу «модель + текст» — после перезапуска считать заново не нужно. Cache API в
// окне Tauri есть не везде, IndexedDB — везде.

const DB_NAME = 'pixo-semantic';
const DB_VERSION = 1;
const MODELS = 'models';
const VECTORS = 'vectors';

function request<T>(req: IDBRequest<T>): Promise<T> {
    return new Promise((resolve, reject) => {
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error ?? new Error('IndexedDB'));
    });
}

export function openSemanticDb(factory: IDBFactory = indexedDB): Promise<IDBDatabase> {
    const open = factory.open(DB_NAME, DB_VERSION);
    open.onupgradeneeded = () => {
        const db = open.result;
        if (!db.objectStoreNames.contains(MODELS)) db.createObjectStore(MODELS);
        if (!db.objectStoreNames.contains(VECTORS)) db.createObjectStore(VECTORS);
    };
    return request(open);
}

function get<T>(db: IDBDatabase, store: string, key: string): Promise<T | undefined> {
    return request(db.transaction(store).objectStore(store).get(key) as IDBRequest<T | undefined>);
}

async function put(db: IDBDatabase, store: string, key: string, value: unknown): Promise<void> {
    await request(db.transaction(store, 'readwrite').objectStore(store).put(value, key));
}

interface StoredFile {
    body: ArrayBuffer;
    type: string;
}

/** Кэш файлов модели для transformers.js (`env.customCache`): match / put как у Cache API. */
export interface ModelCache {
    match(url: string): Promise<Response | undefined>;
    put(url: string, response: Response): Promise<void>;
}

export function modelCache(db: IDBDatabase): ModelCache {
    return {
        async match(url) {
            const file = await get<StoredFile>(db, MODELS, url);
            if (!file) return undefined;
            return new Response(file.body, {
                headers: {
                    'content-type': file.type,
                    'content-length': String(file.body.byteLength),
                },
            });
        },
        async put(url, response) {
            const body = await response.arrayBuffer();
            const type = response.headers.get('content-type') ?? 'application/octet-stream';
            await put(db, MODELS, url, { body, type } satisfies StoredFile);
        },
    };
}

export function vectorCache(db: IDBDatabase): VectorCache {
    return {
        async get(key) {
            const buffer = await get<ArrayBuffer>(db, VECTORS, key);
            return buffer ? new Float32Array(buffer) : undefined;
        },
        async set(key, vector) {
            await put(db, VECTORS, key, vector.slice().buffer);
        },
    };
}
