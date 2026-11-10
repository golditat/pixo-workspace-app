import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import {
    buildBacklog,
    DEFAULT_STATUSES,
    formatScore,
    formatScoreValue,
    formulaText,
    parseScoreInput,
    planningSprint,
    prioritizationConfig,
    readFrontmatter,
    setScoreValue,
    setTaskPin,
    switchFramework,
    workspaceSchema,
    workspaceStatuses,
} from '../../src';
import { parseYaml } from '../../src/format/yaml';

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
const NOW = Date.parse('2026-11-09T10:00:00Z');

function task(id: string, extra = ''): string {
    return `---\nid: ${id}\ntitle: Задача ${id}\ntype: feature\nstatus: todo\n${extra}created: 2026-11-01T10:00:00Z\nupdated: 2026-11-01T10:00:00Z\ncreated_by: margarita-p\n---\nТекст.\n`;
}

describe('бэклог', () => {
    it('workspace-demo — очередь, баллы и граница спринта как на макете', () => {
        const config = prioritizationConfig(yml);
        const backlog = buildBacklog(readDir('tasks'), {
            statuses: workspaceStatuses(yml),
            config,
            sprint: planningSprint(readDir('sprints'), config.capacity),
        });
        expect(
            backlog.rows
                .slice(0, 8)
                .map((r) => [
                    r.position,
                    r.label,
                    r.score === null ? '—' : formatScore(r.score),
                    r.estimate,
                    r.fit,
                ]),
        ).toEqual([
            [null, 'TASK-0158', '—', 3, 'in'],
            [1, 'TASK-0139', '133', 3, 'in'],
            [2, 'TASK-0142', '128', 5, 'in'],
            [3, 'TASK-0151', '100', 4, 'in'],
            [4, 'TASK-0147', '90', 4, 'in'],
            [5, 'TASK-0155', '48', 2, 'over'],
            [6, 'TASK-0160', '23', 2, 'over'],
            [7, 'TASK-0163', '10', 3, 'over'],
        ]);
        expect(backlog.sprint).toEqual({ id: '2026-S22', capacity: 20, used: 19, boundary: 5 });
        expect(backlog.rows[0]?.pin).toEqual({ rank: 1, reason: 'Срок аудита 15 ноября' });
        expect(backlog.rows[2]?.after).toBe('TASK-0139');
        expect(backlog.rows[2]?.values.confidence).toEqual({ value: 0.8, ai: true });
        expect(backlog.rows[2]?.values.reach).toEqual({ value: 400, ai: false });
        expect(backlog.rows[0]?.values.reach).toBeNull();
        // Закрытые (done) и дубликаты в бэклог не попадают.
        const labels = backlog.rows.map((r) => r.label);
        expect(labels).not.toContain('TASK-0159');
        expect(labels).not.toContain('TASK-0162');
        expect(backlog.warnings).toEqual([]);
    });

    it('поднятый блокер подписан; без спринта границы нет; повтор ID — первый файл', () => {
        const texts = new Map([
            [
                'tasks/TASK-0001.md',
                task(
                    'TASK-0001',
                    'blocked_by: [TASK-0002]\nscore:\n  reach: 100\n  impact: 1\n  confidence: 1\n  effort: 1\n',
                ),
            ],
            ['tasks/TASK-0002.md', task('TASK-0002', 'estimate: 3\n')],
            ['tasks/copy/TASK-0002.md', task('TASK-0002')],
            ['tasks/TASK-0003.md', '---\nбитый: [\n---\n'],
        ]);
        const backlog = buildBacklog(texts, {
            statuses: DEFAULT_STATUSES,
            config: prioritizationConfig(yml),
            sprint: null,
        });
        expect(backlog.rows.map((r) => [r.label, r.raisedBy, r.after, r.fit])).toEqual([
            ['TASK-0002', 'TASK-0001', null, null],
            ['TASK-0001', null, 'TASK-0002', null],
        ]);
        expect(backlog.sprint).toBeNull();
        const noCapacity = buildBacklog(texts, {
            statuses: DEFAULT_STATUSES,
            config: prioritizationConfig(yml),
            sprint: { id: 'S1', capacity: null },
        });
        expect(noCapacity.sprint).toBeNull();
    });

    it('черновик, заблокированный другим черновиком (draft:<ulid>), — после него', () => {
        const a = '01JBV4Q8R6KX2M9T3W5Y7Z0A1C';
        const b = '01JBV4Q8R6KX2M9T3W5Y7Z0A1D';
        const draft = (ulid: string, extra: string) =>
            [`tasks/_drafts/${ulid}.md`, task('null', extra)] as const;
        const texts = new Map([
            draft(a, 'estimate: 2\n'),
            draft(
                b,
                `blocked_by: [draft:${a}]\nscore:\n  reach: 100\n  impact: 1\n  confidence: 1\n  effort: 1\n`,
            ),
        ]);
        const backlog = buildBacklog(texts, {
            statuses: DEFAULT_STATUSES,
            config: prioritizationConfig(yml),
            sprint: null,
        });
        expect(backlog.rows.map((r) => r.path)).toEqual([
            `tasks/_drafts/${a}.md`,
            `tasks/_drafts/${b}.md`,
        ]);
        expect(backlog.rows[0]?.raisedBy).toBe(`tasks/_drafts/${b}.md`);
    });

    it('спринт для границы: активный, иначе ближайший запланированный', () => {
        const sprint = (id: string, status: string, extra = '') =>
            `---\nid: ${id}\nstart: ${id}\nend: ${id}\n${extra}status: ${status}\n---\n`;
        expect(
            planningSprint(
                new Map([
                    ['sprints/2026-12.md', sprint('2026-12', 'planned')],
                    ['sprints/2026-11.md', sprint('2026-11', 'planned', 'capacity_sp: 12\n')],
                    ['sprints/2026-10.md', sprint('2026-10', 'closed')],
                    ['sprints/bad.md', 'нет frontmatter'],
                ]),
                20,
            ),
        ).toEqual({ id: '2026-11', capacity: 12 });
        expect(
            planningSprint(new Map([['sprints/x.md', '---\nstatus: active\n---\n']]), null),
        ).toEqual({ id: 'x', capacity: null });
        expect(planningSprint(new Map(), 20)).toBeNull();
    });
});

