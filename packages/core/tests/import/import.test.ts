import { describe, expect, it } from 'vitest';

import {
    cells,
    commentAuthor,
    DEFAULT_STATUSES,
    describeImport,
    detectDelimiter,
    distinctValues,
    type ImportMapping,
    matchUser,
    normalizeTag,
    parseCsv,
    parseJiraDate,
    parseJiraDay,
    planImport,
    suggestMapping,
    wikiToMarkdown,
} from '../../src';

const MEMBERS = [
    { login: 'margarita-p', role: 'admin' },
    { login: 'ivan-petrov', role: 'lead' },
    { login: 'maria-smirnova', role: 'developer' },
    { login: 'alexey-k', role: 'developer' },
];

describe('CSV', () => {
    it('кавычки, переводы строк в поле, CRLF, BOM, повторяющиеся заголовки', () => {
        const table = parseCsv('﻿a,b,b\r\n"x, y","мно\r\nго","с ""кавычками"""\r\n\r\nкоротко\r\n');
        expect(table.headers).toEqual(['a', 'b', 'b']);
        expect(table.rows).toEqual([
            ['x, y', 'мно\r\nго', 'с "кавычками"'],
            ['коротко', '', ''],
        ]);
        expect(cells(table, table.rows[0] ?? [], 'b')).toEqual(['мно\r\nго', 'с "кавычками"']);
        expect(parseCsv('a;b\n1;2').rows).toEqual([['1', '2']]);
        expect(parseCsv('a\tb\n1\t2').rows).toEqual([['1', '2']]);
        expect(detectDelimiter('"a;b",c,d\n')).toBe(',');
        expect(parseCsv('')).toEqual({ headers: [], rows: [] });
        expect(parseCsv('a,b\n1,2').rows).toEqual([['1', '2']]);
    });
});

describe('даты и разметка Jira', () => {
    it.each([
        ['28/Oct/26 4:40 PM', 0, '2026-10-28T16:40:00Z'],
        ['28/Oct/26 4:40 PM', 180, '2026-10-28T13:40:00Z'],
        ['01/Nov/26 12:05 AM', 0, '2026-11-01T00:05:00Z'],
        ['12/Nov/2026 12:00 PM', 0, '2026-11-12T12:00:00Z'],
        ['28/окт/26 16:40', 0, '2026-10-28T16:40:00Z'],
        ['2026-10-28 16:40:05', 0, '2026-10-28T16:40:05Z'],
        ['28.10.2026 16:40', 0, '2026-10-28T16:40:00Z'],
        ['2026-10-28', 0, '2026-10-28T00:00:00Z'],
        ['2026-10-28T16:40:00.000+0300', 0, '2026-10-28T13:40:00Z'],
    ])('%s (смещение %i) → %s', (text, offset, iso) => {
        expect(parseJiraDate(text, offset)).toBe(iso);
    });

    it.each([
        '',
        'завтра',
        '31/Feb/26',
        '28/Xyz/26',
        '28/Oct/26 25:00',
        '28/Oct/26 вечером',
        '2026-13-01',
    ])('не дата: «%s»', (text) => {
        expect(parseJiraDate(text)).toBeNull();
    });

    it('срок — только день', () => {
        expect(parseJiraDay('12/Nov/26 12:00 AM')).toBe('2026-11-12');
        expect(parseJiraDay('нет')).toBeNull();
    });

    it('wiki → Markdown', () => {
        expect(
            wikiToMarkdown(
                'h1. Заголовок\n*жирный* и _курсив_, {{код}}\n* пункт\n** вложенный\n# первый\n## второй\n[док|https://x.ru]\n{code:java}\n*не трогать*\n{code}\n{noformat}\nбез конца',
            ),
        ).toBe(
            '# Заголовок\n**жирный** и *курсив*, `код`\n- пункт\n  - вложенный\n1. первый\n   1. второй\n[док](https://x.ru)\n```java\n*не трогать*\n```\n```\nбез конца\n```',
        );
        expect(wikiToMarkdown('')).toBe('');
    });
});

