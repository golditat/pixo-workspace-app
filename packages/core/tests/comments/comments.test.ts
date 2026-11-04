import { describe, expect, it } from 'vitest';

import {
    canManageComment,
    commentDir,
    commentStem,
    commentTarget,
    createComment,
    editComment,
    extractMentions,
    parseComment,
    textSegments,
} from '../../src';

const AT = Date.parse('2026-10-29T10:12:34.567Z');

describe('файлы комментариев', () => {
    it('каталог и цель: задача и документ', () => {
        expect(commentDir('TASK-0142')).toBe('comments/TASK-0142');
        expect(commentDir('docs/payouts/sbp-spec.md')).toBe('comments/docs/payouts/sbp-spec');
        expect(commentTarget('comments/TASK-0142/20261029T101234Z-a.md')).toBe('TASK-0142');
        expect(commentTarget('comments/docs/payouts/sbp-spec/20261029T101234Z-a.md')).toBe(
            'docs/payouts/sbp-spec.md',
        );
        expect(commentTarget('tasks/TASK-0142.md')).toBeNull();
        expect(commentStem('comments/TASK-0142/20261029T101234Z-a.md')).toBe('20261029T101234Z-a');
    });

    it('ответ — reply_to, комментарий к документу — в его каталоге', () => {
        const reply = createComment(
            {
                target: 'docs/payouts/sbp-spec.md',
                author: 'ivan-petrov',
                body: 'Согласен',
                replyTo: '20261030T120000Z-alexey-k',
            },
            AT,
        );
        expect(reply.path).toBe('comments/docs/payouts/sbp-spec/20261029T101234Z-ivan-petrov.md');
        expect(reply.text).toBe(
            '---\nauthor: ivan-petrov\ncreated: 2026-10-29T10:12:34Z\nreply_to: 20261030T120000Z-alexey-k\n---\nСогласен\n',
        );
    });

    it('занятое имя — время на секунду позже', () => {
        const first = createComment({ target: 'TASK-1', author: 'a', body: 'x' }, AT);
        const second = createComment(
            { target: 'TASK-1', author: 'a', body: 'y' },
            AT,
            new Set([first.path]),
        );
        expect(second.path).toBe('comments/TASK-1/20261029T101235Z-a.md');
        expect(parseComment(second.path, second.text).created).toBe('2026-10-29T10:12:35Z');
    });

    it('правка: новое тело и edited, остальное как было', () => {
        const { text } = createComment({ target: 'TASK-1', author: 'a', body: 'Было' }, AT);
        const edited = editComment(text, 'Стало', Date.parse('2026-10-30T08:00:00Z'));
        expect(edited).toBe(
            '---\nauthor: a\ncreated: 2026-10-29T10:12:34Z\nedited: 2026-10-30T08:00:00Z\n---\nСтало\n',
        );
        expect(editComment(text, ' Было ')).toBe(text);
        expect(editComment('---\na: [\n---\n', 'x')).toBe('---\na: [\n---\n');
    });

    it('править и удалять — автор или администратор', () => {
        expect(canManageComment('maria-smirnova', 'maria-smirnova', 'developer')).toBe(true);
        expect(canManageComment('maria-smirnova', 'alexey-k', 'developer')).toBe(false);
        expect(canManageComment('agent:statuses', 'margarita-p', 'admin')).toBe(true);
        expect(canManageComment('agent:statuses', 'ivan-petrov', 'lead')).toBe(false);
        expect(canManageComment('', '', null)).toBe(false);
        expect(canManageComment('a', null, null)).toBe(false);
    });
});

describe('упоминания', () => {
    it('@логин — не почта и не код', () => {
        expect(
            extractMentions(
                '@maria-smirnova и @ivan-petrov. Почта a@b.ru, `@code`, @maria-smirnova ещё раз\n```\n@alexey-k\n```\n(@margarita-p)',
            ),
        ).toEqual(['maria-smirnova', 'ivan-petrov', 'margarita-p']);
        expect(extractMentions('конец @x.')).toEqual(['x']);
        expect(extractMentions('нет')).toEqual([]);
    });

    it('куски текста: ссылки и упоминания отдельно', () => {
        expect(textSegments('См. [[sbp-spec]], @ivan-petrov и [[adr|ADR]].')).toEqual([
            { text: 'См. ' },
            { link: 'sbp-spec', alias: null },
            { text: ', ' },
            { mention: 'ivan-petrov' },
            { text: ' и ' },
            { link: 'adr', alias: 'ADR' },
            { text: '.' },
        ]);
        expect(textSegments('@a')).toEqual([{ mention: 'a' }]);
        expect(textSegments('Файл `templates/@x.md` и @b')).toEqual([
            { text: 'Файл ' },
            { code: 'templates/@x.md' },
            { text: ' и ' },
            { mention: 'b' },
        ]);
        expect(textSegments('')).toEqual([]);
    });
});

describe('подсказки в поле комментария', () => {
    it('@ и [[ у курсора', async () => {
        const { fieldCompletionAt } = await import('../../src');
        expect(fieldCompletionAt('Привет @iv', 10)).toEqual({
            kind: 'member',
            query: 'iv',
            from: 7,
        });
        expect(fieldCompletionAt('@', 1)).toEqual({ kind: 'member', query: '', from: 0 });
        expect(fieldCompletionAt('см. [[сбп', 9)).toEqual({ kind: 'link', query: 'сбп', from: 4 });
        expect(fieldCompletionAt('a@b', 3)).toBeNull();
        expect(fieldCompletionAt('[[x]] и', 7)).toBeNull();
        expect(fieldCompletionAt('@ivan петров', 12)).toBeNull();
    });

    it('варианты: сначала с начала, лимит', async () => {
        const { fieldOptions } = await import('../../src');
        const members = [
            { login: 'maria-smirnova', role: 'developer' },
            { login: 'margarita-p', role: 'admin' },
            { login: 'ivan-petrov', role: 'lead' },
        ];
        const links = [
            {
                label: 'СБП — спецификация',
                detail: 'docs/payouts',
                target: 'sbp-spec',
                kind: 'doc' as const,
            },
            {
                label: 'TASK-0142 · Выплаты через СБП',
                detail: 'В работе',
                target: 'TASK-0142',
                kind: 'task' as const,
            },
        ];
        expect(
            fieldOptions({ kind: 'member', query: 'p', from: 0 }, members, links).map(
                (o) => o.label,
            ),
        ).toEqual(['margarita-p', 'ivan-petrov']);
        expect(fieldOptions({ kind: 'member', query: 'mar', from: 0 }, members, links, 1)).toEqual([
            { label: 'maria-smirnova', detail: 'developer', insert: '@maria-smirnova ' },
        ]);
        expect(
            fieldOptions({ kind: 'link', query: 'сбп', from: 0 }, members, links).map(
                (o) => o.insert,
            ),
        ).toEqual(['[[sbp-spec]]', '[[TASK-0142]]']);
    });
});