describe('настройки приоритизации', () => {
    it('колонки, подписи, проценты и ёмкость из workspace.yml', () => {
        const config = prioritizationConfig(yml);
        expect(config.framework).toBe('rice');
        expect(config.capacity).toBe(20);
        expect(config.columns.map((c) => [c.id, c.label, c.percent])).toEqual([
            ['reach', 'Охват', false],
            ['impact', 'Влияние', false],
            ['confidence', 'Уверенность', true],
            ['effort', 'Усилия', false],
        ]);
        expect(formulaText(config)).toBe('Охват × Влияние × Уверенность ÷ Усилия');
    });

    it('нет раздела — RICE с подписями по умолчанию; WSJF, ICE и своя формула', () => {
        const none = prioritizationConfig(null);
        expect(none.columns.map((c) => c.label)).toEqual([
            'Охват',
            'Влияние',
            'Уверенность',
            'Усилия',
        ]);
        expect(none.capacity).toBeNull();
        const wsjf = prioritizationConfig('prioritization:\n  framework: wsjf\n  fields: {}\n');
        expect(formulaText(wsjf)).toBe('(Ценность + Срочность + Снижение рисков) ÷ Размер работы');
        const ice = prioritizationConfig('prioritization: { framework: ice, fields: {} }');
        expect(formulaText(ice)).toBe('Влияние × Уверенность × Лёгкость');
        const custom = prioritizationConfig(
            [
                'prioritization:',
                '  framework: custom',
                '  formula: "(value + time-crit) * conf / size"',
                '  fields:',
                '    value: { label: Ценность }',
                '    time-crit: { label: Срочность }',
                '    conf: { label: Доля, max: 1, min: 0 }',
                '    size: { label: Размер, enum: [1, 2, 3] }',
                'sprints: { length_days: 14, capacity_sp: 0 }',
                '',
            ].join('\n'),
        );
        expect(custom.columns.map((c) => [c.id, c.percent])).toEqual([
            ['value', false],
            ['time-crit', false],
            ['conf', true],
            ['size', false],
        ]);
        expect(custom.columns[3]?.enum).toEqual([1, 2, 3]);
        expect(formulaText(custom)).toBe('(Ценность + Срочность) × Доля ÷ Размер');
        expect(custom.capacity).toBeNull();
        const broken = prioritizationConfig(
            'prioritization: { framework: custom, formula: "a +", fields: { a: { label: А } } }',
        );
        expect(broken.columns).toEqual([]);
        expect(formulaText(broken)).toBe('a +');
        expect(prioritizationConfig('prioritization: { framework: moscow }').framework).toBe(
            'rice',
        );
    });

    it('смена фреймворка: framework и недостающие критерии, прежние остаются', () => {
        const next = switchFramework(yml, 'wsjf');
        expect(next).not.toBeNull();
        const data = parseYaml(next as string);
        expect(data.success && workspaceSchema.safeParse(data.file.data).success).toBe(true);
        const config = prioritizationConfig(next);
        expect(config.framework).toBe('wsjf');
        expect(config.fields.map((f) => f.id)).toEqual([
            'reach',
            'impact',
            'confidence',
            'effort',
            'business_value',
            'time_criticality',
            'risk_reduction',
            'job_size',
        ]);
        // Остальной файл не тронут.
        expect(next?.split('prioritization:')[0]).toBe(yml.split('prioritization:')[0]);
        const back = switchFramework(next as string, 'rice');
        expect(prioritizationConfig(back).fields).toHaveLength(8);
        expect(switchFramework('a: [', 'ice')).toBeNull();
        expect(prioritizationConfig(switchFramework('name: X\n', 'ice')).framework).toBe('ice');
    });
});

