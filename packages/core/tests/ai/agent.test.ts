import { describe, expect, it } from 'vitest';

import { aiIgnoreDeny, extractJson, isAgentKind, parseAgentOutput, renderPrompt } from '../../src';

describe('ответ локального агента', () => {
    it('Claude Code: structured_output, иначе JSON из result, ошибка — текстом', () => {
        expect(
            parseAgentOutput(
                'claude',
                JSON.stringify({ structured_output: { a: 1 }, result: 'x' }),
            ),
        ).toEqual({ ok: true, value: { a: 1 } });
        expect(
            parseAgentOutput(
                'claude',
                JSON.stringify({ result: 'Готово:\n```json\n{"a":2}\n```' }),
            ),
        ).toEqual({ ok: true, value: { a: 2 } });
        expect(
            parseAgentOutput(
                'claude',
                JSON.stringify({ is_error: true, result: 'Credit balance is too low' }),
            ),
        ).toEqual({ ok: false, error: 'Агент вернул ошибку: Credit balance is too low' });
        expect(
            parseAgentOutput(
                'claude',
                JSON.stringify({ is_error: true, subtype: 'error_max_turns' }),
            ),
        ).toEqual({ ok: false, error: 'Агент вернул ошибку: error_max_turns' });
        expect(parseAgentOutput('claude', 'просто текст')).toEqual({
            ok: false,
            error: 'В ответе агента нет JSON',
        });
    });

    it('Gemini: response; Codex — JSON целиком или последний в тексте', () => {
        expect(parseAgentOutput('gemini', JSON.stringify({ response: 'Вот: {"a":3}' }))).toEqual({
            ok: true,
            value: { a: 3 },
        });
        expect(parseAgentOutput('codex', '{"a":4}')).toEqual({ ok: true, value: { a: 4 } });
        expect(parseAgentOutput('codex', 'думаю…\n{"a":0}\nитог: {"a":{"b":5}}')).toEqual({
            ok: true,
            value: { a: { b: 5 } },
        });
        expect(parseAgentOutput('codex', '   ')).toEqual({
            ok: false,
            error: 'Агент ничего не ответил',
        });
    });

    it('извлечение JSON: блок кода важнее, битые пропускаются', () => {
        expect(extractJson('```json\n{"a":1}\n```\n```\nне json\n```')).toEqual({ a: 1 });
        expect(extractJson('{битый} и {"ok":true}')).toEqual({ ok: true });
        expect(extractJson('нет скобок')).toBeUndefined();
        expect(extractJson('} {')).toBeUndefined();
    });

    it('подстановка в промпт и виды агентов', () => {
        expect(renderPrompt('{{a}} и {{ b }} и {{c}}', { a: '1', b: '2' })).toBe('1 и 2 и {{c}}');
        expect(isAgentKind('codex')).toBe(true);
        expect(isAgentKind('aider')).toBe(false);
        expect(isAgentKind(1)).toBe(false);
    });
});

describe('.aiignore для агента', () => {
    it('правила .gitignore → шаблоны запрета', () => {
        expect(
            aiIgnoreDeny(
                '# закрыто\nfinance/**\n**/secrets/**\n*.key\nsecrets/\n/root.md\n!finance/open.md\nс пробелом\n../выше\n\nfinance/**\n',
            ),
        ).toEqual(['finance/**', '**/secrets/**', '**/*.key', 'root.md']);
        expect(aiIgnoreDeny(null)).toEqual([]);
    });
});
