import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import {
    checkFileData,
    memberOptions,
    nextTaskNumber,
    parseCsv,
    parseYaml,
    planImport,
    suggestMapping,
    type Workspace,
    workspaceStatuses,
} from '@pixo/core';
import { describe, expect, it } from 'vitest';

import { checkWorkspace, DEMO_DIR, readWorkspace } from '../src';

const CSV = readFileSync(join(import.meta.dirname, '..', 'import', 'jira-pixo.csv'), 'utf8');

function demo() {
    const files = readWorkspace(DEMO_DIR);
    const yml = files.get('workspace.yml') ?? '';
    const parsed = parseYaml(yml);
    const check = checkFileData('workspace.yml', parsed.success ? parsed.file.data : null);
    if (!check.success) throw new Error('workspace.yml демо не проходит схему');
    return {
        files,
        workspace: check.data as Workspace,
        statuses: workspaceStatuses(yml),
        members: memberOptions(files.get('access.yml') ?? null),
        sprints: [...files.keys()]
            .filter((p) => /^sprints\/[^/]+\.md$/.test(p))
            .map((p) => p.slice('sprints/'.length, -3)),
    };
}

describe('импорт выгрузки Jira (P-18)', () => {
    it('критерий: выгрузка трекера Pixo переносится без ручных правок', () => {
        const { files, workspace, statuses, members, sprints } = demo();
        const table = parseCsv(CSV);
        const mapping = suggestMapping(table, {
            statuses,
            types: workspace.types,
            members,
            sprints,
            offsetMinutes: 180,
        });
        // Подсказки сопоставления закрывают всё: каждый человек, статус и спринт нашёл пару.
        expect(Object.values(mapping.users).every((login) => login !== null)).toBe(true);
        expect(Object.values(mapping.sprints).every((sprint) => sprint !== null)).toBe(true);

        const plan = planImport(table, mapping, {
            workspace,
            prefix: workspace.task_prefix,
            firstNumber: nextTaskNumber(files.keys(), workspace.task_prefix),
            importer: 'margarita-p',
            now: Date.parse('2026-11-04T12:00:00Z'),
        });
        expect(plan.errors).toEqual([]);
        expect(plan.tasks).toHaveLength(12);
        expect(plan.tasks.map((t) => t.id)[0]).toBe('TASK-0164');
        // Предупреждения — только об автоматически исправленном.
        expect(plan.warnings.map((w) => w.message)).toEqual([
            'название длиннее 160 символов — сокращено, полное — в описании',
        ]);

        const merged = new Map(files);
        for (const file of [...plan.tasks, ...plan.comments]) merged.set(file.path, file.text);
        expect(checkWorkspace(merged)).toEqual([]);

        const sbp = plan.tasks.find((t) => t.key === 'PIXO-102')?.text ?? '';
        expect(sbp).toContain('external_id: PIXO-102');
        expect(sbp).toContain('epic: TASK-0164');
        expect(sbp).toContain('sprint: 2026-S22');
        expect(sbp).toContain('blocked_by: [TASK-0166]');
        expect(sbp).toContain('related: [TASK-0167]');
        expect(sbp).toContain('created: 2026-10-03T06:14:00Z');
        expect(sbp).toContain('## Что делаем');
        expect(sbp).toContain('- комиссия **13 %** или **15 %**');
        expect(sbp).toContain('[спека](https://example.com/spec)');
        const sub = plan.tasks.find((t) => t.key === 'PIXO-106')?.text ?? '';
        expect(sub).toContain('parent: TASK-0168');
        expect(plan.comments.map((c) => c.path)).toEqual([
            'comments/TASK-0165/20261028T134000Z-maria-smirnova.md',
            'comments/TASK-0165/20261029T080500Z-ivan-petrov.md',
            'comments/TASK-0168/20261010T063000Z-alexey-k.md',
        ]);
        expect(plan.comments[1]?.text).toContain('Согласен; беру интервалы оттуда.');
    });
});
