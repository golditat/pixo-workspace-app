/* eslint-disable @typescript-eslint/require-await -- выдуманные асинхронные реализации интерфейсов */
import Anthropic from '@anthropic-ai/sdk';
import { EditorView } from '@codemirror/view';
import { DEFAULT_STATUSES } from '@pixo/core';
import { type Answer, ASK_MODEL, type Fragment } from '@pixo/search';
import { flushPromises, mount } from '@vue/test-utils';
import { createPinia, setActivePinia } from 'pinia';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const tauri = vi.hoisted(() => ({ isTauri: vi.fn(() => false), invoke: vi.fn() }));
vi.mock('@tauri-apps/api/core', () => tauri);

import {
    type Answerer,
    askErrorText,
    ClaudeAnswerer,
    createAnswerer,
    DemoAnswerer,
} from '../src/ask/answerer';
import AskPanel from '../src/ask/AskPanel.vue';
import { createClaude, RustError, tauriFetch } from '../src/ask/claude';
import { REVEAL_MS, revealField, revealLine } from '../src/editor/reveal';
import { MemoryWorkspace } from '../src/files/workspace-port';
import SearchBox from '../src/search/SearchBox.vue';
import { useAskStore } from '../src/stores/ask';
import { useWorkspaceStore } from '../src/stores/workspace';

type Message = Anthropic.Beta.Messages.BetaMessage;

const FILES = {
    'docs/payouts.md':
        '---\ntitle: Выплаты\n---\n# Выплаты\n\nВыплата исполнителю уходит через СБП после подписания акта.\n\n## Сроки\n\nДеньги приходят за минуту.\n',
    'finance/salaries.md': '# Зарплаты\nВыплата зарплаты сотрудникам 5 числа.\n',
    '.aiignore': 'finance/**\n',
    'workspace.yml': 'ai:\n  model: claude-sonnet-5-5\n',
};

beforeEach(() => {
    setActivePinia(createPinia());
    tauri.invoke.mockReset();
    tauri.isTauri.mockReturnValue(false);
});

describe('fetch через Rust', () => {
    it('шлёт путь, заголовки и тело в ai_fetch и собирает Response', async () => {
        tauri.invoke.mockResolvedValue({
            status: 200,
            headers: [
                ['content-type', 'application/json'],
                ['request-id', 'req_1'],
            ],
            body: '{"ok":true}',
        });
        const response = await tauriFetch('https://api.anthropic.com/v1/messages?beta=true', {
            method: 'POST',
            headers: { 'anthropic-version': '2023-06-01' },
            body: '{"a":1}',
        });
        expect(tauri.invoke).toHaveBeenCalledWith('ai_fetch', {
            method: 'POST',
            path: '/v1/messages?beta=true',
            headers: [['anthropic-version', '2023-06-01']],
            body: '{"a":1}',
        });
        expect(response.status).toBe(200);
        expect(response.headers.get('request-id')).toBe('req_1');
        expect(await response.json()).toEqual({ ok: true });
    });

    it('чужой адрес — отказ; ошибка Rust — RustError с kind', async () => {
        await expect(tauriFetch('https://evil.example/v1/messages')).rejects.toThrow(
            'не к Claude API',
        );
        tauri.invoke.mockRejectedValue({
            kind: 'not-signed-in',
            message: 'Нет сохранённого входа',
        });
        const error = await tauriFetch(new Request('https://api.anthropic.com/v1/messages')).catch(
            (e: unknown) => e,
        );
        expect(error).toBeInstanceOf(RustError);
        expect((error as RustError).kind).toBe('not-signed-in');
        expect(RustError.from(new Error('x')).kind).toBe('other');
        expect(RustError.from('строка').message).toBe('строка');
    });

    it('SDK: бета-запрос с fallbacks уходит через наш fetch', async () => {
        const calls: { url: string; init?: RequestInit }[] = [];
        const client = createClaude(async (input, init) => {
            calls.push({ url: input instanceof Request ? input.url : input.toString(), init });
            return new Response(
                JSON.stringify({
                    id: 'msg_1',
                    type: 'message',
                    role: 'assistant',
                    model: ASK_MODEL,
                    content: [],
                    stop_reason: 'end_turn',
                    usage: {},
                }),
                { status: 200, headers: { 'content-type': 'application/json' } },
            );
        });
        const message = await client.beta.messages.create({
            model: ASK_MODEL,
            max_tokens: 10,
            betas: ['server-side-fallback-2026-07-01'],
            fallbacks: 'default',
            messages: [{ role: 'user', content: 'привет' }],
        });
        expect(message.id).toBe('msg_1');
        expect(new URL(calls[0]?.url ?? '').pathname).toBe('/v1/messages');
        const headers = new Headers(calls[0]?.init?.headers);
        expect(headers.get('anthropic-beta')).toContain('server-side-fallback-2026-07-01');
        expect(JSON.parse(calls[0]?.init?.body as string)).toMatchObject({ fallbacks: 'default' });
    });
});

