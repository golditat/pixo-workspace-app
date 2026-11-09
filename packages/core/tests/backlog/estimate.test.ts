import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import {
    aiValueCount,
    applyEstimates,
    buildEstimatePrompt,
    confirmAiValues,
    DEFAULT_STATUSES,
    estimateCandidates,
    estimateSchema,
    prioritizationConfig,
    readFrontmatter,
    similarClosed,
    workspaceStatuses,
} from '../../src';

const DEMO = join(__dirname, '../../../../fixtures/workspace-demo');
const yml = readFileSync(join(DEMO, 'workspace.yml'), 'utf8');
const config = prioritizationConfig(yml);
const NOW = Date.parse('2026-11-09T10:00:00Z');

function demoTasks(): Map<string, string> {
    const files = new Map<string, string>();
    for (const entry of readdirSync(join(DEMO, 'tasks'), {
        recursive: true,
        withFileTypes: true,
    })) {
        if (!entry.isFile()) continue;
        const full = join(entry.parentPath, entry.name);
        files.set(full.slice(DEMO.length + 1).replaceAll('\\', '/'), readFileSync(full, 'utf8'));
    }
    return files;
}

function task(id: string, title: string, extra = '', status = 'todo'): [string, string] {
    return [
        `tasks/${id}.md`,
        `---\nid: ${id}\ntitle: ${title}\ntype: feature\nstatus: ${status}\n${extra}created: 2026-11-01T10:00:00Z\nupdated: 2026-11-01T10:00:00Z\ncreated_by: margarita-p\n---\nОписание ${id}.\n`,
    ];
}

const FULL = 'score:\n  reach: 300\n  impact: 2\n  confidence: 0.8\n  effort: 3\n';

