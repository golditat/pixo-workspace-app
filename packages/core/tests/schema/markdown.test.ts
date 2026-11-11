import { describe, expect, it } from 'vitest';

import { commentSchema, docSchema, sprintSchema } from '../../src';
import { comment, doc, sprint, withFields } from './examples';

describe('комментарий', () => {
    it('принимает пример', () => {
        expect(commentSchema.safeParse(comment).success).toBe(true);
        expect(
            commentSchema.safeParse({
                author: 'ivan-petrov',
                created: '2026-10-29T09:45:00Z',
                edited: '2026-10-29T09:50:00Z',
            }).success,
        ).toBe(true);
    });

    it.each([
        ['нет автора', { author: undefined }],
        ['автор-агент с заглавными', { author: 'agent:Triage' }],
        ['нет даты', { created: undefined }],
        ['правка не в UTC', { edited: '2026-10-29 09:50' }],
        ['ответ не на имя файла', { reply_to: 'ivan-petrov' }],
    ])('отклоняет: %s', (_name, patch) => {
        expect(commentSchema.safeParse(withFields(comment, patch)).success).toBe(false);
    });
});

describe('спринт', () => {
    it('принимает пример и спринт без цели и ёмкости', () => {
        expect(sprintSchema.safeParse(sprint).success).toBe(true);
        expect(
            sprintSchema.safeParse(withFields(sprint, { goal: undefined, capacity_sp: undefined }))
                .success,
        ).toBe(true);
    });

    it.each([
        ['конец раньше начала', { end: '2026-10-20' }],
        ['неизвестный статус', { status: 'done' }],
        ['дата не ISO', { start: '26.10.2026' }],
        ['нулевая ёмкость', { capacity_sp: 0 }],
        ['нет id', { id: undefined }],
    ])('отклоняет: %s', (_name, patch) => {
        expect(sprintSchema.safeParse(withFields(sprint, patch)).success).toBe(false);
    });
});

describe('документ', () => {
    it('принимает пример и пустой frontmatter', () => {
        expect(docSchema.safeParse(doc).success).toBe(true);
        expect(docSchema.safeParse({}).success).toBe(true);
    });

    it('сохраняет неизвестные поля — их пишут Obsidian и люди', () => {
        const result = docSchema.safeParse({ aliases: ['СБП'] });
        expect(result.success && result.data.aliases).toEqual(['СБП']);
    });

    it.each([
        ['неизвестный тип', { type: 'rfc' }],
        ['неизвестный статус', { status: 'archived' }],
        ['пустой заголовок', { title: '' }],
        ['кривой владелец', { owner: 'Мария Смирнова' }],
        ['тег не массивом', { tags: 'sbp' }],
    ])('отклоняет: %s', (_name, patch) => {
        expect(docSchema.safeParse(withFields(doc, patch)).success).toBe(false);
    });
});