describe('кто отвечает', () => {
    it('в Tauri — Claude: ключ через keychain-команды', async () => {
        tauri.isTauri.mockReturnValue(true);
        const answerer = createAnswerer();
        expect(answerer).toBeInstanceOf(ClaudeAnswerer);
        tauri.invoke.mockResolvedValueOnce(true);
        expect(await answerer.hasKey()).toBe(true);
        tauri.invoke.mockResolvedValueOnce(undefined);
        await answerer.setKey('  sk-ant-1  ');
        expect(tauri.invoke).toHaveBeenLastCalledWith('ai_key_set', { key: 'sk-ant-1' });
        tauri.invoke.mockRejectedValueOnce({
            kind: 'other',
            message: 'Ключ Claude API не подошёл',
        });
        await expect(answerer.setKey('плохой')).rejects.toThrow('Ключ Claude API не подошёл');
        tauri.invoke.mockRejectedValueOnce('сбой');
        await expect(answerer.setKey('x')).rejects.toThrow('сбой');
        tauri.invoke.mockResolvedValueOnce(undefined);
        await answerer.deleteKey();
        expect(tauri.invoke).toHaveBeenLastCalledWith('ai_key_delete');
    });

    it('ошибки — по-человечески', () => {
        const headers = new Headers();
        expect(
            askErrorText(new Anthropic.AuthenticationError(401, undefined, 'x', headers)),
        ).toContain('не подошёл');
        expect(
            askErrorText(new Anthropic.PermissionDeniedError(403, undefined, 'x', headers)),
        ).toContain('нет доступа');
        expect(askErrorText(new Anthropic.RateLimitError(429, undefined, 'x', headers))).toContain(
            'через минуту',
        );
        expect(askErrorText(new Anthropic.InternalServerError(500, undefined, 'x', headers))).toBe(
            'Claude API ответил ошибкой 500.',
        );
        const offline = new Anthropic.APIConnectionError({
            cause: new RustError('нет сети', 'offline'),
        });
        expect(askErrorText(offline)).toContain('проверьте сеть');
        expect(
            askErrorText(
                new Anthropic.APIConnectionError({ cause: new RustError('нет', 'not-signed-in') }),
            ),
        ).toBe('Нет ключа Claude API.');
        expect(
            askErrorText(
                new Anthropic.APIConnectionError({
                    cause: new RustError('Запрос не разрешён', 'other'),
                }),
            ),
        ).toBe('Запрос не разрешён');
        expect(askErrorText(new Error('просто'))).toBe('просто');
        expect(askErrorText('строка')).toBe('строка');
    });

    it('демо: ключ sk-ant-…, ответ — первые предложения со ссылками, без кода', async () => {
        const demo = new DemoAnswerer();
        expect(await demo.hasKey()).toBe(true);
        await demo.deleteKey();
        expect(await demo.hasKey()).toBe(false);
        await expect(demo.setKey('abc')).rejects.toThrow('не подошёл');
        await demo.setKey('sk-ant-x');
        const fragments: Fragment[] = [
            {
                id: 'a#0',
                path: 'a.md',
                kind: 'doc',
                title: 'А',
                heading: '',
                text: '```mermaid\nA-->B\n```\nПервое. Второе.',
                line: 3,
            },
            {
                id: 'b#0',
                path: 'b.md',
                kind: 'doc',
                title: 'Б',
                heading: '',
                text: 'Без точки',
                line: 1,
            },
        ];
        const message = await demo.answer('вопрос', fragments, null);
        const texts = message.content.map((b) => (b.type === 'text' ? b.text : ''));
        expect(texts).toEqual(['По базе знаний: ', 'Первое.', ' ', 'Без точки']);
        expect(demo.lastRequest?.messages[0]?.content).toHaveLength(3);
        expect(demo.lastRequest?.model).toBe(ASK_MODEL);
        await demo.answer('вопрос', fragments, 'claude-sonnet-5-5');
        expect(demo.lastRequest?.model).toBe('claude-sonnet-5-5');
        expect((globalThis as { __pixoAsk?: unknown }).__pixoAsk).toBeUndefined();
        expect(createAnswerer()).toBeInstanceOf(DemoAnswerer);
        expect((globalThis as { __pixoAsk?: unknown }).__pixoAsk).toBeInstanceOf(DemoAnswerer);
    });
});

