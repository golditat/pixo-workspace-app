import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import {
    assembleSprint,
    buildBacklog,
    closeSprint,
    createSprint,
    localDate,
    nextSprintId,
    planningSprint,
    prioritizationConfig,
    readFrontmatter,
    sprintList,
    sprintLoad,
    sprintSchema,
    sprintSettings,
    sprintTasks,
    startSprint,
    workspaceStatuses,
} from '../../src';
import { parseMarkdown } from '../../src/format/markdown';

const DEMO = join(__dirname, '../../../../fixtures/workspace-demo');

function readDir(dir: string): Map<string, string> {
    const files = new Map<string, string>();
    for (const entry of readdirSync(join(DEMO, dir), { recursive: true, withFileTypes: true })) {
        if (!entry.isFile()) continue;
        const full = join(entry.parentPath, entry.name);
        files.set(full.slice(DEMO.length + 1).replaceAll('\\', '/'), readFileSync(full, 'utf8'));
    }
    return files;
}

const yml = readFileSync(join(DEMO, 'workspace.yml'), 'utf8');
const statuses = workspaceStatuses(yml);
const demo = new Map([...readDir('tasks'), ...readDir('sprints')]);
const NOW = Date.parse('2026-11-12T15:00:00Z');

function valid(text: string): boolean {
    const parsed = parseMarkdown(text);
    return parsed.success && sprintSchema.safeParse(parsed.file.data).success;
}

