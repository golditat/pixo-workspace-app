/* eslint-disable @typescript-eslint/require-await -- выдуманные асинхронные реализации интерфейсов */
import { EditorView } from '@codemirror/view';
import { type AgentKind, DEFAULT_STATUSES } from '@pixo/core';
import type { Answer } from '@pixo/search';
import { flushPromises, mount } from '@vue/test-utils';
import { createPinia, setActivePinia } from 'pinia';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const tauri = vi.hoisted(() => ({ isTauri: vi.fn(() => false), invoke: vi.fn() }));
vi.mock('@tauri-apps/api/core', () => tauri);

import { type AgentJob, type AgentRunner, DemoAgent } from '../src/agent/agent';
import AskPanel from '../src/ask/AskPanel.vue';
import { REVEAL_MS, revealField, revealLine } from '../src/editor/reveal';
import { MemoryWorkspace } from '../src/files/workspace-port';
import SearchBox from '../src/search/SearchBox.vue';
import { useAgentStore } from '../src/stores/agent';
import { useAskStore } from '../src/stores/ask';
import { useWorkspaceStore } from '../src/stores/workspace';

const FILES = {
    'docs/payouts.md':
        '---\ntitle: Выплаты\n---\n# Выплаты\n\nВыплата исполнителю уходит через СБП после подписания акта.\n\n## Сроки\n\nДеньги приходят за минуту.\n',
    'finance/salaries.md': '# Зарплаты\nВыплата зарплаты сотрудникам 5 числа.\n',
    '.aiignore': 'finance/**\n',
    '.pixo/prompts/ask.md': 'Команда: {{question}}\n{{fragments}}',
};

beforeEach(() => {
    setActivePinia(createPinia());
    tauri.invoke.mockReset();
    tauri.isTauri.mockReturnValue(false);
});

/** Выдуманный агент: запоминает задания, отвечает `reply`. */
function fakeAgent(
    reply: (job: AgentJob) => Promise<unknown>,
    installed: AgentKind[] = ['claude'],
): AgentRunner & { jobs: AgentJob[] } {
    const jobs: AgentJob[] = [];
    return {
        jobs,
        detect: async () => installed,
        run: async (_kind, job) => {
            jobs.push(job);
            return reply(job);
        },
    };
}

const CITED = async () => ({
    parts: [
        { text: 'Через СБП', sources: [1] },
        { text: ' после акта.', sources: [] },
    ],
});

async function setup(runner: AgentRunner) {
    useAgentStore().runner = runner;
    const ask = useAskStore();
    const workspace = useWorkspaceStore();
    await workspace.load(new MemoryWorkspace(FILES));
    await flushPromises();
    return ask;
}

