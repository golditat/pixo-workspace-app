import Anthropic from '@anthropic-ai/sdk';
import { buildAskRequest, type Fragment } from '@pixo/search';
import { invoke, isTauri } from '@tauri-apps/api/core';

import { createClaude, RustError } from './claude';

type Message = Anthropic.Beta.Messages.BetaMessage;

/** Кто отвечает на вопросы: Claude API (приложение) или демо (веб-сборка, e2e). */
export interface Answerer {
    hasKey(): Promise<boolean>;
    /** Сохранить ключ (проверяется запросом к API). */
    setKey(key: string): Promise<void>;
    deleteKey(): Promise<void>;
    /** `model` — `ai.model` из workspace.yml; нет — модель по умолчанию. */
    answer(
        question: string,
        fragments: readonly Fragment[],
        model: string | null,
    ): Promise<Message>;
}

/** Ошибка вызова Rust: `{ kind, message }`. */
function rustMessage(error: unknown): string {
    if (error && typeof error === 'object' && 'message' in error) return String(error.message);
    return String(error);
}

export class ClaudeAnswerer implements Answerer {
    private client = createClaude();

    async hasKey(): Promise<boolean> {
        return invoke<boolean>('ai_key_status');
    }

    async setKey(key: string): Promise<void> {
        try {
            await invoke('ai_key_set', { key: key.trim() });
        } catch (error) {
            throw new Error(rustMessage(error));
        }
    }

    async deleteKey(): Promise<void> {
        await invoke('ai_key_delete');
    }

    answer(
        question: string,
        fragments: readonly Fragment[],
        model: string | null,
    ): Promise<Message> {
        return this.client.beta.messages.create(buildAskRequest(question, fragments, model));
    }
}

/** Понятный текст ошибки Claude API для человека. */
export function askErrorText(error: unknown): string {
    if (error instanceof Anthropic.AuthenticationError)
        return 'Ключ Claude API не подошёл — введите новый.';
    if (error instanceof Anthropic.PermissionDeniedError)
        return 'У ключа нет доступа к модели ответов.';
    if (error instanceof Anthropic.RateLimitError)
        return 'Слишком много вопросов подряд — попробуйте через минуту.';
    if (error instanceof Anthropic.APIConnectionError) {
        const cause = (error as { cause?: unknown }).cause;
        if (cause instanceof RustError && cause.kind === 'not-signed-in')
            return 'Нет ключа Claude API.';
        if (cause instanceof RustError && cause.kind !== 'offline') return cause.message;
        return 'Нет связи с Claude API — проверьте сеть.';
    }
    if (error instanceof Anthropic.APIError)
        return `Claude API ответил ошибкой ${error.status ?? ''}.`.trim();
    return error instanceof Error ? error.message : String(error);
}

/** Первое предложение фрагмента — «ответ» демо-модели. */
function firstSentence(text: string): string {
    const line = text
        .replace(/```[\s\S]*?(```|$)/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();
    const end = line.search(/[.!?](\s|$)/);
    return end >= 0 ? line.slice(0, end + 1) : line;
}

/**
 * Демо без сети: «отвечает» первыми предложениями двух лучших фрагментов со ссылками на них —
 * так в веб-сборке и e2e видны сноски. `?ask=nokey` — начать без ключа.
 */
export class DemoAnswerer implements Answerer {
    private key = !new URLSearchParams(globalThis.location?.search ?? '').has('ask');
    /** Последний запрос — для проверок в e2e. */
    lastRequest: ReturnType<typeof buildAskRequest> | null = null;

    hasKey(): Promise<boolean> {
        return Promise.resolve(this.key);
    }

    setKey(key: string): Promise<void> {
        if (!key.trim().startsWith('sk-ant-'))
            return Promise.reject(new Error('Ключ Claude API не подошёл'));
        this.key = true;
        return Promise.resolve();
    }

    deleteKey(): Promise<void> {
        this.key = false;
        return Promise.resolve();
    }

    answer(
        question: string,
        fragments: readonly Fragment[],
        model: string | null,
    ): Promise<Message> {
        this.lastRequest = buildAskRequest(question, fragments, model);
        const content = fragments.slice(0, 2).flatMap((fragment, index) => [
            { type: 'text', text: index === 0 ? 'По базе знаний: ' : ' ', citations: null },
            {
                type: 'text',
                text: firstSentence(fragment.text),
                citations: [
                    {
                        type: 'search_result_location',
                        cited_text: fragment.text,
                        search_result_index: index,
                        source: `${fragment.path}#L${fragment.line}`,
                        title: fragment.title,
                        start_block_index: 0,
                        end_block_index: 1,
                    },
                ],
            },
        ]);
        return Promise.resolve({
            id: 'msg_demo',
            type: 'message',
            role: 'assistant',
            model: 'demo',
            content,
            stop_reason: 'end_turn',
        } as unknown as Message);
    }
}

export function createAnswerer(): Answerer {
    if (isTauri()) return new ClaudeAnswerer();
    const demo = new DemoAnswerer();
    // e2e проверяет, что ушло в «модель» (как `__pixoWorkspace` у файлов).
    (globalThis as { __pixoAsk?: DemoAnswerer }).__pixoAsk = demo;
    return demo;
}