describe('правка оценок', () => {
    const config = prioritizationConfig(yml);
    const [reach, impact, confidence] = config.columns;

    it('ввод в ячейку: проценты, запятая, перечисление и диапазон', () => {
        expect(parseScoreInput(confidence!, '80 %')).toEqual({ value: 0.8 });
        expect(parseScoreInput(confidence!, '80')).toEqual({ value: 0.8 });
        expect(parseScoreInput(confidence!, '0,8')).toEqual({ value: 0.8 });
        expect(parseScoreInput(confidence!, '70')).toEqual({
            error: 'Уверенность: допустимо одно из 50 %, 80 %, 100 %',
        });
        expect(parseScoreInput(impact!, '0,25')).toEqual({ value: 0.25 });
        expect(parseScoreInput(impact!, '4')).toEqual({
            error: 'Влияние: допустимо одно из 0.25, 0.5, 1, 2, 3',
        });
        expect(parseScoreInput(reach!, '1 200')).toEqual({ value: 1200 });
        expect(parseScoreInput(reach!, '-1')).toEqual({ error: 'Охват: не меньше 0' });
        expect(parseScoreInput(reach!, 'много')).toEqual({ error: 'Введите число' });
        expect(parseScoreInput(reach!, '')).toEqual({ error: 'Введите число' });
        const share = { id: 'p', label: 'Доля', min: 0, max: 1, percent: true };
        expect(parseScoreInput(share, '150 %')).toEqual({ error: 'Доля: не больше 1' });
    });

    it('показ значений и балла', () => {
        expect(formatScoreValue(confidence!, 0.8)).toBe('80 %');
        expect(formatScoreValue(impact!, 0.25)).toBe('0,25');
        expect(formatScoreValue(reach!, 400)).toBe('400');
        expect(formatScore(133.333)).toBe('133');
        expect(formatScore(4.75)).toBe('4,8');
        expect(formatScore(-12.4)).toBe('-12');
    });

    it('запись критерия: только score и updated; значение от ИИ становится человеческим', () => {
        const text = task(
            'TASK-0001',
            'score:\n  reach: 10\n  confidence: { value: 0.8, source: ai }\n',
        );
        const next = setScoreValue(text, 'confidence', 1, NOW);
        const data = readFrontmatter(next)?.data;
        expect(data?.score).toEqual({ reach: 10, confidence: 1 });
        expect(data?.updated).toBe('2026-11-09T10:00:00Z');
        expect(next.split('\n').filter((l, i) => l !== text.split('\n')[i])).toEqual([
            '  confidence: 1',
            'updated: 2026-11-09T10:00:00Z',
        ]);
        const added = readFrontmatter(setScoreValue(task('TASK-0002'), 'reach', 5, NOW))?.data;
        expect(added?.score).toEqual({ reach: 5 });
        const cleared = setScoreValue(
            setScoreValue(text, 'reach', null, NOW),
            'confidence',
            null,
            NOW,
        );
        expect(readFrontmatter(cleared)?.data.score).toBeUndefined();
        expect(setScoreValue('не задача', 'reach', 1)).toBe('не задача');
        expect(setScoreValue(text, 'reach', 10)).toBe(text);
    });

    it('закрепление с причиной и открепление', () => {
        const pinned = setTaskPin(task('TASK-0001'), { rank: 2, reason: '  аудит ' }, NOW);
        expect(readFrontmatter(pinned)?.data.pin).toEqual({ rank: 2, reason: 'аудит' });
        expect(setTaskPin(task('TASK-0001'), { rank: 1, reason: ' ' }, NOW)).toBe(
            task('TASK-0001'),
        );
        expect(readFrontmatter(setTaskPin(pinned, null, NOW))?.data.pin).toBeUndefined();
    });
});