describe('сопоставление', () => {
    it('люди: логин, транслит, сокращения; неоднозначно — нет', () => {
        expect(matchUser('ivan-petrov', MEMBERS)).toBe('ivan-petrov');
        expect(matchUser('Иван Петров', MEMBERS)).toBe('ivan-petrov');
        expect(matchUser('Мария Смирнова', MEMBERS)).toBe('maria-smirnova');
        expect(matchUser('Алексей Кузнецов', MEMBERS)).toBe('alexey-k');
        expect(matchUser('Маргарита П.', MEMBERS)).toBe('margarita-p');
        expect(matchUser('Ольга Иванова', MEMBERS)).toBeNull();
        expect(matchUser('Мар', [...MEMBERS, { login: 'mar', role: '' }])).toBe('mar');
        expect(
            matchUser('Иван Петров', [
                { login: 'ivan', role: '' },
                { login: 'petrov', role: '' },
            ]),
        ).toBeNull();
    });

    it('колонки по заголовкам (английский и русский), значения по словарям', () => {
        const table = parseCsv(
            'Тема,Ключ проблемы,Тип задачи,Статус,Исполнитель,Метки,Метки,Спринт,Комментарий\n' +
                'A,PX-1,Ошибка,В работе,Иван Петров,a,b,Спринт 22,01/Oct/26 9:00 AM;Ольга Иванова;привет\n' +
                'B,PX-2,Непонятно,Странный,,,,Другой,\n',
        );
        const mapping = suggestMapping(table, {
            statuses: DEFAULT_STATUSES,
            types: ['feature', 'bug', 'chore'],
            members: MEMBERS,
            sprints: ['2026-S21', '2026-S22'],
        });
        expect(mapping.columns.title).toEqual(['Тема']);
        expect(mapping.columns.tags).toEqual(['Метки']);
        expect(mapping.statuses).toEqual({ 'В работе': 'in-progress', Странный: 'backlog' });
        expect(mapping.types).toEqual({ Непонятно: 'feature', Ошибка: 'bug' });
        expect(mapping.users).toEqual({ 'Иван Петров': 'ivan-petrov', 'Ольга Иванова': null });
        expect(mapping.sprints).toEqual({ Другой: null, 'Спринт 22': '2026-S22' });
        expect(distinctValues(table)).toEqual([]);
        expect(commentAuthor('a;b')).toBeNull();
        expect(commentAuthor('a; ;c')).toBeNull();
    });
});

