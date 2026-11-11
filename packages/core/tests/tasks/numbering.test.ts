import { describe, expect, it } from 'vitest';

import {
    checkFileData,
    createDraftTask,
    draftUlid,
    formatTaskId,
    nextTaskNumber,
    parseMarkdown,
    planDraftNumbering,
    taskLabel,
    taskNumber,
    taskPrefixOf,
    ulid,
    ULID_PATTERN,
} from '../../src';

describe('ULID', () => {
    it('26 символов Crockford, сортируется по времени', () => {
        const a = ulid(Date.UTC(2026, 10, 4, 9), () => 0.1);
        const b = ulid(Date.UTC(2026, 10, 4, 10), () => 0.9);
        expect(a).toMatch(ULID_PATTERN);
        expect(b).toMatch(ULID_PATTERN);
        expect(a < b).toBe(true);
        expect(ulid(0, () => 0)).toBe('0'.repeat(26));
        expect(ulid()).toMatch(ULID_PATTERN);
    });
});

describe('номера задач', () => {
    it('номер из пути, формат, следующий свободный', () => {
        expect(taskNumber('tasks/TASK-0142.md')).toBe(142);
        expect(taskNumber('tasks/TASK-10000.md')).toBe(10000);
        expect(taskNumber('tasks/PX-0001.md', 'PX')).toBe(1);
        expect(taskNumber('tasks/PX-0001.md')).toBeNull();
        expect(taskNumber('tasks/_drafts/x.md')).toBeNull();
        expect(formatTaskId(7)).toBe('TASK-0007');
        expect(formatTaskId(12345, 'PX')).toBe('PX-12345');
        expect(nextTaskNumber(['tasks/TASK-0142.md', 'tasks/TASK-0009.md', 'docs/a.md'])).toBe(143);
        expect(nextTaskNumber([])).toBe(1);
    });

    it('черновик: ULID из пути и подпись «Новая»', () => {
        expect(draftUlid('tasks/_drafts/01JBV4Q8R6KX2M9T3W5Y7Z0A1C.md')).toBe(
            '01JBV4Q8R6KX2M9T3W5Y7Z0A1C',
        );
        expect(draftUlid('tasks/_drafts/not-ulid.md')).toBeNull();
        expect(draftUlid('tasks/TASK-0001.md')).toBeNull();
        expect(draftUlid('tasks/_drafts/01JBV4Q8R6KX2M9T3W5Y7Z0A1C.txt')).toBeNull();
        expect(taskLabel(null)).toBe('Новая');
        expect(taskLabel('')).toBe('Новая');
        expect(taskLabel('TASK-0142')).toBe('TASK-0142');
    });

    it('префикс из workspace.yml', () => {
        expect(taskPrefixOf(null)).toBe('TASK');
        expect(taskPrefixOf('version: 1\ntask_prefix: PX\n')).toBe('PX');
        expect(taskPrefixOf('task_prefix: px\n')).toBe('TASK');
        expect(taskPrefixOf('a: [')).toBe('TASK');
    });

    it('новый черновик проходит схему', () => {
        const draft = createDraftTask(
            {
                title: 'Повторная отправка выплаты',
                type: 'feature',
                status: 'backlog',
                createdBy: 'alexey-k',
                fields: { tags: ['выплаты'] },
                body: 'Текст.\n',
            },
            Date.UTC(2026, 10, 4, 9, 30),
            () => 0.25,
        );
        expect(draft.path).toBe(`tasks/_drafts/${draft.ulid}.md`);
        const parsed = parseMarkdown(draft.text);
        if (!parsed.success) throw new Error('не разобрался');
        expect(parsed.file.data).toMatchObject({
            id: null,
            created: '2026-11-04T09:30:00Z',
            tags: ['выплаты'],
        });
        expect(checkFileData(draft.path, parsed.file.data)).toMatchObject({ success: true });
        expect(
            createDraftTask({ title: 'Без тела', type: 'bug', status: 'todo', createdBy: 'a' })
                .text,
        ).toContain('id: null');
    });
});

describe('план нумерации черновиков', () => {
    const early = createDraftTask(
        { title: 'Первый', type: 'feature', status: 'backlog', createdBy: 'a' },
        1_000,
        () => 0.1,
    );
    const late = createDraftTask(
        { title: 'Второй', type: 'feature', status: 'backlog', createdBy: 'a' },
        2_000,
        () => 0.1,
    );

    it('по времени создания, со следующего свободного номера, ссылки переписаны', () => {
        const files = new Map([
            ['tasks/TASK-0163.md', '---\nid: TASK-0163\n---\n'],
            [late.path, `${late.text}См. [[draft:${early.ulid}]].\n`],
            [early.path, early.text],
            ['docs/a.md', `Задачи: [[draft:${early.ulid}]], [[draft:${late.ulid}#Раздел]].\n`],
            ['logo.png', ''],
        ]);
        const plan = planDraftNumbering(files);
        expect(plan.map((p) => [p.draft, p.id, p.path])).toEqual([
            [early.path, 'TASK-0164', 'tasks/TASK-0164.md'],
            [late.path, 'TASK-0165', 'tasks/TASK-0165.md'],
        ]);
        expect(plan[0]?.text).toContain('id: TASK-0164');
        expect(plan[0]?.rewrites['docs/a.md']).toBe(
            `Задачи: [[TASK-0164]], [[draft:${late.ulid}#Раздел]].\n`,
        );
        // Нумеруемый черновик переписывается целиком на своём шаге.
        expect(plan[0]?.rewrites).not.toHaveProperty(late.path);
        expect(plan[1]?.text).toContain('См. [[TASK-0164]].');
        expect(plan[1]?.rewrites['docs/a.md']).toBe(
            'Задачи: [[TASK-0164]], [[TASK-0165#Раздел]].\n',
        );
    });

    it('ссылки draft: в полях черновиков — на номера, в обе стороны', () => {
        const parent = createDraftTask(
            {
                title: 'Подзадача А',
                type: 'feature',
                status: 'backlog',
                createdBy: 'agent:decomposition',
                fields: { parent: 'TASK-0142', related: [`draft:${late.ulid}`] },
            },
            500,
            () => 0.2,
        );
        const child = {
            path: late.path,
            text: late.text.replace(
                'status: backlog\n',
                `status: backlog\nparent: TASK-0142\nblocked_by: [TASK-0150, draft:${parent.ulid}]\n`,
            ),
        };
        const plan = planDraftNumbering(
            new Map([
                ['tasks/TASK-0163.md', '---\nid: TASK-0163\n---\n'],
                [parent.path, parent.text],
                [child.path, child.text],
            ]),
        );
        expect(plan.map((p) => p.id)).toEqual(['TASK-0164', 'TASK-0165']);
        expect(plan[0]?.text).toContain('related: [TASK-0165]');
        expect(plan[1]?.text).toContain('blocked_by: [TASK-0150, TASK-0164]');
        expect(plan[1]?.text).toContain('parent: TASK-0142');
        for (const step of plan) {
            const parsed = parseMarkdown(step.text);
            expect(parsed.success && checkFileData(step.path, parsed.file.data)).toMatchObject({
                success: true,
            });
        }
    });

    it('битый черновик пропускается, его номер не занимается повторно', () => {
        const broken = 'tasks/_drafts/01JBV4Q8R6KX2M9T3W5Y7Z0A1C.md';
        const plan = planDraftNumbering(
            new Map([
                [broken, '---\na: [\n---\n'],
                [late.path, late.text],
            ]),
            'PX',
        );
        expect(plan.map((p) => p.id)).toEqual(['PX-0001']);
    });
});
