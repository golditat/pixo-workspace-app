import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import {
    buildBacklog,
    draftChanges,
    draftSize,
    draftTexts,
    draftValue,
    draftWorkspace,
    EMPTY_DRAFT,
    matrixAxes,
    matrixMove,
    matrixPoints,
    planningSprint,
    positionShifts,
    prioritizationConfig,
    readFrontmatter,
    setSprintCapacity,
    snapValue,
    stepValue,
    workspaceStatuses,
} from '../../src';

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
const config = prioritizationConfig(yml);
const texts = new Map([...readDir('tasks'), ...readDir('sprints')]);
const NOW = Date.parse('2026-11-09T10:00:00Z');

function backlog(t: ReadonlyMap<string, string>, c = config, capacity: number | null = null) {
    const sprint = planningSprint(
        new Map([...t].filter(([p]) => p.startsWith('sprints/'))),
        c.capacity,
    );
    return buildBacklog(t, {
        statuses,
        config: c,
        sprint: sprint && { ...sprint, capacity: capacity ?? sprint.capacity },
    });
}

describe('матрица «Ценность × усилия»', () => {
    const axes = matrixAxes(config)!;

    it('оси RICE и WSJF; у ICE и своей формулы матрицы нет', () => {
        expect(axes.x.id).toBe('effort');
        expect(axes.y.label).toBe('Охват × Влияние');
        expect(axes.adjust.id).toBe('impact');
        const wsjf = matrixAxes(
            prioritizationConfig('prioritization: { framework: wsjf, fields: {} }'),
        );
        expect(wsjf?.x.id).toBe('job_size');
        expect(wsjf?.y).toMatchObject({
            op: 'sum',
            label: 'Ценность + Срочность + Снижение рисков',
        });
        expect(
            matrixAxes(prioritizationConfig('prioritization: { framework: ice, fields: {} }')),
        ).toBeNull();
        expect(
            matrixAxes(
                prioritizationConfig(
                    'prioritization:\n  framework: custom\n  formula: a\n  fields:\n    a: { label: А }\n',
                ),
            ),
        ).toBeNull();
    });

    it('точки — задачи со всеми критериями матрицы', () => {
        const points = matrixPoints(backlog(texts).rows, axes);
        expect(points.map((p) => [p.label, p.x, p.y, p.ai])).toEqual([
            ['TASK-0139', 3, 400, false],
            ['TASK-0142', 5, 800, true],
            ['TASK-0151', 4, 500, false],
            ['TASK-0147', 4, 360, false],
            ['TASK-0155', 2, 120, false],
            ['TASK-0160', 2, 90, false],
            ['TASK-0163', 3, 60, true],
        ]);
    });

    it('перетаскивание: усилия — по шагу 0,5, влияние — ближайшее из перечисления', () => {
        const point = matrixPoints(backlog(texts).rows, axes).find((p) => p.label === 'TASK-0139')!;
        // Охват 400, ценность 1150 → влияние 2,875 → ближайшее допустимое 3.
        expect(matrixMove(point, axes, { x: 1.3, y: 1150 })).toEqual({ effort: 1.5, impact: 3 });
        expect(matrixMove(point, axes, { x: 3.1, y: 410 })).toEqual({});
        expect(matrixMove(point, axes, { x: 0.1, y: 10 })).toEqual({ effort: 0.5, impact: 0.25 });
        expect(
            matrixMove({ ...point, values: { ...point.values, reach: 0 } }, axes, { x: 3, y: 5 }),
        ).toEqual({});
        const wsjf = matrixAxes(
            prioritizationConfig('prioritization: { framework: wsjf, fields: {} }'),
        )!;
        const p = {
            ...point,
            values: { job_size: 3, business_value: 2, time_criticality: 5, risk_reduction: 1 },
        };
        expect(matrixMove(p, wsjf, { x: 7, y: 20 })).toEqual({ job_size: 8, business_value: 13 });
    });

    it('округление и шаг клавиатурой', () => {
        const [reach, impact, , effort] = config.columns;
        expect(snapValue(impact!, 1.6)).toBe(2);
        expect(snapValue(effort!, 0.2)).toBe(0.5);
        expect(snapValue(reach!, 123.4)).toBe(123);
        expect(snapValue({ id: 'x', label: 'X', max: 5, percent: false }, 9)).toBe(5);
        expect(stepValue(impact!, 1, 1)).toBe(2);
        expect(stepValue(impact!, 1, -1)).toBe(0.5);
        expect(stepValue(impact!, 3, 1)).toBe(3);
        expect(stepValue(impact!, 0.25, -1)).toBe(0.25);
        expect(stepValue(impact!, 1.5, 1)).toBe(2);
        expect(stepValue(impact!, 9, -1)).toBe(2);
        expect(stepValue(effort!, 3, 1)).toBe(3.5);
        expect(stepValue(effort!, 0.5, -1)).toBe(0.5);
        expect(stepValue(reach!, 400, -1)).toBe(399);
    });
});

