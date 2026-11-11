import { describe, expect, it } from 'vitest';

import { dataFormatFor, docTitle, fieldOrderFor, parseDataFile, TASK_FIELD_ORDER } from '../../src';

describe('файлы по пути', () => {
    it('формат по расширению', () => {
        expect(dataFormatFor('docs/a.artifact.html')).toBe('artifact');
        expect(dataFormatFor('docs/a.md')).toBe('markdown');
        expect(dataFormatFor('workspace.yml')).toBe('yaml');
        expect(dataFormatFor('x.yaml')).toBe('yaml');
        expect(dataFormatFor('logo.png')).toBeNull();
        expect(parseDataFile('logo.png', '').success).toBe(false);
    });

    it('ошибки разбора доходят до вызывающего', () => {
        expect(parseDataFile('a.md', '---\na: [\n---\n').success).toBe(false);
        expect(parseDataFile('a.yml', 'a: [\n').success).toBe(false);
        expect(parseDataFile('a.artifact.html', '').success).toBe(false);
    });

    it('порядок полей по пути', () => {
        expect(fieldOrderFor('tasks/TASK-0001.md')).toBe(TASK_FIELD_ORDER);
        expect(fieldOrderFor('workspace.yml')[0]).toBe('version');
        expect(fieldOrderFor('templates/bug.md')).toEqual([]);
        expect(fieldOrderFor('docs/a.artifact.html')).toEqual([]);
    });
});

describe('заголовок документа', () => {
    it.each([
        ['из title', { title: '  Спецификация ' }, '# Другое', 'Спецификация'],
        [
            'из первого # ',
            {},
            'текст\n## Раздел\n# Выплаты через СБП ##\n# Второй',
            'Выплаты через СБП',
        ],
        [
            '# в блоке кода не считается',
            {},
            '```bash\n# комментарий\n```\n# Настоящий',
            'Настоящий',
        ],
        ['вложенные ограждения', {}, '````\n```\n# нет\n```\n````\n', 'sbp-spec'],
        ['иначе имя файла', { title: '' }, 'просто текст', 'sbp-spec'],
    ])('%s', (_name, data, body, title) => {
        expect(docTitle('docs/payouts/sbp-spec.md', { data, body })).toBe(title);
    });
});
