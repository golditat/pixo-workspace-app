import { describe, expect, it } from 'vitest';

import {
    linkOptions,
    memberOptions,
    parseMarkdown,
    SLASH_COMMANDS,
    taskFromSelection,
} from '../../src';
import { demoEntries } from '../tree/demo';

describe('подсказки после [[', () => {
    const options = linkOptions(demoEntries());

    it('документы — по заголовку, цель — короткое имя', () => {
        expect(options).toContainEqual({
            label: 'СБП — спецификация',
            detail: 'payouts/',
            target: 'sbp-spec',
            kind: 'doc',
        });
        expect(options).toContainEqual({
            label: 'Словарь терминов',
            detail: 'docs',
            target: 'glossary',
            kind: 'doc',
        });
        // Подписи папок (index.md) в подсказках не нужны.
        expect(options.some((o) => o.target === 'index' || o.target.endsWith('/index'))).toBe(
            false,
        );
    });

    it('задачи — «номер · название», черновик — draft:<ulid>', () => {
        expect(options).toContainEqual({
            label: 'TASK-0142 · Выплаты исполнителям через СБП',
            detail: 'задача',
            target: 'TASK-0142',
            kind: 'task',
        });
        expect(options).toContainEqual({
            label: 'Новая · Повторная отправка выплаты при ошибке банка',
            detail: 'черновик',
            target: 'draft:01JBV4Q8R6KX2M9T3W5Y7Z0A1C',
            kind: 'task',
        });
    });

    it('неуникальное короткое имя — путь от docs', () => {
        const entries = [
            { path: 'docs/a/spec.md', head: '# A\n' },
            { path: 'docs/b/spec.md', head: '# B\n' },
        ];
        expect(linkOptions(entries).map((o) => o.target)).toEqual(['a/spec', 'b/spec']);
    });
});

describe('участники после @', () => {
    it('из access.yml', () => {
        expect(memberOptions('members:\n  ivan-petrov: { role: lead }\n  alexey-k: {}\n')).toEqual([
            { login: 'ivan-petrov', role: 'lead' },
            { login: 'alexey-k', role: '' },
        ]);
        expect(memberOptions(null)).toEqual([]);
        expect(memberOptions('a: [')).toEqual([]);
        expect(memberOptions('members: 5\n')).toEqual([]);
    });
});

describe('команды после /', () => {
    it('все команды из ТЗ', () => {
        expect(SLASH_COMMANDS.map((c) => c.label)).toEqual([
            'Таблица',
            'Чек-лист',
            'Mermaid',
            'Создать артефакт',
            'Создать задачу из выделения',
        ]);
        expect(SLASH_COMMANDS.find((c) => c.id === 'table')?.insert).toContain('| --- | --- |');
    });

    it('задача из выделения: название из первой строки, описание — остальное, ссылка на черновик', () => {
        const result = taskFromSelection(
            '- [ ] Повторять выплату при ошибке банка\nИнтервалы — из ADR-007.',
            'ivan-petrov',
            Date.UTC(2026, 10, 4, 9),
            () => 0.5,
        );
        if (!result) throw new Error('нет задачи');
        expect(result.link).toMatch(/^\[\[draft:[0-9A-Z]{26}\]\]$/);
        expect(result.path).toBe(`tasks/_drafts/${result.link.slice(8, -2)}.md`);
        const parsed = parseMarkdown(result.text);
        expect(parsed.success && parsed.file.data).toMatchObject({
            id: null,
            title: 'Повторять выплату при ошибке банка',
            created_by: 'ivan-petrov',
        });
        expect(parsed.success && parsed.file.body).toBe('Интервалы — из ADR-007.\n');
        expect(taskFromSelection('ок', 'a')).toBeNull();
        expect(taskFromSelection('Одна строка', 'a')?.text).toContain('title: Одна строка');
    });
});
