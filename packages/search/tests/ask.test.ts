/* eslint-disable @typescript-eslint/require-await -- выдуманные асинхронные реализации интерфейсов */
import type Anthropic from '@anthropic-ai/sdk';
import { DEFAULT_STATUSES } from '@pixo/core';
import { describe, expect, it } from 'vitest';

import {
    ASK_FRAGMENTS,
    ASK_MODEL,
    buildAskRequest,
    type Embedder,
    emptyAnswer,
    type Fragment,
    fragmentSource,
    NO_ANSWER,
    parseAnswer,
    SearchIndex,
} from '../src';

type Message = Anthropic.Beta.Messages.BetaMessage;
type TextBlock = Anthropic.Beta.Messages.BetaTextBlock;

const options = { me: 'margarita-p', statuses: DEFAULT_STATUSES };

const FRAGMENTS: Fragment[] = [
    {
        id: 'docs/sbp.md#1',
        path: 'docs/sbp.md',
        kind: 'doc',
        title: 'СБП — спецификация',
        heading: 'Поток выплаты',
        text: 'После подписания акта платформа отправляет выплату через СБП.',
        line: 12,
    },
    {
        id: 'tasks/TASK-0147.md#0',
        path: 'tasks/TASK-0147.md',
        kind: 'task',
        title: 'TASK-0147 · Таймер автоприёмки',
        heading: '',
        text: 'Через 3 дня акт подписывается автоматически.',
        line: 1,
    },
];

function cite(index: number, text = 'цитата'): Anthropic.Beta.Messages.BetaTextCitation {
    return {
        type: 'search_result_location',
        cited_text: text,
        search_result_index: index,
        source: fragmentSource(FRAGMENTS[index] ?? FRAGMENTS[0]!),
        title: null,
        start_block_index: 0,
        end_block_index: 1,
    };
}

function text(
    value: string,
    citations: Anthropic.Beta.Messages.BetaTextCitation[] = [],
): TextBlock {
    return { type: 'text', text: value, citations: citations.length > 0 ? citations : null };
}

function message(content: Message['content'], stop: Message['stop_reason'] = 'end_turn'): Message {
    return {
        id: 'msg_test',
        type: 'message',
        role: 'assistant',
        model: ASK_MODEL,
        content,
        stop_reason: stop,
    } as unknown as Message;
}

describe('запрос к Claude', () => {
    it('фрагменты — блоками search_result с цитатами, вопрос — последним', () => {
        const request = buildAskRequest('  Когда приходят деньги?  ', FRAGMENTS);
        expect(request.model).toBe('claude-opus-5-5');
        expect(buildAskRequest('?', FRAGMENTS, 'claude-sonnet-5-5').model).toBe(
            'claude-sonnet-5-5',
        );
        expect(request.fallbacks).toBe('default');
        expect(request.betas).toEqual(['server-side-fallback-2026-07-01']);
        expect(request.system).toContain('только по этим фрагментам');
        expect(request.system).toContain(NO_ANSWER);
        const content = request.messages[0]
            ?.content as Anthropic.Beta.Messages.BetaContentBlockParam[];
        expect(content).toHaveLength(3);
        expect(content[0]).toEqual({
            type: 'search_result',
            source: 'docs/sbp.md#L12',
            title: 'СБП — спецификация · Поток выплаты',
            content: [{ type: 'text', text: FRAGMENTS[0]?.text }],
            citations: { enabled: true },
        });
        expect(content[1]).toMatchObject({ title: 'TASK-0147 · Таймер автоприёмки' });
        expect(content[2]).toEqual({ type: 'text', text: 'Вопрос: Когда приходят деньги?' });
    });
});

