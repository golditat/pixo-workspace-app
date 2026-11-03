import { describe, expect, it } from 'vitest';

import {
    createMarkdown,
    joinMarkdown,
    parseMarkdown,
    serializeMarkdown,
    splitMarkdown,
    TASK_FIELD_ORDER,
} from '../../src';
import { changedLines, readFixture } from './fixtures';

function parse(text: string) {
    const result = parseMarkdown(text);
    if (!result.success) throw new Error(result.issues[0]?.message);
    return result.file;
}

describe('правка задачи', () => {
    it('смена статуса меняет только строки status и updated', () => {
        const text = readFixture('tasks/TASK-0142.md');
        const file = parse(text);
        file.data.status = 'in-review';
        file.data.updated = '2026-11-04T08:00:00Z';
        const out = serializeMarkdown(file, TASK_FIELD_ORDER);
        expect(changedLines(text, out)).toEqual({
            removed: ['status: in-progress', 'updated: 2026-10-29T10:12:00Z'],
            added: ['status: in-review', 'updated: 2026-11-04T08:00:00Z'],
        });
    });

    it('файл, правленный руками, после правки пишется канонически, CRLF и тело сохраняются', () => {
        const text = readFixture('tasks/TASK-0143.md');
        const file = parse(text);
        const body = file.body;
        file.data.status = 'in-progress';
        const out = serializeMarkdown(file, TASK_FIELD_ORDER);
        expect(out).toBe(
            [
                '---',
                'id: TASK-0143',
                'title: "Чек для исполнителя: PDF и письмо"',
                'type: bug',
                'status: in-progress',
                'related: [TASK-0142]',
                'tags: [выплаты, чеки]',
                'created: 2026-10-21T08:00:00Z',
                'updated: 2026-10-28T16:30:00Z',
                'created_by: alexey-k',
                'story: ПРОД-12',
                '---',
                '',
            ].join('\r\n') + body,
        );
        expect(out.endsWith(body)).toBe(true);
    });

    it('правка только тела не трогает frontmatter, даже неканонический', () => {
        const text = readFixture('tasks/TASK-0143.md');
        const file = parse(text);
        file.body += 'Ещё строка.\r\n';
        const out = serializeMarkdown(file, TASK_FIELD_ORDER);
        expect(out).toBe(text + 'Ещё строка.\r\n');
    });

    it('удалённое поле пропадает', () => {
        const file = parse(readFixture('tasks/TASK-0142.md'));
        delete file.data.blocked_by;
        expect(serializeMarkdown(file, TASK_FIELD_ORDER)).not.toContain('blocked_by');
    });
});

describe('документы', () => {
    it('без frontmatter: всё — тело, BOM сохраняется', () => {
        const text = readFixture('docs/notes/без-frontmatter.md');
        const file = parse(text);
        expect(file.data).toEqual({});
        expect(file.body.startsWith('# Заметка')).toBe(true);
        file.body += '\nДописала.';
        expect(serializeMarkdown(file, [])).toBe(text + '\nДописала.');
    });

    it('появление полей у документа без frontmatter создаёт frontmatter', () => {
        const file = parse('# Заголовок\n');
        file.data.status = 'draft';
        expect(serializeMarkdown(file, ['title', 'status'])).toBe(
            '---\nstatus: draft\n---\n# Заголовок\n',
        );
    });

    it('удаление всех полей оставляет пустой frontmatter', () => {
        const file = parse('---\ntitle: А\n---\nтекст\n');
        delete file.data.title;
        expect(serializeMarkdown(file, ['title'])).toBe('---\n---\nтекст\n');
    });

    it('новый файл', () => {
        const file = createMarkdown({ status: 'draft', title: 'Новый' }, 'Текст\n');
        expect(serializeMarkdown(file, ['title', 'status'])).toBe(
            '---\ntitle: Новый\nstatus: draft\n---\nТекст\n',
        );
        expect(serializeMarkdown(createMarkdown({}, 'Текст'), [])).toBe('Текст');
    });
});

describe('разбор frontmatter', () => {
    it.each([
        ['пустой frontmatter', '---\n---\nтело', '', 'тело'],
        ['без закрывающего разделителя — всё тело', '---\nid: 1\n', null, '---\nid: 1\n'],
        ['--- не в первой строке', 'текст\n---\nid: 1\n---\n', null, 'текст\n---\nid: 1\n---\n'],
        ['закрывающий разделитель в конце файла', '---\nid: 1\n---', 'id: 1\n', ''],
        ['пробелы после разделителя', '---  \nid: 1\n--- \nтело', 'id: 1\n', 'тело'],
    ])('%s', (_name, text, yaml, body) => {
        const parts = splitMarkdown(text);
        expect(parts.yaml).toBe(yaml);
        expect(parts.body).toBe(body);
        expect(parts.head + parts.body).toBe(text);
    });

    it('joinMarkdown дописывает перевод строки после YAML', () => {
        expect(joinMarkdown({ bom: true, eol: '\r\n', yaml: 'a: 1', body: 'x' })).toBe(
            '\uFEFF---\r\na: 1\r\n---\r\nx',
        );
        expect(joinMarkdown({ bom: false, eol: '\n', yaml: null, body: 'x' })).toBe('x');
    });

    it('даты остаются строками', () => {
        const file = parse('---\ncreated: 2026-10-20T09:14:00Z\ndue: 2026-11-15\n---\n');
        expect(file.data).toEqual({ created: '2026-10-20T09:14:00Z', due: '2026-11-15' });
    });

    it('ошибка YAML — с номером строки файла', () => {
        const result = parseMarkdown('---\nid: TASK-1\ntitle: [не закрыт\n---\n');
        expect(result.success).toBe(false);
        expect(!result.success && result.issues[0]?.line).toBeGreaterThanOrEqual(3);
    });

    it('повтор ключа — ошибка', () => {
        expect(parseMarkdown('---\nid: a\nid: b\n---\n').success).toBe(false);
    });

    it('frontmatter не объект — ошибка', () => {
        expect(parseMarkdown('---\n- a\n- b\n---\n').success).toBe(false);
    });
});
