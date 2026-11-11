import { DEFAULT_STATUSES } from '@pixo/core';
import { DEMO_DIR, generateLargeWorkspace, readWorkspace } from '@pixo/fixtures';
import { beforeAll, describe, expect, it } from 'vitest';

import { fragmentFile, fuzzyScore, kindOf, SearchIndex, snippet, stem, tokenize } from '../src';

const options = { me: 'margarita-p', statuses: DEFAULT_STATUSES };
const demo = readWorkspace(DEMO_DIR);
const index = new SearchIndex();
index.build(demo);

const paths = (q: string) =>
    index.search(q, options).groups.flatMap((g) => g.hits.map((h) => h.path));

describe('морфология', () => {
    it('русский и английский стеммер, ё, числа', () => {
        expect(stem('выплатами')).toBe(stem('выплата'));
        expect(stem('Ёлка')).toBe(stem('елка'));
        expect(stem('payouts')).toBe(stem('payout'));
        expect(stem('2026')).toBe('2026');
        expect(stem('ок')).toBe('ок');
        expect(tokenize('Выплаты и выплатами, payouts!')).toEqual([
            stem('выплаты'),
            'и',
            stem('payouts'),
        ]);
    });
});

describe('фрагменты', () => {
    it('документ — по разделам с номерами строк, задача — один фрагмент с комментариями', () => {
        const doc = fragmentFile(
            'docs/a.md',
            '---\ntitle: Документ\n---\nВступление\n\n## Раздел\nТекст раздела\n```\n# не заголовок\n```\n### Пусто\n',
        );
        expect(doc.map((f) => [f.heading, f.line, f.text])).toEqual([
            ['', 4, 'Вступление'],
            ['Раздел', 7, 'Текст раздела\n```\n# не заголовок\n```'],
            ['Пусто', 12, ''],
        ]);
        expect(doc[0]?.title).toBe('Документ');
        const long = Array.from({ length: 30 }, (_, i) => `Абзац ${i} ${'слово '.repeat(10)}`).join(
            '\n\n',
        );
        const parts = fragmentFile('docs/b.md', `# Длинный\n${long}`);
        expect(parts.length).toBeGreaterThan(2);
        expect(parts.every((f) => f.text.length <= 800)).toBe(true);
        const huge = fragmentFile('docs/c.md', 'слово '.repeat(400));
        expect(huge.length).toBeGreaterThan(1);
        const task = fragmentFile(
            'tasks/TASK-0001.md',
            '---\nid: TASK-0001\ntitle: Задача\n---\nТело\n',
            ['Коммент'],
        );
        expect(task).toHaveLength(1);
        expect(task[0]).toMatchObject({
            title: 'TASK-0001 · Задача',
            text: 'Задача\n\nТело\n\nКоммент',
        });
        expect(fragmentFile('sprints/S1.md', '')[0]?.title).toBe('S1');
        expect(fragmentFile('README.txt', 'x')).toEqual([]);
        expect(kindOf('comments/TASK-1/a.md')).toBeNull();
        expect(kindOf('tasks/index.md')).toBeNull();
        expect(kindOf('templates/adr.md')).toBe('template');
    });
});

describe('нечёткий поиск по названию', () => {
    it('точное > с начала > с начала слова > подстрока > буквы по порядку', () => {
        const scores = [
            'СБП',
            'СБП — спецификация',
            'Выплаты по СБП',
            'асбп',
            'Спецификация банка платежей',
        ].map((t) => fuzzyScore('сбп', t));
        expect(scores[0]).toBe(1000);
        expect((scores[1] ?? 0) > (scores[2] ?? 0)).toBe(true);
        expect((scores[2] ?? 0) > (scores[3] ?? 0)).toBe(true);
        expect((scores[3] ?? 0) > (scores[4] ?? 0)).toBe(true);
        expect(fuzzyScore('сбпспец', 'СБП — спецификация')).not.toBeNull();
        expect(fuzzyScore('xyz', 'СБП')).toBeNull();
        expect(fuzzyScore('абвгде', 'а-б-в-г-д-е')).toBeNull();
        expect(fuzzyScore('  ', 'x')).toBeNull();
    });
});

