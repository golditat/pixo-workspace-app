import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import {
    answerQuery,
    ARTIFACT_CSP,
    ARTIFACT_MAX_ROWS,
    artifactData,
    type ArtifactMeta,
    checkArtifactHtml,
    sandboxDocument,
    setArtifactState,
} from '../../src';

const DEMO = join(__dirname, '../../../../fixtures/workspace-demo');
const calculator = readFileSync(join(DEMO, 'docs/payouts/payout-calculator.artifact.html'), 'utf8');

const meta: ArtifactMeta = {
    title: 'Доска',
    kind: 'dashboard',
    data: ['tasks'],
    created_by: 'ivan-petrov',
};

const task = (id: string, extra: string) =>
    `---\nid: ${id}\ntitle: Задача ${id}\ntype: feature\n${extra}created: 2026-11-01T10:00:00Z\nupdated: 2026-11-01T10:00:00Z\ncreated_by: a\n---\nТело.\n`;

describe('песочница артефакта', () => {
    it('CSP и мост — первыми в <head>, до скриптов артефакта', () => {
        const doc = sandboxDocument(calculator);
        const head = doc.indexOf('<head>');
        expect(doc.indexOf('Content-Security-Policy')).toBeGreaterThan(head);
        expect(doc.indexOf('Content-Security-Policy')).toBeLessThan(doc.indexOf('artifact-meta'));
        expect(doc).toContain(`content="${ARTIFACT_CSP}"`);
        expect(doc.indexOf('window.workspace')).toBeLessThan(doc.indexOf('const amount'));
        expect(ARTIFACT_CSP).toContain("default-src 'none'");
        expect(sandboxDocument('<html><body>x</body></html>')).toMatch(
            /^<html><head><meta http-equiv="Content-Security-Policy"/,
        );
        expect(sandboxDocument('<p>x</p>')).toMatch(/^<head><meta/);
    });

    it('тестовый артефакт безопасности проходит схему (иначе e2e его не запустит)', () => {
        const check = readFileSync(
            join(__dirname, '../../../../fixtures/artifacts/sandbox-check.artifact.html'),
            'utf8',
        );
        expect(checkArtifactHtml(check)).toMatchObject({
            success: true,
            meta: { data: ['tasks'] },
        });
    });

    it('данные: задачи и спринты, без .aiignore и черновиков', () => {
        const data = artifactData(
            new Map([
                ['tasks/TASK-0002.md', task('TASK-0002', 'status: todo\n')],
                ['tasks/TASK-0001.md', task('TASK-0001', 'status: done\ntags: [акт]\n')],
                ['tasks/_drafts/01JBV4Q8R6KX2M9T3W5Y7Z0A1C.md', task('null', '')],
                ['sprints/S1.md', '---\nid: S1\nstatus: active\n---\n'],
                ['finance/sprints/x.md', '---\nid: X\n---\n'],
                ['docs/a.md', '# A'],
            ]),
            (path) => path === 'tasks/TASK-0002.md',
        );
        expect(data.tasks.map((t) => t.id)).toEqual(['TASK-0001']);
        expect(data.tasks[0]).toMatchObject({ path: 'tasks/TASK-0001.md', tags: ['акт'] });
        expect(data.sprints).toEqual([{ id: 'S1', status: 'active', path: 'sprints/S1.md' }]);
    });

    it('мост: заявленная сущность, фильтр, поля; незаявленная — отказ; лимит 2 000', () => {
        const data = artifactData(
            new Map([
                ['tasks/TASK-0001.md', task('TASK-0001', 'status: done\ntags: [акт, сбп]\n')],
                ['tasks/TASK-0002.md', task('TASK-0002', 'status: todo\n')],
                ['sprints/S1.md', '---\nid: S1\nstatus: active\n---\n'],
            ]),
        );
        expect(
            answerQuery(
                {
                    type: 'ws.query',
                    id: 'q1',
                    entity: 'tasks',
                    where: { status: ['todo', 'done'], tags: 'сбп' },
                    fields: ['id', 'nope'],
                },
                meta,
                data,
            ),
        ).toEqual({ type: 'ws.result', id: 'q1', rows: [{ id: 'TASK-0001' }] });
        expect(answerQuery({ type: 'ws.query', id: 2, entity: 'sprints' }, meta, data)).toEqual({
            type: 'ws.error',
            id: '2',
            message: 'Сущность sprints не заявлена в artifact-meta.data',
        });
        expect(
            answerQuery({ type: 'ws.query', id: 'x', entity: 'users' }, meta, data),
        ).toMatchObject({
            type: 'ws.error',
            message: 'Неизвестная сущность: users',
        });
        expect(
            answerQuery(
                { type: 'ws.query', id: 'x', entity: 'tasks' },
                { ...meta, data: undefined },
                data,
            ),
        ).toMatchObject({ type: 'ws.error' });
        expect(answerQuery({ type: 'ws.other' }, meta, data)).toBeNull();
        expect(answerQuery('строка', meta, data)).toBeNull();
        const many = {
            tasks: Array.from({ length: 2500 }, (_, i) => ({ id: `T-${i}` })),
            sprints: [],
        };
        const big = answerQuery({ type: 'ws.query', id: 'b', entity: 'tasks' }, meta, many);
        expect(big?.type === 'ws.result' && big.rows.length).toBe(ARTIFACT_MAX_ROWS);
        expect(big).toMatchObject({ truncated: true });
    });

    it('состояние: вставка после artifact-meta, замена, экранирование, предел размера', () => {
        const once = setArtifactState(calculator, { amount: 1000, note: '</script><b>' });
        expect(once).not.toBeNull();
        const check = checkArtifactHtml(once!);
        expect(check).toMatchObject({
            success: true,
            state: { amount: 1000, note: '</script><b>' },
        });
        expect(once).not.toContain('"</script>');
        const twice = setArtifactState(once!, { amount: 2 });
        expect(checkArtifactHtml(twice!)).toMatchObject({ success: true, state: { amount: 2 } });
        expect(twice!.match(/id="artifact-state"/g)).toHaveLength(1);
        expect(setArtifactState(calculator, 'x'.repeat(600 * 1024))).toBeNull();
        expect(setArtifactState(calculator, undefined)).toBeNull();
        const noMeta = setArtifactState('<html><head></head><body></body></html>', 1);
        expect(noMeta).toContain(
            '<script type="application/json" id="artifact-state">\n1\n</script>\n</head>',
        );
        expect(setArtifactState('<p>x</p>', 1)).toMatch(/^<script type="application\/json"/);
    });
});
