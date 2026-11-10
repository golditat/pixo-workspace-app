import { describe, expect, it } from 'vitest';

import {
    buildTaskSchema,
    createTaskSchema,
    scoreNumber,
    TASK_FIELD_ORDER,
    taskSchema,
} from '../../src';
import { task, withFields, workspace } from './examples';

const wsTask = createTaskSchema(workspace);

function messages(result: {
    success: boolean;
    error?: { issues: { message: string }[] };
}): string[] {
    return result.error?.issues.map((i) => i.message) ?? [];
}

describe('задача: форма', () => {
    it('принимает пример из ТЗ', () => {
        expect(taskSchema.safeParse(task).success).toBe(true);
        expect(wsTask.safeParse(task).success).toBe(true);
    });

    it('принимает черновик с id: null и автора-агента', () => {
        expect(
            taskSchema.safeParse(withFields(task, { id: null, created_by: 'agent:triage' }))
                .success,
        ).toBe(true);
    });

    it('черновик ссылается на другие черновики через draft:<ulid> (P-34)', () => {
        const ref = 'draft:01JBV4Q8R6KX2M9T3W5Y7Z0A1C';
        const draft = withFields(task, {
            id: null,
            parent: 'TASK-0100',
            blocked_by: ['TASK-0139', ref],
            related: [ref],
        });
        expect(wsTask.safeParse(draft).success).toBe(true);
        const numbered = wsTask.safeParse(withFields(draft, { id: 'TASK-0200' }));
        expect(numbered.success).toBe(false);
        expect(messages(numbered).join(' ')).toContain('только в черновике');
        expect(wsTask.safeParse(withFields(draft, { blocked_by: ['draft:нет'] })).success).toBe(
            false,
        );
    });

    it('сохраняет неизвестные поля', () => {
        const result = taskSchema.safeParse(withFields(task, { story: 'ПРОД-1' }));
        expect(result.success && result.data.story).toBe('ПРОД-1');
    });

    it('принимает все необязательные поля', () => {
        const full = withFields(task, {
            parent: 'TASK-0100',
            due: '2026-11-15',
            related: ['TASK-0001', 'TASK-10000'],
            duplicate_of: 'TASK-0099',
            tags: ['выплаты', 'sbp-2'],
            pin: { rank: 1, reason: 'Обещали клиенту к релизу' },
            epic: 'TASK-0050',
        });
        expect(wsTask.safeParse(full).success).toBe(true);
    });

    it.each([
        ['id без четырёх цифр', { id: 'TASK-42' }],
        ['id с другим префиксом', { id: 'BUG-0142' }],
        ['нет id', { id: undefined }],
        ['короткий заголовок', { title: 'Ок' }],
        ['длинный заголовок', { title: 'а'.repeat(161) }],
        ['тип с пробелом', { type: 'new feature' }],
        ['кривой логин исполнителя', { assignee: 'иван петров' }],
        ['эпик в другом формате', { epic: 'epic-7' }],
        ['оценка меньше 0.5', { estimate: 0.25 }],
        ['оценка больше 40', { estimate: 41 }],
        ['дата срока не ISO', { due: '15.11.2026' }],
        ['дата-время не в UTC', { created: '2026-10-20T12:14:00+03:00' }],
        ['дата вместо даты-времени', { updated: '2026-10-29' }],
        ['нет created_by', { created_by: undefined }],
        ['агент без имени', { created_by: 'agent:' }],
        ['тег в верхнем регистре', { tags: ['SBP'] }],
        ['тег с пробелом', { tags: ['две части'] }],
        ['повтор тега', { tags: ['sbp', 'sbp'] }],
        ['повтор блокера', { blocked_by: ['TASK-0139', 'TASK-0139'] }],
        ['блокирует сам себя', { blocked_by: ['TASK-0142'] }],
        ['родитель — сама задача', { parent: 'TASK-0142' }],
        ['дубль самой себя', { duplicate_of: 'TASK-0142' }],
        ['закрепление без причины', { pin: { rank: 1, reason: '  ' } }],
        ['ранг закрепления 0', { pin: { rank: 0, reason: 'Срочно' } }],
        ['оценка ИИ с другим источником', { score: { reach: { value: 1, source: 'human' } } }],
        ['спринт с путём', { sprint: 'sprints/2026-S22' }],
    ])('отклоняет: %s', (_name, patch) => {
        expect(taskSchema.safeParse(withFields(task, patch)).success).toBe(false);
    });
});

describe('задача: правила workspace.yml', () => {
    it.each([
        ['тип не из types', { type: 'epic' }, 'type'],
        ['статус не из statuses', { status: 'archived' }, 'status'],
        ['критерий не из prioritization.fields', { score: { wow: 1 } }, 'wow'],
        ['значение не из enum', { score: { impact: 4 } }, 'Влияние'],
        ['значение меньше min', { score: { effort: { value: 0.1, source: 'ai' } } }, 'Усилия'],
    ])('отклоняет: %s', (_name, patch, text) => {
        const result = wsTask.safeParse(withFields(task, patch));
        expect(result.success).toBe(false);
        expect(messages(result).join(' ')).toContain(text);
    });

    it('проверяет max и префикс пространства', () => {
        const schema = buildTaskSchema({
            prefix: 'PX',
            scoreFields: { ease: { label: 'Лёгкость', min: 1, max: 10 } },
        });
        const base = withFields(task, {
            id: 'PX-0001',
            blocked_by: undefined,
            score: { ease: 10 },
        });
        expect(schema.safeParse(base).success).toBe(true);
        expect(schema.safeParse(withFields(base, { score: { ease: 11 } })).success).toBe(false);
        expect(schema.safeParse(withFields(base, { id: 'TASK-0001' })).success).toBe(false);
    });

    it('без prioritization принимает любые критерии', () => {
        const { prioritization: _p, ...rest } = workspace;
        expect(
            createTaskSchema(rest).safeParse(withFields(task, { score: { wow: 1 } })).success,
        ).toBe(true);
    });
});

describe('задача: служебное', () => {
    it('порядок полей совпадает с таблицей ТЗ', () => {
        expect(TASK_FIELD_ORDER[0]).toBe('id');
        // Таблица ТЗ кончается на created_by; external_id добавлен импортом (P-18) после неё.
        expect(TASK_FIELD_ORDER.slice(-2)).toEqual(['created_by', 'external_id']);
        expect(new Set(TASK_FIELD_ORDER).size).toBe(TASK_FIELD_ORDER.length);
        expect(Object.keys(taskSchema.shape)).toEqual([...TASK_FIELD_ORDER]);
    });

    it('external_id — непустая строка до 100 символов', () => {
        const base = {
            id: 'TASK-0001',
            title: 'Задача',
            type: 'feature',
            status: 'todo',
            created: '2026-11-04T10:00:00Z',
            updated: '2026-11-04T10:00:00Z',
            created_by: 'margarita-p',
        };
        expect(taskSchema.safeParse({ ...base, external_id: 'PIXO-123' }).success).toBe(true);
        expect(taskSchema.safeParse({ ...base, external_id: ' ' }).success).toBe(false);
        expect(taskSchema.safeParse({ ...base, external_id: 'x'.repeat(101) }).success).toBe(false);
    });

    it('scoreNumber достаёт число из обеих форм', () => {
        expect(scoreNumber(2)).toBe(2);
        expect(scoreNumber({ value: 0.8, source: 'ai' })).toBe(0.8);
    });
});
