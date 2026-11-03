import { z } from 'zod';

import { loginSchema, tagSchema } from './primitives';

export const DOC_TYPES = ['spec', 'adr', 'runbook', 'note', 'postmortem'] as const;
export const DOC_STATUSES = ['draft', 'active', 'deprecated'] as const;

/** Frontmatter документа необязателен целиком; понимаем только эти поля. */
export const docSchema = z.looseObject({
    title: z.string().min(1).optional(),
    type: z.enum(DOC_TYPES).optional(),
    owner: loginSchema.optional(),
    status: z.enum(DOC_STATUSES).optional(),
    tags: z.array(tagSchema).optional(),
});

export type Doc = z.infer<typeof docSchema>;