function fakeAnswerer(
    reply: (fragments: readonly Fragment[]) => Promise<Message>,
): Answerer & { asked: Fragment[][]; models: (string | null)[] } {
    const asked: Fragment[][] = [];
    const models: (string | null)[] = [];
    return {
        asked,
        models,
        hasKey: async () => true,
        setKey: async () => undefined,
        deleteKey: async () => undefined,
        answer: async (_q, fragments, model) => {
            asked.push([...fragments]);
            models.push(model);
            return reply(fragments);
        },
    };
}

function cited(fragments: readonly Fragment[]): Message {
    return {
        id: 'm',
        type: 'message',
        role: 'assistant',
        model: ASK_MODEL,
        stop_reason: 'end_turn',
        content: [
            {
                type: 'text',
                text: 'Через СБП.',
                citations: [
                    {
                        type: 'search_result_location',
                        cited_text: fragments[0]?.text ?? '',
                        search_result_index: 0,
                        source: 'x',
                        title: null,
                        start_block_index: 0,
                        end_block_index: 1,
                    },
                ],
            },
        ],
    } as unknown as Message;
}

async function setup(answerer: Answerer) {
    const ask = useAskStore();
    ask.answerer = answerer;
    const workspace = useWorkspaceStore();
    await workspace.load(new MemoryWorkspace(FILES));
    await flushPromises();
    return ask;
}

