import { describe, expect, it } from 'vitest';

import { frameworkLabel, priorityScore, workspacePrioritization } from '../../src';

describe('балл приоритета', () => {
    it('RICE: reach × impact × confidence ÷ effort, значения от ИИ — тоже', () => {
        const rice = { framework: 'rice' };
        expect(
            priorityScore(
                { reach: 400, impact: 2, confidence: { value: 0.8, source: 'ai' }, effort: 5 },
                rice,
            ),
        ).toBeCloseTo(128);
        expect(priorityScore({ reach: 400, impact: 2, confidence: 1 }, rice)).toBeNull();
        expect(priorityScore({ reach: 1, impact: 1, confidence: 1, effort: 0 }, rice)).toBeNull();
        expect(priorityScore({ reach: 'x', impact: 1, confidence: 1, effort: 1 }, rice)).toBeNull();
        expect(priorityScore(undefined, rice)).toBeNull();
        expect(priorityScore([1], rice)).toBeNull();
    });

    it('ICE и WSJF; custom — до P-26 без балла', () => {
        expect(priorityScore({ impact: 3, confidence: 0.5, ease: 4 }, { framework: 'ice' })).toBe(
            6,
        );
        const wsjf = { business_value: 8, time_criticality: 5, risk_reduction: 2, job_size: 3 };
        expect(priorityScore(wsjf, { framework: 'wsjf' })).toBe(5);
        expect(priorityScore({ ...wsjf, job_size: 0 }, { framework: 'wsjf' })).toBeNull();
        expect(priorityScore({ a: 1 }, { framework: 'custom', formula: 'a' })).toBeNull();
    });

    it('фреймворк из workspace.yml', () => {
        expect(workspacePrioritization(null)).toEqual({ framework: 'rice' });
        expect(workspacePrioritization('prioritization: 5')).toEqual({ framework: 'rice' });
        expect(workspacePrioritization('prioritization: { fields: {} }')).toEqual({
            framework: 'rice',
        });
        expect(workspacePrioritization('prioritization: { framework: ice }')).toEqual({
            framework: 'ice',
        });
        expect(
            workspacePrioritization('prioritization: { framework: custom, formula: "a * b" }'),
        ).toEqual({ framework: 'custom', formula: 'a * b' });
        expect(frameworkLabel({ framework: 'rice' })).toBe('RICE');
        expect(frameworkLabel({ framework: 'custom' })).toBe('своя формула');
    });
});