describe('ответ со сносками', () => {
    it('нумерует источники по первому упоминанию, склеивает текст без сносок', () => {
        const answer = parseAnswer(
            message([
                { type: 'thinking', thinking: '', signature: 's' } as unknown as TextBlock,
                text('Выплата уходит '),
                text('после подписания акта', [cite(1, 'Через 3 дня'), cite(0)]),
                text(', '),
                text('через СБП', [cite(0), cite(0)]),
                text('.'),
                text(' Чужая ссылка', [cite(7)]),
                text('!', [
                    {
                        type: 'char_location',
                    } as unknown as Anthropic.Beta.Messages.BetaTextCitation,
                ]),
            ]),
            FRAGMENTS,
        );
        expect(answer.parts).toEqual([
            { text: 'Выплата уходит ', notes: [] },
            { text: 'после подписания акта', notes: [1, 2] },
            { text: ', ', notes: [] },
            { text: 'через СБП', notes: [2] },
            { text: '. Чужая ссылка!', notes: [] },
        ]);
        expect(answer.sources.map((s) => [s.note, s.path, s.line, s.quote])).toEqual([
            [1, 'tasks/TASK-0147.md', 1, 'Через 3 дня'],
            [2, 'docs/sbp.md', 12, 'цитата'],
        ]);
        expect(answer).toMatchObject({
            refused: false,
            truncated: false,
            insufficient: false,
            used: 2,
        });
    });

    it('нет ответа, отказ, обрыв', () => {
        expect(
            parseAnswer(message([text(`${NO_ANSWER}: нет сроков.`)]), FRAGMENTS).insufficient,
        ).toBe(true);
        expect(parseAnswer(message([], 'refusal'), FRAGMENTS).refused).toBe(true);
        expect(parseAnswer(message([text('Обор')], 'max_tokens'), FRAGMENTS).truncated).toBe(true);
        expect(emptyAnswer()).toMatchObject({ insufficient: true, used: 0, sources: [] });
        expect(emptyAnswer().parts[0]?.text).toContain(NO_ANSWER);
    });
});

describe('фрагменты для вопроса', () => {
    const FILES = new Map([
        [
            'docs/payouts.md',
            '---\ntitle: Выплаты\n---\n# Выплаты\nВыплата исполнителю через СБП.\n\n## Сроки\nДеньги приходят за минуту.',
        ],
        ['docs/empty.md', '---\ntitle: Пустой про выплаты\n---\n'],
        ['finance/salaries.md', '# Зарплаты\nВыплата зарплаты сотрудникам 5 числа.'],
        [
            'tasks/TASK-0001.md',
            '---\nid: TASK-0001\ntitle: Выплаты в СБП\nstatus: todo\n---\nСделать выплату.',
        ],
        ['.aiignore', 'finance/**\n'],
    ]);

    it('без .aiignore и пустых, фильтры сужают, предел — 8', async () => {
        const index = new SearchIndex();
        index.build(FILES);
        const found = await index.retrieve('выплата', options, null);
        const paths = found.map((f) => f.path);
        expect(paths).toContain('docs/payouts.md');
        expect(paths).toContain('tasks/TASK-0001.md');
        expect(paths).not.toContain('finance/salaries.md');
        expect(paths).not.toContain('docs/empty.md');
        expect(found.every((f) => f.text.trim() !== '')).toBe(true);
        expect(
            (await index.retrieve('выплата type:feature', options, null)).every(
                (f) => f.kind === 'task',
            ),
        ).toBe(true);
        expect(await index.retrieve('status:todo', options, null)).toEqual([]);
        expect((await index.retrieve('выплата', options, null, 1)).length).toBe(1);
        expect(ASK_FRAGMENTS).toBe(8);
    });

    it('с моделью — добавляет найденное по смыслу', async () => {
        const embedder: Embedder = {
            model: 'fake',
            embed: async (texts) =>
                texts.map((t) =>
                    Float32Array.from(/деньг|выплат|срок|минут/i.test(t) ? [1, 0] : [0, 1]),
                ),
        };
        const index = new SearchIndex();
        index.build(FILES);
        await index.embedPending(embedder);
        const found = await index.retrieve('когда поступят средства', options, embedder);
        expect(found.map((f) => f.path)).toContain('docs/payouts.md');
        expect(found.map((f) => f.path)).not.toContain('finance/salaries.md');
    });
});
