import { z } from 'zod';

import { FORMAT_VERSION } from '../version';
import { hasDuplicates } from './primitives';

/** Колонки списка задач — они же поля сортировки и группировки. */
export const VIEW_COLUMNS = [
    'id',
    'title',
    'type',
    'status',
    'assignee',
    'epic',
    'sprint',
    'estimate',
    'due',
    'tags',
    'score',
    'updated',
] as const;

export type ViewColumn = (typeof VIEW_COLUMNS)[number];

/** Порядок ключей при записи `views/*.yml`. */
export const VIEW_KEY_ORDER = ['version', 'name', 'filter', 'columns', 'sort', 'group'] as const;

/**
 * Общий вид списка задач — `views/<имя>.yml` (M3). Фильтр — строка мини-языка
 * (`status:in-progress assignee:@me tag:сбп`), его разбор — `parseTaskFilter`.
 */
export const viewSchema = z.strictObject({
    version: z.literal(FORMAT_VERSION),
    name: z.string().trim().min(1, 'Нужно название вида'),
    filter: z.string().optional(),
    columns: z
        .array(z.enum(VIEW_COLUMNS))
        .min(1)
        .refine((list) => !hasDuplicates(list), 'Колонка указана дважды')
        .optional(),
    sort: z
        .strictObject({ field: z.enum(VIEW_COLUMNS), order: z.enum(['asc', 'desc']) })
        .optional(),
    group: z.enum(VIEW_COLUMNS).optional(),
});

export type View = z.infer<typeof viewSchema>;