describe('стор «Спросить»', () => {
    it('фрагменты без .aiignore → агент без инструментов → ответ со сносками', async () => {
        const agent = fakeAgent(CITED);
        const ask = await setup(agent);
        expect(ask.availability).toBe('unknown');
        await ask.ask('  когда выплата?  ');
        expect(ask.availability).toBe('ready');
        expect(ask.agentLabel).toBe('Claude Code');
        expect(ask.state).toBe('done');
        expect(ask.question).toBe('когда выплата?');
        const job = agent.jobs[0] as AgentJob;
        expect(job).toMatchObject({ purpose: 'ask', tools: false, deny: ['finance/**'] });
        // Промпт команды из .pixo/prompts/ask.md.
        expect(job.prompt.startsWith('Команда: когда выплата?\n[1] ')).toBe(true);
        expect(job.prompt).not.toContain('Зарплаты');
        expect(job.sources?.every((s) => /#L\d+$/.test(s))).toBe(true);
        expect(ask.answer?.sources[0]?.path).toBe('docs/payouts.md');
        ask.reset();
        expect(ask.state).toBe('idle');
        expect(ask.answer).toBeNull();
    });

    it('ничего не нашлось — агента не зовём; ошибка и ответ не по схеме — текстом', async () => {
        let reply: () => Promise<unknown> = CITED;
        const agent = fakeAgent(() => reply());
        const ask = await setup(agent);
        await ask.ask('зыхщъ');
        expect(agent.jobs).toHaveLength(0);
        expect((ask.answer as Answer).insufficient).toBe(true);
        reply = async () => {
            throw new Error('Агент не ответил за 180 с — остановлен');
        };
        await ask.ask('выплата');
        expect(ask.state).toBe('error');
        expect(ask.error).toContain('180 с');
        reply = async () => ({ answer: 'текст' });
        await ask.ask('выплата');
        expect(ask.error).toBe('Ответ агента не по схеме — попробуйте ещё раз');
        reply = () => Promise.reject(new Error('строка'));
        await ask.ask('выплата');
        expect(ask.error).toBe('строка');
    });

    it('агента нет — вопрос не уходит', async () => {
        const agent = fakeAgent(CITED, []);
        const ask = await setup(agent);
        await ask.ensureAgent();
        expect(ask.availability).toBe('missing');
        await ask.ask('выплата');
        expect(agent.jobs).toHaveLength(0);
        expect(ask.state).toBe('idle');
    });

    it('устаревший ответ не перекрывает новый вопрос', async () => {
        let release: () => void = () => undefined;
        const slow = new Promise<void>((r) => (release = r));
        const agent = fakeAgent(async () => {
            await slow;
            return CITED();
        });
        const ask = await setup(agent);
        const first = ask.ask('выплата');
        await flushPromises();
        ask.reset();
        release();
        await first;
        expect(ask.state).toBe('idle');
    });

    it('демо-агент отвечает первыми предложениями фрагментов со ссылками', async () => {
        const demo = new DemoAgent();
        const ask = await setup(demo);
        await ask.ask('выплата');
        expect(demo.lastJob?.purpose).toBe('ask');
        expect(ask.answer?.parts.map((p) => p.text).join('')).toMatch(/^По базе знаний: /);
        expect(ask.answer?.sources.length).toBeGreaterThan(0);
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
    insufficient: false,
    used: 8,
};

describe('панель «Спросить»', () => {
    it('агента нет, ищем агента', async () => {
        const wrapper = mount(AskPanel, {
            props: { availability: 'missing', state: 'idle', answer: null },
        });
        expect(wrapper.text()).toContain('установите Claude Code, Codex CLI или Gemini CLI');
        await wrapper.setProps({ availability: 'unknown' });
        expect(wrapper.text()).toContain('Ищем локального агента');
    });

    it('состояния и сноски', async () => {
        const wrapper = mount(AskPanel, {
            props: {
                availability: 'ready',
                agentLabel: 'Claude Code',
                state: 'idle',
                answer: null,
            },
        });
        await wrapper.find('button').trigger('click');
        expect(wrapper.emitted('ask')).toHaveLength(1);
        await wrapper.setProps({ state: 'loading' });
        expect(wrapper.text()).toContain('отвечает Claude Code');
        await wrapper.setProps({ state: 'error', error: 'Нет связи' });
        expect(wrapper.text()).toContain('Нет связи');
        await wrapper.find('.ask__error button').trigger('click');
        expect(wrapper.emitted('ask')).toHaveLength(2);
        await wrapper.setProps({ state: 'done', answer: ANSWER });
        expect(wrapper.find('.ask__text').text()).toContain('Выплата через СБП');
        expect(wrapper.text()).toContain('Ответ по 8 фрагментам');
        expect(wrapper.text()).toContain('Отвечает Claude Code на этом компьютере');
        await wrapper.find('.ask__note').trigger('click');
        expect(wrapper.emitted('open')?.[0]).toEqual(['docs/payouts.md', 9]);
        const sources = wrapper.findAll('.ask__source');
        expect(sources).toHaveLength(2);
        await sources[1]?.trigger('click');
        expect(wrapper.emitted('open')?.[1]).toEqual(['tasks/TASK-0001.md', 1]);
        await wrapper.setProps({
            agentLabel: null,
            answer: {
                ...ANSWER,
                insufficient: true,
                sources: [],
                parts: [{ text: 'Нет', notes: [3] }],
            },
        });
        expect(wrapper.text()).toContain('Отвечает агент');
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