describe('стор «Спросить»', () => {
    it('фрагменты без .aiignore → ответ со сносками', async () => {
        const answerer = fakeAnswerer(async (fragments) => cited(fragments));
        const ask = await setup(answerer);
        await ask.ask('когда выплата?');
        expect(ask.key).toBe('unknown');
        await ask.checkKey();
        await ask.ask('  когда выплата?  ');
        expect(ask.state).toBe('done');
        expect(ask.question).toBe('когда выплата?');
        const sent = answerer.asked[0] ?? [];
        expect(sent.length).toBeGreaterThan(0);
        expect(sent.map((f) => f.path)).not.toContain('finance/salaries.md');
        // Модель — из `ai.model` workspace.yml.
        expect(answerer.models[0]).toBe('claude-sonnet-5-5');
        expect(ask.answer?.sources[0]?.path).toBe('docs/payouts.md');
        ask.reset();
        expect(ask.state).toBe('idle');
        expect(ask.answer).toBeNull();
    });

    it('ничего не нашлось — без запроса; ошибка ключа — снова форма', async () => {
        let fail: Error | null = null;
        const answerer = fakeAnswerer(async (fragments) => {
            if (fail) throw fail;
            return cited(fragments);
        });
        const ask = await setup(answerer);
        await ask.checkKey();
        await ask.ask('зыхщъ');
        expect(answerer.asked).toHaveLength(0);
        expect((ask.answer as Answer).insufficient).toBe(true);
        fail = new Anthropic.RateLimitError(429, undefined, 'x', new Headers());
        await ask.ask('выплата');
        expect(ask.state).toBe('error');
        expect(ask.error).toContain('через минуту');
        expect(ask.key).toBe('ready');
        fail = new Anthropic.AuthenticationError(401, undefined, 'x', new Headers());
        await ask.ask('выплата');
        expect(ask.key).toBe('missing');
        await ask.saveKey('sk-ant-новый');
        expect(ask.key).toBe('ready');
        await ask.deleteKey();
        expect(ask.key).toBe('missing');
        await ask.ask('выплата');
        expect(answerer.asked).toHaveLength(2);
    });

    it('устаревший ответ не перекрывает новый вопрос', async () => {
        let release: () => void = () => undefined;
        const slow = new Promise<void>((r) => (release = r));
        let calls = 0;
        const answerer = fakeAnswerer(async (fragments) => {
            calls += 1;
            if (calls === 1) await slow;
            return cited(fragments);
        });
        const ask = await setup(answerer);
        await ask.checkKey();
        const first = ask.ask('выплата');
        await flushPromises();
        ask.reset();
        release();
        await first;
        expect(ask.state).toBe('idle');
    });
});

describe('переход к строке', () => {
    it('пропускает пустые строки, подсвечивает и снимает подсветку', () => {
        vi.useFakeTimers();
        const view = new EditorView({
            doc: '# Заголовок\n\nТекст абзаца\nещё',
            extensions: [revealField],
            parent: document.body,
        });
        expect(revealLine(view, 9)).toBe(false);
        expect(revealLine(view, 2)).toBe(true);
        expect(view.state.selection.main.head).toBe(view.state.doc.line(3).from);
        expect(view.dom.querySelectorAll('.cm-reveal')).toHaveLength(1);
        vi.advanceTimersByTime(REVEAL_MS);
        expect(view.dom.querySelectorAll('.cm-reveal')).toHaveLength(0);
        revealLine(view, 4);
        view.destroy();
        vi.advanceTimersByTime(REVEAL_MS);
        vi.useRealTimers();
    });
});

const ANSWER: Answer = {
    parts: [
        { text: 'Выплата через СБП', notes: [1] },
        { text: ' за минуту.', notes: [] },
    ],
    sources: [
        {
            note: 1,
            path: 'docs/payouts.md',
            kind: 'doc',
            title: 'Выплаты',
            heading: 'Сроки',
            line: 9,
            quote: 'Деньги приходят за минуту.',
        },
        {
            note: 2,
            path: 'tasks/TASK-0001.md',
            kind: 'task',
            title: 'TASK-0001 · Выплаты',
            heading: '',
            line: 1,
            quote: 'q',
        },
    ],
    refused: false,
    truncated: true,
    insufficient: false,
    used: 8,
};

