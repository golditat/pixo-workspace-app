import { z } from 'zod';

import { globSchema, loginSchema } from './primitives';

export const AGENT_EVENTS = [
    'task.created',
    'task.changed',
    'pr.opened',
    'pr.merged',
    'branch.created',
] as const;

/** Инструменты workspace-mcp. */
export const AGENT_TOOLS = [
    'search',
    'read_doc',
    'read_task',
    'list_tasks',
    'create_task',
    'update_task',
    'comment',
    'edit_doc',
    'write_artifact',
    'find_duplicates',
    'git_events',
] as const;

export const POLICY_DECISIONS = ['auto', 'review', 'deny'] as const;

/** Cron из пяти полей (UTC). Проверяем форму, а не смысл каждого поля. */
const cronSchema = z
    .string()
    .regex(/^\s*(\S+\s+){4}\S+\s*$/, 'Ожидается cron из пяти полей, например "0 6 * * 1-5"')
    .refine((cron) => /^[\d*/,\-\s]+$/.test(cron), 'В cron допустимы цифры, * / , -');

export const agentTriggerSchema = z.union([
    z.strictObject({ on: z.enum(AGENT_EVENTS) }),
    z.strictObject({ schedule: cronSchema }),
    z.strictObject({ manual: z.literal(true) }),
]);

/** Ключ политики: `*`, `comment.create`, `task.update.tags`, `task.update.*`. */
const policyKeySchema = z
    .string()
    .regex(/^(\*|[a-z_]+(\.([a-z_]+|\*))*)$/, 'Ожидается действие вида task.update.tags или *');

export const agentSchema = z.strictObject({
    name: z.string().min(1),
    enabled: z.boolean().optional(),
    instructions: z
        .string()
        .regex(/^agents\/[a-z0-9][a-z0-9-]*\.md$/, 'Инструкция лежит в agents/<имя>.md'),
    /** Не задана — `ai.model` из `workspace.yml`. */
    model: z.string().min(1).optional(),
    triggers: z.array(agentTriggerSchema).min(1),
    access: z.strictObject({
        read: z.array(globSchema).min(1),
        write: z.array(globSchema).optional(),
    }),
    tools: z.array(z.enum(AGENT_TOOLS)).min(1),
    policy: z.record(policyKeySchema, z.enum(POLICY_DECISIONS)),
    limits: z
        .strictObject({
            monthly_rub: z.number().nonnegative().optional(),
            max_changes_per_run: z.number().int().positive().optional(),
            max_runs_per_day: z.number().int().positive().optional(),
        })
        .optional(),
    notify: z.array(loginSchema).optional(),
});

export type Agent = z.infer<typeof agentSchema>;

/** Порядок ключей верхнего уровня при записи — как в примере ТЗ. */
export const AGENT_KEY_ORDER: readonly string[] = Object.keys(agentSchema.shape);
