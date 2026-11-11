import Anthropic from '@anthropic-ai/sdk';
import { invoke } from '@tauri-apps/api/core';

/** Ответ Rust-команды `ai_fetch`: как пришёл от API. */
interface Reply {
    status: number;
    headers: [string, string][];
    body: string;
}

/** Ошибка Rust-команды (`{ kind, message }`) как `Error`: SDK кладёт её в `cause`. */
export class RustError extends Error {
    constructor(
        message: string,
        readonly kind: string,
    ) {
        super(message);
    }

    static from(error: unknown): RustError {
        if (error && typeof error === 'object' && 'kind' in error && 'message' in error)
            return new RustError(String(error.message), String(error.kind));
        return new RustError(error instanceof Error ? error.message : String(error), 'other');
    }
}

const API_ORIGIN = 'https://api.anthropic.com';

/**
 * `fetch` для SDK: запрос уходит в Rust, там подставляется ключ из keychain. Сам ключ в окно
 * приложения не попадает — поэтому `apiKey` у клиента пустышка, а `dangerouslyAllowBrowser`
 * ничего не открывает.
 */
export async function tauriFetch(
    input: string | URL | Request,
    init?: RequestInit,
): Promise<Response> {
    const url = new URL(input instanceof Request ? input.url : String(input));
    if (url.origin !== API_ORIGIN) throw new Error(`Запрос не к Claude API: ${url.origin}`);
    const headers = [...new Headers(init?.headers).entries()];
    const body = typeof init?.body === 'string' ? init.body : '';
    let reply: Reply;
    try {
        reply = await invoke<Reply>('ai_fetch', {
            method: init?.method ?? 'GET',
            path: url.pathname + url.search,
            headers,
            body,
        });
    } catch (error) {
        throw RustError.from(error);
    }
    return new Response(reply.body, { status: reply.status, headers: reply.headers });
}

export function createClaude(fetch: typeof tauriFetch = tauriFetch): Anthropic {
    return new Anthropic({
        apiKey: 'keychain',
        baseURL: API_ORIGIN,
        dangerouslyAllowBrowser: true,
        fetch,
        maxRetries: 2,
    });
}
