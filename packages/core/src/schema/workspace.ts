import { z } from 'zod';

import { compileFormula, FormulaError } from '../priority/formula';
import { FORMAT_VERSION } from '../version';
import { globSchema, hasDuplicates, slugSchema, taskPrefixSchema } from './primitives';

/** Тона бейджа статуса — те же, что у `PxBadge` в дизайн-системе. */
export const STATUS_TONES = [
    'neutral',
    'primary',
    'success',
    'warning',
    'danger',
    'violet',
] as const;

export const statusSchema = z.strictObject({
    id: slugSchema,
    label: z.string().min(1),
    tone: z.enum(STATUS_TONES),
    final: z.boolean().optional(),
});

export const PRIORITIZATION_FRAMEWORKS = ['rice', 'wsjf', 'ice', 'custom'] as const;

/** Критерий оценки: диапазон или список допустимых значений. */
export const scoreFieldSchema = z
    .strictObject({
        label: z.string().min(1),
        min: z.number().optional(),
        max: z.number().optional(),
        enum: z.array(z.number()).min(1).optional(),
    })
    .refine(
        (field) => field.min === undefined || field.max === undefined || field.min <= field.max,
        {
            message: 'min больше max',
        },
    );

export const prioritizationSchema = z
    .strictObject({
        framework: z.enum(PRIORITIZATION_FRAMEWORKS),
        fields: z.record(slugSchema, scoreFieldSchema),
        formula: z.string().min(1).optional(),
    })
    .superRefine((p, ctx) => {
        if (p.framework === 'custom' && p.formula === undefined) {
            ctx.addIssue({
                code: 'custom',
                message: 'Для framework: custom нужна formula',
                path: ['formula'],
            });
        }
        if (p.formula === undefined) return;
        try {
            compileFormula(p.formula, Object.keys(p.fields));
        } catch (error) {
            if (!(error instanceof FormulaError)) throw error;
            ctx.addIssue({
                code: 'custom',
                message: `Формула: ${error.message} (символ ${error.position + 1})`,
                path: ['formula'],
            });
        }
    });

/** Репозиторий на хостинге: `owner/repo` или `group/subgroup/repo` (GitLab). */
const repoSchema = z
    .string()
    .regex(/^[\w.-]+(\/[\w.-]+)+$/, 'Ожидается репозиторий вида owner/repo');

export const workspaceSchema = z
    .strictObject({
        version: z.literal(FORMAT_VERSION),
        name: z.string().min(1),
        task_prefix: taskPrefixSchema,
        statuses: z.array(statusSchema).min(1),
        transitions: z.record(slugSchema, z.array(slugSchema)).optional(),
        types: z.array(slugSchema).min(1),
        prioritization: prioritizationSchema.optional(),
        sprints: z
            .strictObject({
                length_days: z.number().int().positive(),
                capacity_sp: z.number().positive(),
            })
            .optional(),
        ai: z
            .strictObject({
                monthly_limit_rub: z.number().nonnegative().optional(),
                model: z.string().min(1).optional(),
                embeddings: z.enum(['local', 'off']).optional(),
            })
            .optional(),
        integrations: z
            .strictObject({
                git_host: z.enum(['github', 'gitlab']),
                code_repos: z.array(repoSchema).optional(),
                messenger: z
                    .strictObject({
                        kind: z.enum(['telegram']),
                        chat: z.string().min(1),
                    })
                    .optional(),
            })
            .optional(),
        sections: z
            .array(
                z.strictObject({
                    path: globSchema,
                    repo: repoSchema,
                }),
            )
            .optional(),
        agents: z.strictObject({ enabled: z.boolean() }).optional(),
    })
    .superRefine((ws, ctx) => {
        const statusIds = ws.statuses.map((s) => s.id);
        if (hasDuplicates(statusIds)) {
            ctx.addIssue({
                code: 'custom',
                message: 'Повторяются id статусов',
                path: ['statuses'],
            });
        }
        if (hasDuplicates(ws.types)) {
            ctx.addIssue({ code: 'custom', message: 'Повторяются типы задач', path: ['types'] });
        }
        const known = new Set(statusIds);
        for (const [from, targets] of Object.entries(ws.transitions ?? {})) {
            for (const status of [from, ...targets]) {
                if (!known.has(status)) {
                    ctx.addIssue({
                        code: 'custom',
                        message: `Статуса «${status}» нет в statuses`,
                        path: ['transitions', from],
                    });
                }
            }
        }
        const sectionPaths = (ws.sections ?? []).map((s) => s.path);
        if (hasDuplicates(sectionPaths)) {
            ctx.addIssue({
                code: 'custom',
                message: 'Повторяются пути разделов',
                path: ['sections'],
            });
        }
    });

export type Workspace = z.infer<typeof workspaceSchema>;
export type WorkspaceStatus = z.infer<typeof statusSchema>;
export type ScoreField = z.infer<typeof scoreFieldSchema>;

/** Порядок ключей верхнего уровня при записи — как в примере ТЗ. */
export const WORKSPACE_KEY_ORDER: readonly string[] = Object.keys(workspaceSchema.shape);