describe('спринты', () => {
    it('список по дате начала и состав спринта', () => {
        expect(sprintList(demo).map((s) => [s.id, s.status, s.capacity])).toEqual([
            ['2026-S20', 'closed', 20],
            ['2026-S21', 'closed', 20],
            ['2026-S22', 'active', 20],
            ['2026-S23', 'planned', null],
        ]);
        const tasks = sprintTasks(demo, '2026-S22', statuses);
        expect(tasks.map((t) => t.label)).toEqual([
            'TASK-0131',
            'TASK-0133',
            'TASK-0136',
            'TASK-0139',
            'TASK-0142',
            'TASK-0144',
            'TASK-0147',
            'TASK-0151',
            'TASK-0158',
            'TASK-0161',
        ]);
        expect(tasks.filter((t) => t.done).map((t) => t.label)).toEqual([
            'TASK-0131',
            'TASK-0133',
            'TASK-0136',
        ]);
        expect(sprintList(new Map([['sprints/x.md', 'без frontmatter']]))).toEqual([]);
    });

    it('номер следующего спринта', () => {
        expect(nextSprintId(['2026-S22', '2026-S23', 'черновик'], '2026-11-27')).toBe('2026-S24');
        expect(nextSprintId(['2026-S52'], '2027-01-04')).toBe('2027-S01');
        expect(nextSprintId([], '2026-11-09')).toBe('2026-S01');
    });

    it('создание: после последнего спринта, длина и ёмкость из workspace.yml, цель', () => {
        const sprint = createSprint(demo, {
            lengthDays: 14,
            capacity: 20,
            goal: '  Акты в PDF  ',
            today: '2026-11-09',
        });
        expect(sprint).toMatchObject({
            id: '2026-S24',
            path: 'sprints/2026-S24.md',
            start: '2026-11-27',
            end: '2026-12-10',
        });
        expect(sprint.text).toBe(
            '---\nid: 2026-S24\nstart: 2026-11-27\nend: 2026-12-10\ngoal: Акты в PDF\ncapacity_sp: 20\nstatus: planned\n---\n## Цели\n\n1. Акты в PDF\n',
        );
        expect(valid(sprint.text)).toBe(true);
        // Пусто или прошлое — с сегодняшнего дня; без цели и ёмкости.
        const first = createSprint(new Map(), {
            lengthDays: 7,
            capacity: null,
            goal: '',
            today: '2026-11-09',
        });
        expect(first).toMatchObject({ id: '2026-S01', start: '2026-11-09', end: '2026-11-15' });
        expect(readFrontmatter(first.text)?.data).toEqual({
            id: '2026-S01',
            start: '2026-11-09',
            end: '2026-11-15',
            status: 'planned',
        });
        expect(valid(first.text)).toBe(true);
        // Файл с таким именем уже есть — следующий номер.
        const taken = createSprint(new Map([['sprints/2026-S01.md', 'битый']]), {
            lengthDays: 14,
            capacity: 20,
            goal: '',
            today: '2026-11-09',
        });
        expect(taken.id).toBe('2026-S02');
    });

    it('старт: активный спринт один', () => {
        expect(startSprint(demo, '2026-S23')).toEqual({
            error: 'Уже идёт спринт 2026-S22 — сначала закройте его',
        });
        expect(startSprint(demo, '2026-S22')).toEqual({
            error: 'Спринт 2026-S22 уже начат или закрыт',
        });
        expect(startSprint(demo, 'нет')).toEqual({ error: 'Нет спринта нет' });
        const without = new Map([...demo].filter(([p]) => p !== 'sprints/2026-S22.md'));
        const result = startSprint(without, '2026-S23');
        expect('changes' in result && result.changes.get('sprints/2026-S23.md')).toContain(
            'status: active',
        );
    });

    it('нагрузка и предупреждение о превышении ёмкости', () => {
        expect(sprintLoad(demo, '2026-S22', statuses, 20)).toEqual({
            planned: 19,
            capacity: 20,
            over: false,
            warning: null,
        });
        expect(sprintLoad(demo, '2026-S22', statuses, 15).warning).toBe(
            'Спринт 2026-S22: 19 из 15 SP — больше ёмкости',
        );
        expect(sprintLoad(demo, '2026-S22', statuses, null).over).toBe(false);
    });

    it('сборка из бэклога: задачам выше границы ставится sprint', () => {
        const config = prioritizationConfig(yml);
        const target = { id: '2026-S23', capacity: 6 };
        const texts = new Map([...demo].filter(([p]) => p !== 'sprints/2026-S22.md'));
        expect(
            planningSprint(
                new Map([...texts].filter(([p]) => p.startsWith('sprints/'))),
                config.capacity,
            ),
        ).toEqual({ id: '2026-S23', capacity: 20 });
        const backlog = buildBacklog(texts, { statuses, config, sprint: target });
        // Задачи S22 в расчёт S23 не входят.
        const inside = backlog.rows.filter((r) => r.fit === 'in').map((r) => r.label);
        expect(inside).toEqual(['TASK-0155', 'TASK-0160']);
        expect(backlog.rows.find((r) => r.label === 'TASK-0139')?.fit).toBeNull();
        expect(backlog.sprint).toEqual({ id: '2026-S23', capacity: 6, used: 4, boundary: 7 });
        const paths = backlog.rows.filter((r) => r.fit === 'in').map((r) => r.path);
        const changes = assembleSprint(texts, [...paths, 'tasks/нет.md'], '2026-S23', NOW);
        expect([...changes.keys()]).toEqual(['tasks/TASK-0155.md', 'tasks/TASK-0160.md']);
        expect(readFrontmatter(changes.get('tasks/TASK-0155.md') as string)?.data).toMatchObject({
            sprint: '2026-S23',
            updated: '2026-11-12T15:00:00Z',
        });
        // Уже в спринте — без изменений.
        expect(assembleSprint(demo, ['tasks/TASK-0139.md'], '2026-S22').size).toBe(0);
    });

    it('закрытие: перенос незавершённых в следующий спринт и итоги в теле', () => {
        const result = closeSprint(demo, '2026-S22', {
            statuses,
            moveTo: '2026-S23',
            capacity: 20,
            now: NOW,
        });
        if ('error' in result) throw new Error(result.error);
        expect(result.done.map((t) => t.label)).toEqual(['TASK-0131', 'TASK-0133', 'TASK-0136']);
        expect(result.moved).toHaveLength(7);
        const sprint = result.changes.get('sprints/2026-S22.md') as string;
        expect(readFrontmatter(sprint)?.data.status).toBe('closed');
        expect(valid(sprint)).toBe(true);
        expect(sprint).toContain(
            '3. Обновить шифрование до аудита 15 ноября.\n\n## Итоги\n\nСделано 0 SP из 20',
        );
        expect(sprint).not.toContain('Заполняется после закрытия');
        expect(sprint.match(/## Итоги/g)).toHaveLength(1);
        expect(sprint).toContain('Сделано 0 SP из 20, перенесено 19 SP в 2026-S23.');
        expect(sprint).toContain('### Сделано\n\n- TASK-0131 Импорт задач из старого трекера\n');
        expect(sprint).toContain(
            '### Перенесено в 2026-S23\n\n- TASK-0139 Проверка реквизитов исполнителя — 3 SP\n',
        );
        expect(sprint.endsWith('Ошибка округления копеек в акте\n')).toBe(true);
        const moved = readFrontmatter(result.changes.get('tasks/TASK-0142.md') as string)?.data;
        expect(moved).toMatchObject({ sprint: '2026-S23', updated: '2026-11-12T15:00:00Z' });
        expect(result.changes.has('tasks/TASK-0131.md')).toBe(false);
    });

    it('закрытие: в бэклог — поле sprint убирается; CRLF и пустой спринт', () => {
        const texts = new Map([
            [
                'sprints/S1.md',
                '---\r\nid: S1\r\nstart: 2026-11-01\r\nend: 2026-11-14\r\nstatus: active\r\n---\r\n',
            ],
            [
                'tasks/TASK-0001.md',
                '---\nid: TASK-0001\ntitle: Дробная\ntype: feature\nstatus: done\nsprint: S1\nestimate: 0.5\ncreated: 2026-11-01T10:00:00Z\nupdated: 2026-11-01T10:00:00Z\ncreated_by: margarita-p\n---\n',
            ],
            [
                'tasks/TASK-0002.md',
                '---\nid: TASK-0002\ntitle: Висит\ntype: feature\nstatus: todo\nsprint: S1\ncreated: 2026-11-01T10:00:00Z\nupdated: 2026-11-01T10:00:00Z\ncreated_by: margarita-p\n---\n',
            ],
        ]);
        const result = closeSprint(texts, 'S1', {
            statuses,
            moveTo: null,
            capacity: null,
            now: NOW,
        });
        if ('error' in result) throw new Error(result.error);
        const sprint = result.changes.get('sprints/S1.md') as string;
        expect(sprint).toBe(
            [
                '---',
                'id: S1',
                'start: 2026-11-01',
                'end: 2026-11-14',
                'status: closed',
                '---',
                '',
                '## Итоги',
                '',
                'Сделано 0,5 SP, перенесено 0 SP в бэклог.',
                '',
                '### Сделано',
                '',
                '- TASK-0001 Дробная — 0,5 SP',
                '',
                '### Перенесено в бэклог',
                '',
                '- TASK-0002 Висит',
                '',
            ].join('\r\n'),
        );
        expect(
            readFrontmatter(result.changes.get('tasks/TASK-0002.md') as string)?.data.sprint,
        ).toBeUndefined();
        const empty = closeSprint(
            new Map([['sprints/S2.md', '---\nid: S2\nstatus: planned\n---\n']]),
            'S2',
            {
                statuses,
                moveTo: null,
                capacity: 10,
            },
        );
        expect('changes' in empty && empty.changes.get('sprints/S2.md')).toContain(
            'Сделано 0 SP из 10, перенесено 0 SP в бэклог.\n\n### Сделано\n\nНичего.\n',
        );
    });

    it('закрытие: текст людей в «Итогах» и следующий раздел остаются', () => {
        const texts = new Map([
            [
                'sprints/S3.md',
                '---\nid: S3\nstatus: active\n---\n## Итоги\n\nРетро в пятницу.\n\n## Риски\n\nНет.\n',
            ],
        ]);
        const result = closeSprint(texts, 'S3', { statuses, moveTo: null, capacity: null });
        if ('error' in result) throw new Error(result.error);
        expect(result.changes.get('sprints/S3.md')).toBe(
            '---\nid: S3\nstatus: closed\n---\n## Итоги\n\nСделано 0 SP, перенесено 0 SP в бэклог.\n\n### Сделано\n\nНичего.\n\n### Перенесено в бэклог\n\nНичего.\n\nРетро в пятницу.\n\n## Риски\n\nНет.\n',
        );
    });

    it('закрытие: ошибки', () => {
        const opts = { statuses, moveTo: null, capacity: 20 };
        expect(closeSprint(demo, '2026-S20', opts)).toEqual({
            error: 'Спринт 2026-S20 уже закрыт',
        });
        expect(closeSprint(demo, 'нет', opts)).toEqual({ error: 'Нет спринта нет' });
        expect(closeSprint(demo, '2026-S22', { ...opts, moveTo: '2026-S22' })).toEqual({
            error: 'Нельзя перенести задачи в тот же спринт',
        });
    });

    it('местная дата', () => {
        expect(localDate(new Date(2026, 10, 9, 23, 30).getTime())).toBe('2026-11-09');
    });
});

describe('настройки спринтов', () => {
    it('длина и ёмкость из workspace.yml; нет — 14 дней без ёмкости', () => {
        expect(sprintSettings(yml)).toEqual({ lengthDays: 14, capacity: 20 });
        expect(sprintSettings(null)).toEqual({ lengthDays: 14, capacity: null });
        expect(sprintSettings('sprints: { length_days: 0, capacity_sp: -1 }')).toEqual({
            lengthDays: 14,
            capacity: null,
        });
        expect(sprintSettings('sprints: { length_days: 7.4 }').lengthDays).toBe(7);
    });
});