describe('«Что если»', () => {
    it('черновик оценок двигает очередь, сдвиги — стрелками, файлы не меняются', () => {
        const base = backlog(texts);
        let draft = draftValue(EMPTY_DRAFT, 'tasks/TASK-0160.md', 'reach', 2000);
        draft = draftValue(draft, 'tasks/TASK-0160.md', 'confidence', 1);
        expect(draftSize(draft)).toBe(1);
        const virtual = draftTexts(texts, draft, NOW);
        expect(virtual.get('tasks/TASK-0139.md')).toBe(texts.get('tasks/TASK-0139.md'));
        const next = backlog(virtual);
        expect(next.rows[1]?.label).toBe('TASK-0160');
        const shifts = positionShifts(base, next);
        expect(shifts.get('tasks/TASK-0160.md')).toBe(5);
        expect(shifts.get('tasks/TASK-0139.md')).toBe(-1);
        expect(shifts.has('tasks/TASK-0158.md')).toBe(false);
        // Задача 0160 теперь в границе спринта, 0147 вытеснена.
        expect(next.rows.find((r) => r.label === 'TASK-0147')?.fit).toBe('over');
    });

    it('ёмкость и формула в черновике', () => {
        const draft = { ...EMPTY_DRAFT, capacity: 30, framework: 'wsjf' as const };
        expect(draftSize(draft)).toBe(2);
        expect(backlog(texts, config, 30).sprint?.used).toBe(26);
        const wsjf = prioritizationConfig(draftWorkspace(yml, draft));
        expect(wsjf.framework).toBe('wsjf');
        expect(draftWorkspace(yml, EMPTY_DRAFT)).toBe(yml);
        expect(draftWorkspace(null, draft)).toBeNull();
    });

    it('«Применить» — правки задач, workspace.yml и спринта одним набором', () => {
        let draft = draftValue(EMPTY_DRAFT, 'tasks/TASK-0160.md', 'reach', 2000);
        draft = draftValue(draft, 'tasks/TASK-0163.md', 'reach', null);
        draft = draftValue(draft, 'tasks/нет.md', 'reach', 1);
        draft = { ...draft, capacity: 25, framework: 'wsjf' };
        const changes = draftChanges(texts, draft, {
            workspaceYml: yml,
            sprintPath: 'sprints/2026-S22.md',
            now: NOW,
        });
        expect([...changes.keys()]).toEqual([
            'tasks/TASK-0160.md',
            'tasks/TASK-0163.md',
            'workspace.yml',
            'sprints/2026-S22.md',
        ]);
        expect(readFrontmatter(changes.get('tasks/TASK-0160.md')!)?.data.score).toMatchObject({
            reach: 2000,
        });
        expect(readFrontmatter(changes.get('tasks/TASK-0163.md')!)?.data.score).not.toHaveProperty(
            'reach',
        );
        expect(changes.get('sprints/2026-S22.md')).toContain('capacity_sp: 25\n');
        expect(changes.get('workspace.yml')).toContain('framework: wsjf');
        // Ничего не изменилось — пусто; без файла спринта ёмкость не пишется.
        expect(draftChanges(texts, EMPTY_DRAFT, { workspaceYml: yml, sprintPath: null }).size).toBe(
            0,
        );
        expect(
            draftChanges(
                texts,
                { ...EMPTY_DRAFT, capacity: 20 },
                { workspaceYml: yml, sprintPath: 'sprints/2026-S22.md' },
            ).size,
        ).toBe(0);
        expect(
            draftChanges(
                texts,
                { ...EMPTY_DRAFT, capacity: 20, framework: 'rice' },
                { workspaceYml: null, sprintPath: 'sprints/нет.md' },
            ).size,
        ).toBe(0);
    });

    it('ёмкость в файле спринта', () => {
        const text = '---\nid: S1\nstatus: planned\n---\n';
        expect(setSprintCapacity(text, 12)).toBe(
            '---\nid: S1\ncapacity_sp: 12\nstatus: planned\n---\n',
        );
        expect(setSprintCapacity(text, 0)).toBe(text);
        expect(setSprintCapacity('не спринт', 5)).toBe('не спринт');
    });
});
