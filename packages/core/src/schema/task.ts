import { z } from 'zod';

import {
    authorSchema,
    DEFAULT_TASK_PREFIX,
    hasDuplicates,
    isoDateSchema,
    isoDateTimeSchema,
    loginSchema,
    slugSchema,
    tagSchema,
    taskIdSchema,
    taskRefSchema,
} from './primitives';
import type { ScoreField, Workspace } from './workspace';

/**
 * Порядок полей frontmatter задачи — как в таблице ТЗ. Сериализатор пишет поля в этом порядке,
 * неизвестные — после них.
 */
export const TASK_FIELD_ORDER = [
    'id',
    'title',
    'type',
    'status',
    'assignee',
    'epic',
    'parent',
    'sprint',
    'estimate',
    'due',
    'blocked_by',
    'related',
    'duplicate_of',
    'tags',
    'score',
    'pin',
    'created',
    'updated',
    'created_by',
    'external_id',
] as const;

/** Значение критерия оценки: число или `{ value, source: ai }` для предложенного ИИ. */
export const scoreValueSchema = z.union([
    z.number(),
    z.strictObject({ value: z.number(), source: z.literal('ai') }),
]);

export function scoreNumber(value: z.infer<typeof scoreValueSchema>): number {
    return typeof value === 'number' ? value : value.value;
}

/** Имя спринта = имя файла `sprints/<sprint>.md`. */
export const sprintNameSchema = z
    .string()
    .regex(/^[A-Za-z0-9][A-Za-z0-9._-]*$/, 'Имя спринта — имя файла без расширения');

export interface TaskSchemaOptions {
    prefix?: string;
    /** Допустимые типы; не задано — любой идентификатор. */
    types?: readonly string[];
    /** Допустимые статусы; не задано — любой идентификатор. */
    statuses?: readonly string[];
    /** Критерии оценки; не задано — любые ключи с числами. */
    scoreFields?: Readonly<Record<string, ScoreField>>;
}

function oneOf(values: readonly string[] | undefined, what: string) {
    if (!values) return slugSchema;
    return z.string().refine((value) => values.includes(value), {
        message: `${what}: ожидается одно из ${values.join(', ')}`,
    });
}

/** Почему значение не подходит критерию; подходит — `undefined`. */
export function checkScoreValue(field: ScoreField, value: number): string | undefined {
    if (field.enum && !field.enum.includes(value)) {
        return `допустимо одно из ${field.enum.join(', ')}`;
    }
    if (field.min !== undefined && value < field.min) return `не меньше ${field.min}`;
    if (field.max !== undefined && value > field.max) return `не больше ${field.max}`;
    return undefined;
}

/** Схема frontmatter задачи с заданными префиксом, типами, статусами и критериями. */
export function buildTaskSchema(options: TaskSchemaOptions = {}) {
    const prefix = options.prefix ?? DEFAULT_TASK_PREFIX;
    const taskId = taskIdSchema(prefix);
    const taskRef = taskRefSchema(prefix);
    const epicId = z.union([taskId, z.string().regex(/^EPIC-\d+$/)], {
        error: `Ожидается номер задачи ${prefix}-0000 или EPIC-0`,
    });
    const { scoreFields } = options;

    return z
        .looseObject({
            id: taskId.nullable(),
            title: z.string().min(3).max(160),
            type: oneOf(options.types, 'type'),
            status: oneOf(options.statuses, 'status'),
            assignee: loginSchema.optional(),
            epic: epicId.optional(),
            parent: taskRef.optional(),
            sprint: sprintNameSchema.optional(),
            estimate: z.number().min(0.5).max(40).optional(),
            due: isoDateSchema.optional(),
            blocked_by: z.array(taskRef).optional(),
            related: z.array(taskRef).optional(),
            duplicate_of: taskRef.optional(),
            tags: z.array(tagSchema).optional(),
            score: z.record(z.string(), scoreValueSchema).optional(),
            pin: z
                .strictObject({
                    rank: z.number().int().positive(),
                    reason: z.string().trim().min(1, 'Причина закрепления обязательна'),
                })
                .optional(),
            created: isoDateTimeSchema,
            updated: isoDateTimeSchema,
            created_by: authorSchema,
            /** Ключ задачи в прежнем трекере (`PIXO-123` из Jira) — пишет импорт (M8). */
            external_id: z.string().trim().min(1).max(100).optional(),
        })
        .superRefine((task, ctx) => {
            const self = task.id;
            if (self !== null) {
                if (task.parent === self) {
                    ctx.addIssue({
                        code: 'custom',
                        message: 'Задача не может быть своим родителем',
                        path: ['parent'],
                    });
                }
                if (task.blocked_by?.includes(self)) {
                    ctx.addIssue({
                        code: 'custom',
                        message: 'Задача не может блокировать саму себя',
                        path: ['blocked_by'],
                    });
                }
                if (task.duplicate_of === self) {
                    ctx.addIssue({
                        code: 'custom',
                        message: 'Задача не может быть дублем самой себя',
                        path: ['duplicate_of'],
                    });
                }
                // Черновик получает номер при отправке, ссылки на него переписываются тогда же.
                for (const key of ['parent', 'blocked_by', 'related', 'duplicate_of'] as const) {
                    const value = task[key];
                    const refs = Array.isArray(value) ? value : value ? [value] : [];
                    if (refs.some((ref) => ref.startsWith('draft:'))) {
                        ctx.addIssue({
                            code: 'custom',
                            message: 'Ссылка draft:… допустима только в черновике задачи',
                            path: [key],
                        });
                    }
                }
            }
            for (const key of ['blocked_by', 'related', 'tags'] as const) {
                const list = task[key];
                if (list && hasDuplicates(list)) {
                    ctx.addIssue({ code: 'custom', message: 'Значения повторяются', path: [key] });
                }
            }
            if (scoreFields && task.score) {
                for (const [name, value] of Object.entries(task.score)) {
                    const field = scoreFields[name];
                    if (!field) {
                        ctx.addIssue({
                            code: 'custom',
                            message: `Критерия «${name}» нет в prioritization.fields`,
                            path: ['score', name],
                        });
                        continue;
                    }
                    const problem = checkScoreValue(field, scoreNumber(value));
                    if (problem) {
                        ctx.addIssue({
                            code: 'custom',
                            message: `${field.label}: ${problem}`,
                            path: ['score', name],
                        });
                    }
                }
            }
        });
}

/** Схема задачи без привязки к `workspace.yml` — для JSON Schema и проверки формы. */
export const taskSchema = buildTaskSchema();

/** Схема задачи с правилами конкретного пространства: префикс, типы, статусы, критерии. */
export function createTaskSchema(workspace: Workspace) {
    return buildTaskSchema({
        prefix: workspace.task_prefix,
        types: workspace.types,
        statuses: workspace.statuses.map((s) => s.id),
        scoreFields: workspace.prioritization?.fields,
    });
}

export type Task = z.infer<typeof taskSchema>;