describe('план импорта', () => {
    const csv =
        'Summary,Issue key,Issue Type,Status,Assignee,Reporter,Created,Updated,Due date,Description,Labels,Sprint,Custom field (Story Points),Custom field (Epic Link),Parent,Inward issue link (Blocks),Comment\n' +
        'Первая,PX-2,Story,Done,Ольга,Иван Петров,01/Oct/26 9:00 AM,,когда-нибудь,,"Tech Debt!",Чужой,100,PX-99,PX-98,PX-97,01/Oct/26 9:00 AM;Ольга;от Ольги\n' +
        'Вторая,PX-10,Bug,To Do,,,,02/Oct/26 9:00 AM,,,,,abc,PX-2,PX-10,PX-2,;Иван Петров;\n' +
        'Третья,PX-3,Story,To Do,,,,,,,,,,,,,\n';
    const table = parseCsv(csv);
    const mapping: ImportMapping = {
        ...suggestMapping(table, {
            statuses: DEFAULT_STATUSES,
            types: ['feature', 'bug', 'chore'],
            members: MEMBERS,
            sprints: [],
        }),
        offsetMinutes: 0,
    };
    const ctx = {
        workspace: null,
        prefix: 'TASK',
        firstNumber: 200,
        importer: 'margarita-p',
        now: Date.parse('2026-11-04T12:00:00Z'),
    };

    it('номера по ключам, связи внутри выгрузки, предупреждения о внешних', () => {
        const plan = planImport(table, mapping, ctx);
        expect(plan.tasks.map((t) => [t.key, t.id])).toEqual([
            ['PX-2', 'TASK-0200'],
            ['PX-3', 'TASK-0201'],
            ['PX-10', 'TASK-0202'],
        ]);
        expect(plan.tasks[2]?.text).toContain('epic: TASK-0200');
        expect(plan.tasks[2]?.text).toContain('blocked_by: [TASK-0200]');
        expect(plan.tasks[2]?.text).not.toContain('parent:');
        // В Jira метка без пробелов; несколько меток в одной ячейке — через пробел.
        expect(plan.tasks[0]?.text).toContain('tags: [tech, debt]');
        expect(plan.tasks[0]?.text).toContain('created_by: ivan-petrov');
        expect(plan.tasks[2]?.text).toContain('created_by: margarita-p');
        expect(plan.tasks[2]?.text).toContain('created: 2026-11-04T12:00:00Z');
        expect(plan.tasks[2]?.text).toContain('updated: 2026-10-02T09:00:00Z');
        expect(plan.warnings.map((w) => `${w.key}: ${w.message}`)).toEqual([
            'PX-2: блокер PX-97 не в выгрузке — связь не перенесена',
            'PX-2: исполнитель «Ольга» без логина — задача без исполнителя',
            'PX-2: эпик PX-99 не в выгрузке — не перенесён',
            'PX-2: родитель PX-98 не в выгрузке — не перенесён',
            'PX-2: спринт «Чужой» без пары — задача без спринта',
            'PX-2: оценка 100 вне 0,5…40 — не перенесена',
            'PX-2: срок «когда-нибудь» не похож на дату',
            'PX-10: родитель PX-10 не в выгрузке — не перенесён',
            'PX-10: оценка abc вне 0,5…40 — не перенесена',
        ]);
        expect(plan.comments).toHaveLength(1);
        expect(plan.comments[0]?.text).toContain('author: margarita-p');
        expect(plan.comments[0]?.text).toContain('*Автор в Jira: Ольга*');
        expect(describeImport(plan)).toBe('tasks: import 3 from jira');
    });

    it('уже перенесённые пропускаются; схема пространства отсекает неверное', () => {
        const plan = planImport(table, mapping, {
            ...ctx,
            existing: new Map([['PX-3', 'tasks/TASK-0150.md']]),
        });
        expect(plan.tasks.map((t) => t.key)).toEqual(['PX-2', 'PX-10']);
        expect(plan.warnings[0]).toEqual({
            key: 'PX-3',
            message: 'уже перенесена: tasks/TASK-0150.md',
        });
        const strict = planImport(
            table,
            { ...mapping, types: { Story: 'epic', Bug: 'bug' } },
            {
                ...ctx,
                workspace: {
                    version: 1,
                    name: 'X',
                    task_prefix: 'TASK',
                    statuses: DEFAULT_STATUSES.map(({ id, label, tone }) => ({ id, label, tone })),
                    types: ['feature', 'bug'],
                },
            },
        );
        expect(strict.tasks.map((t) => t.key)).toEqual(['PX-10']);
        expect(strict.errors.map((e) => e.key)).toEqual(['PX-2', 'PX-3']);
        expect(strict.errors[0]?.message).toContain('type');
    });

    it('короткое и длинное название, пустая выгрузка, нормализация тегов', () => {
        const long = 'Д'.repeat(200);
        const t = parseCsv(`Summary,Issue key,Description\nОК,PX-1,\n${long},PX-2,текст\n,,\n`);
        const m = suggestMapping(t, {
            statuses: DEFAULT_STATUSES,
            types: ['feature'],
            members: [],
            sprints: [],
        });
        const plan = planImport(t, m, ctx);
        expect(plan.tasks[0]?.title).toBe('ОК (PX-1)');
        expect(plan.tasks[1]?.title).toHaveLength(160);
        expect(plan.tasks[1]?.text).toContain(`**${long}**\n\nтекст`);
        expect(plan.tasks[0]?.text).toContain('type: feature\nstatus: backlog');
        expect(normalizeTag('  Баг / Прод  ')).toBe('баг-прод');
        expect(planImport({ headers: [], rows: [] }, m, ctx).tasks).toEqual([]);
    });
});