describe('оценки от ИИ', () => {
    it('кандидаты — открытые задачи с номером и недостающими критериями, по очереди', () => {
        const candidates = estimateCandidates(demoTasks(), {
            statuses: workspaceStatuses(yml),
            config,
        });
        expect(candidates.map((c) => [c.id, c.missing])).toEqual([
            ['TASK-0158', ['reach', 'impact', 'confidence']],
            ['TASK-0144', ['reach', 'impact', 'confidence', 'effort']],
            ['TASK-0161', ['reach', 'impact', 'confidence', 'effort']],
        ]);
        expect(candidates[0]?.body).toContain('');
        expect(
            estimateCandidates(demoTasks(), { statuses: workspaceStatuses(yml), config, limit: 1 }),
        ).toHaveLength(1);
    });

    it('похожие закрытые — по словам названия, только с полными оценками', () => {
        const texts = new Map([
            task('TASK-0001', 'Выплаты исполнителям по карте', FULL, 'done'),
            task('TASK-0002', 'Выплаты без оценок', '', 'done'),
            task('TASK-0003', 'Экспорт актов', FULL, 'done'),
            task('TASK-0004', 'Выплата исполнителю через СБП'),
            task('TASK-0005', 'Выплаты исполнителям в рублях', FULL, 'todo'),
        ]);
        const candidates = estimateCandidates(texts, { statuses: DEFAULT_STATUSES, config });
        expect(candidates.map((c) => c.id)).toEqual(['TASK-0004']);
        expect(similarClosed(texts, candidates, { statuses: DEFAULT_STATUSES, config })).toEqual([
            {
                id: 'TASK-0001',
                title: 'Выплаты исполнителям по карте',
                values: { reach: 300, impact: 2, confidence: 0.8, effort: 3 },
            },
        ]);
    });

    it('промпт: критерии, задачи, похожие, схема; свой шаблон команды', () => {
        const candidates = [
            {
                path: 'tasks/TASK-0004.md',
                id: 'TASK-0004',
                title: 'Выплата через СБП',
                missing: ['reach', 'confidence'],
                body: 'х'.repeat(2000),
            },
        ];
        const similar = [
            { id: 'TASK-0001', title: 'Выплаты по карте', values: { reach: 300, confidence: 0.8 } },
        ];
        const prompt = buildEstimatePrompt(null, { config, candidates, similar });
        expect(prompt).toContain('по формуле RICE');
        expect(prompt).toContain('- impact — Влияние: одно из 0.25, 0.5, 1, 2, 3');
        expect(prompt).toContain(
            '- confidence — Уверенность: одно из 0.5, 0.8, 1 (доли: 0.8 = 80 %)',
        );
        expect(prompt).toContain('- reach — Охват: от 0');
        expect(prompt).toContain(
            '### TASK-0004 — Выплата через СБП\nФайл: tasks/TASK-0004.md\nОценить: reach, confidence',
        );
        expect(prompt).toContain(`${'х'.repeat(1500)}…`);
        expect(prompt).toContain('- TASK-0001 — Выплаты по карте: reach 300, confidence 80 %');
        expect(prompt).toContain('"required":["estimates"]');
        expect(buildEstimatePrompt(null, { config, candidates: [], similar: [] })).toContain(
            '(нет закрытых задач с оценками)',
        );
        expect(
            buildEstimatePrompt('Свой: {{tasks}} {{unknown}}', {
                config,
                candidates: [{ ...candidates[0]!, body: '' }],
                similar: [],
            }),
        ).toBe(
            'Свой: ### TASK-0004 — Выплата через СБП\nФайл: tasks/TASK-0004.md\nОценить: reach, confidence\n\n(без описания) {{unknown}}',
        );
        const custom = prioritizationConfig(
            'prioritization:\n  framework: custom\n  formula: a\n  fields:\n    a: { label: А }\n',
        );
        expect(
            buildEstimatePrompt('{{framework}} {{fields}}', {
                config: custom,
                candidates: [],
                similar: [],
            }),
        ).toBe('своей формуле - a — А: число');
    });

    it('схема ответа: значения по критериям, перечисления — enum', () => {
        const schema = estimateSchema(config) as {
            properties: {
                estimates: { items: { properties: { values: { properties: object } } } };
            };
        };
        expect(schema.properties.estimates.items.properties.values.properties).toEqual({
            reach: { type: 'number' },
            impact: { type: 'number', enum: [0.25, 0.5, 1, 2, 3] },
            confidence: { type: 'number', enum: [0.5, 0.8, 1] },
            effort: { type: 'number' },
        });
    });

    it('запись ответа: только пустые критерии и допустимые значения, с source: ai', () => {
        const texts = new Map([
            task('TASK-0004', 'Выплата через СБП', 'score:\n  effort: 5\n'),
            task('TASK-0005', 'Экспорт'),
        ]);
        const candidates = estimateCandidates(texts, { statuses: DEFAULT_STATUSES, config });
        const result = applyEstimates(
            texts,
            {
                estimates: [
                    {
                        task: 'TASK-0004',
                        values: { reach: 400, impact: 2, confidence: 0.7, effort: 1, ease: 3 },
                        reason: ' Похожа на выплаты по карте. ',
                        similar: ['TASK-0001', 'мусор'],
                    },
                    { task: 'TASK-0099', values: { reach: 1 }, reason: 'x', similar: [] },
                    { task: 'TASK-0005', values: { reach: -5 }, reason: 'x' },
                ],
            },
            { config, candidates, now: NOW },
        );
        if ('error' in result) throw new Error(result.error);
        expect(result.applied).toEqual([
            {
                task: 'TASK-0004',
                path: 'tasks/TASK-0004.md',
                values: { reach: 400, impact: 2 },
                reason: 'Похожа на выплаты по карте.',
                similar: ['TASK-0001'],
            },
        ]);
        expect(result.rejected).toEqual([
            'TASK-0004: Уверенность 0.7 — допустимо одно из 0.5, 0.8, 1',
            'TASK-0004: effort — не запрашивали',
            'TASK-0004: ease — не запрашивали',
            'TASK-0099: не было в запросе',
            'TASK-0005: Охват -5 — не меньше 0',
        ]);
        const written = result.changes.get('tasks/TASK-0004.md') as string;
        expect(readFrontmatter(written)?.data.score).toEqual({
            effort: 5,
            reach: { value: 400, source: 'ai' },
            impact: { value: 2, source: 'ai' },
        });
        expect(written).toContain('reach: { value: 400, source: ai }');
        expect(result.changes.has('tasks/TASK-0005.md')).toBe(false);
        expect(applyEstimates(texts, { estimates: 'нет' }, { config, candidates })).toEqual({
            error: 'Ответ агента не по схеме',
        });
    });

    it('подтверждение снимает source: ai у всех значений; счётчик', () => {
        const texts = new Map([
            task('TASK-0001', 'А', 'score:\n  reach: { value: 60, source: ai }\n  impact: 1\n'),
            task('TASK-0002', 'Б', 'score:\n  reach: 10\n'),
            task('TASK-0003', 'В'),
            ['docs/x.md', '# не задача\n'],
        ]);
        expect(aiValueCount(texts)).toBe(1);
        const changes = confirmAiValues(texts, NOW);
        expect([...changes.keys()]).toEqual(['tasks/TASK-0001.md']);
        expect(readFrontmatter(changes.get('tasks/TASK-0001.md') as string)?.data.score).toEqual({
            reach: 60,
            impact: 1,
        });
        expect(aiValueCount(new Map([...texts, ...changes]))).toBe(0);
    });
});