describe('поиск по workspace-demo', () => {
    it('Ctrl K: сначала названия и номера, потом содержимое по группам', () => {
        const result = index.search('сбп', options);
        expect(result.titles[0]?.title).toMatch(/СБП/);
        expect(result.groups.map((g) => g.label)).toContain('Документы');
        expect(result.groups.map((g) => g.label)).toContain('Задачи');
        expect(index.search('TASK-0142', options).titles[0]?.title).toBe(
            'TASK-0142 · Выплаты исполнителям через СБП',
        );
        expect(index.size).toBeGreaterThan(30);
    });

    it('морфология в названиях: «выплатами» → «Выплаты»', () => {
        expect(index.search('выплатами', options).titles.map((t) => t.title)).toContain('Выплаты');
        expect(index.search('платежи xyz', options).titles).toEqual([]);
    });

    it('морфология: другая форма слова находит документ', () => {
        expect(paths('выплатами')).toContain('docs/payouts/sbp-spec.md');
        const hit = index.search('комиссией', options).groups.flatMap((g) => g.hits)[0];
        expect(hit?.snippet.match.toLowerCase()).toMatch(/^комисси/);
    });

    it('комментарии ищутся в своей задаче', () => {
        expect(paths('интервалы')).toContain('tasks/TASK-0142.md');
    });

    it('фильтры как в списке задач; ошибки фильтра', () => {
        const result = index.search('status:in-progress выплаты', options);
        const all = [
            ...result.titles.map((t) => t.path),
            ...result.groups.flatMap((g) => g.hits.map((h) => h.path)),
        ];
        expect(all.length).toBeGreaterThan(0);
        expect(
            all.every(
                (p) =>
                    p === 'tasks/TASK-0142.md' ||
                    p === 'tasks/TASK-0158.md' ||
                    p === 'tasks/TASK-0161.md',
            ),
        ).toBe(true);
        expect(index.search('assignee:@me', options).titles.map((t) => t.path)).toEqual([
            'tasks/TASK-0131.md',
            'tasks/TASK-0136.md',
            'tasks/TASK-0144.md',
        ]);
        expect(index.search('statu:x сбп', options).errors[0]?.message).toBe(
            'Неизвестное поле «statu»',
        );
        expect(index.search('', options)).toMatchObject({ titles: [], groups: [] });
    });

    it('инкрементально: новый, изменённый, удалённый файл и комментарий', () => {
        const local = new SearchIndex();
        local.build(demo);
        local.update(new Map([['docs/new.md', '# Новый документ\nПро квазичастицы.']]));
        expect(local.search('квазичастицы', options).groups[0]?.hits[0]?.path).toBe('docs/new.md');
        local.update(new Map([['docs/new.md', '# Новый документ\nПро бозоны.']]));
        expect(local.search('квазичастицы', options).groups).toEqual([]);
        local.update(
            new Map([
                ['docs/new.md', null],
                ['workspace.yml', 'x'],
            ]),
        );
        expect(local.search('бозоны', options).groups).toEqual([]);
        local.update(
            new Map([
                [
                    'comments/TASK-0147/20261104T120000Z-a.md',
                    '---\nauthor: a\ncreated: 2026-11-04T12:00:00Z\n---\nПро фотоны.\n',
                ],
            ]),
        );
        expect(local.search('фотоны', options).groups[0]?.hits[0]?.path).toBe('tasks/TASK-0147.md');
        local.update(
            new Map([
                ['comments/НЕТ/x.md', 'x'],
                ['comments/docs/a/x.md', 'y'],
            ]),
        );
    });

    it('кусок текста вокруг совпадения', () => {
        const stems = new Set([stem('выплата')]);
        const long = `${'а '.repeat(50)}Выплата тут ${'б '.repeat(50)}`;
        expect(snippet(long, stems)).toMatchObject({ match: 'Выплата' });
        expect(snippet(long, stems).before.startsWith('…')).toBe(true);
        expect(snippet(long, stems).after.endsWith('…')).toBe(true);
        expect(snippet('ничего', stems)).toEqual({ before: '', match: '', after: 'ничего' });
    });
});

describe('скорость', () => {
    const large = new SearchIndex();
    beforeAll(() => {
        large.build(generateLargeWorkspace({ files: 10_000 }));
    }, 120_000);

    it('критерий: поиск по 10 000 файлов быстрее 200 мс', () => {
        const queries = [
            'выплата',
            'сбп комиссия',
            'TASK-0420',
            'status:in-progress акт',
            'интеграция банка',
            'спецификация',
        ];
        large.search('прогрев', options);
        // Процессорное время поиска: соседние тесты под нагрузкой не раздувают замер, как часы.
        // Лучший из трёх — без пауз сборщика мусора.
        const times = queries.map((q) =>
            Math.min(
                ...[1, 2, 3].map(() => {
                    const started = process.cpuUsage();
                    large.search(q, options);
                    const spent = process.cpuUsage(started);
                    return (spent.user + spent.system) / 1000;
                }),
            ),
        );
        console.log(`Поиск по 10 000 файлов: ${times.map((t) => Math.round(t)).join(', ')} мс`);
        expect(Math.max(...times)).toBeLessThan(200);
        expect(large.size).toBeGreaterThan(5000);
    });
});