describe('панель «Спросить»', () => {
    it('ключ: ошибка под полем, успех очищает поле', async () => {
        const saveKey = vi.fn(async (key: string) => {
            if (key === 'плохой') throw new Error('Ключ Claude API не подошёл');
        });
        const wrapper = mount(AskPanel, {
            props: { keyState: 'missing', state: 'idle', answer: null, saveKey },
        });
        await wrapper.find('input').setValue('плохой');
        await wrapper.find('form').trigger('submit');
        await flushPromises();
        expect(wrapper.text()).toContain('не подошёл');
        await wrapper.find('input').setValue('sk-ant-1');
        await wrapper.find('form').trigger('submit');
        await flushPromises();
        expect(saveKey).toHaveBeenLastCalledWith('sk-ant-1');
        expect((wrapper.find('input').element as HTMLInputElement).value).toBe('');
        saveKey.mockRejectedValueOnce('строка');
        await wrapper.find('input').setValue('x');
        await wrapper.find('form').trigger('submit');
        await flushPromises();
        expect(wrapper.text()).toContain('строка');
    });

    it('состояния и сноски', async () => {
        const wrapper = mount(AskPanel, {
            props: { keyState: 'ready', state: 'idle', answer: null, saveKey: vi.fn() },
        });
        await wrapper.find('button').trigger('click');
        expect(wrapper.emitted('ask')).toHaveLength(1);
        await wrapper.setProps({ state: 'loading' });
        expect(wrapper.text()).toContain('спрашиваем Claude');
        await wrapper.setProps({ state: 'error', error: 'Нет связи' });
        expect(wrapper.text()).toContain('Нет связи');
        await wrapper.find('.ask__error button').trigger('click');
        expect(wrapper.emitted('ask')).toHaveLength(2);
        await wrapper.setProps({ state: 'done', answer: ANSWER });
        expect(wrapper.find('.ask__text').text()).toContain('Выплата через СБП');
        expect(wrapper.text()).toContain('Ответ оборвался');
        expect(wrapper.text()).toContain('Ответ по 8 фрагментам');
        await wrapper.find('.ask__note').trigger('click');
        expect(wrapper.emitted('open')?.[0]).toEqual(['docs/payouts.md', 9]);
        const sources = wrapper.findAll('.ask__source');
        expect(sources).toHaveLength(2);
        await sources[1]?.trigger('click');
        expect(wrapper.emitted('open')?.[1]).toEqual(['tasks/TASK-0001.md', 1]);
        await wrapper.find('.ask__link--button').trigger('click');
        expect(wrapper.emitted('deleteKey')).toHaveLength(1);
        await wrapper.setProps({
            answer: {
                ...ANSWER,
                refused: true,
                insufficient: true,
                sources: [],
                parts: [{ text: 'Нет', notes: [3] }],
            },
        });
        expect(wrapper.text()).toContain('не стал отвечать');
        expect(wrapper.find('.ask__text--muted').exists()).toBe(true);
        await wrapper.find('.ask__note').trigger('click');
        expect(wrapper.emitted('open')).toHaveLength(2);
    });
});

describe('вкладки поиска', () => {
    it('«Спросить»: Enter и Ctrl Enter спрашивают, стрелки не двигают результаты', async () => {
        const wrapper = mount(SearchBox, {
            props: {
                modelValue: 'выплата',
                result: null,
                tab: 'find' as 'find' | 'ask',
                'onUpdate:tab': (tab: 'find' | 'ask') => wrapper.setProps({ tab }),
            },
            slots: { ask: '<div class="ask-slot">ответ</div>' },
        });
        const input = wrapper.find('input');
        await input.trigger('focusin');
        expect(wrapper.find('.ask-slot').exists()).toBe(false);
        await input.trigger('keydown', { key: 'Enter', ctrlKey: true });
        expect(wrapper.emitted('ask')?.[0]).toEqual(['выплата']);
        expect(wrapper.props('tab')).toBe('ask');
        expect(wrapper.find('.ask-slot').exists()).toBe(true);
        await input.trigger('keydown', { key: 'Enter' });
        expect(wrapper.emitted('ask')).toHaveLength(2);
        await input.trigger('keydown', { key: 'ArrowDown' });
        // Enter на кнопке внутри панели — не вопрос.
        await wrapper.find('.ask-slot').trigger('keydown', { key: 'Enter' });
        expect(wrapper.emitted('ask')).toHaveLength(2);
        await wrapper.findAll('[role=radio]')[0]?.trigger('click');
        expect(wrapper.props('tab')).toBe('find');
    });

    it('без слота — как раньше, вкладок нет', () => {
        const wrapper = mount(SearchBox, {
            props: { modelValue: 'x', result: null, semantic: { state: 'off' } },
        });
        expect(wrapper.find('[role=radiogroup]').exists()).toBe(false);
        expect(DEFAULT_STATUSES.length).toBeGreaterThan(0);
    });
});
