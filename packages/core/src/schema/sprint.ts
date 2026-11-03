import { z } from 'zod';

import { isoDateSchema } from './primitives';
import { sprintNameSchema } from './task';

export const SPRINT_STATUSES = ['planned', 'active', 'closed'] as const;

/** Порядок полей frontmatter при записи — как в ТЗ. */
export const SPRINT_FIELD_ORDER = ['id', 'start', 'end', 'goal', 'capacity_sp', 'status'] as const;

export const sprintSchema = z
    .looseObject({
        id: sprintNameSchema,
        start: isoDateSchema,
        end: isoDateSchema,
        goal: z.string().optional(),
        /** Ёмкость в SP; не задана — берётся `sprints.capacity_sp` из `workspace.yml`. */
        capacity_sp: z.number().positive().optional(),
        status: z.enum(SPRINT_STATUSES),
    })
    .refine((sprint) => sprint.start <= sprint.end, {
        message: 'Конец спринта раньше начала',
        path: ['end'],
    });

export type Sprint = z.infer<typeof sprintSchema>;
