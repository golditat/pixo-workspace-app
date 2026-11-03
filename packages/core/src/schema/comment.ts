import { z } from 'zod';

import { authorSchema, isoDateTimeSchema } from './primitives';

/** Имя файла комментария без `.md`: `<YYYYMMDDTHHMMSSZ>-<автор>`. */
export const COMMENT_STEM = /^\d{8}T\d{6}Z-.+$/;

/** Порядок полей frontmatter при записи — как в ТЗ. */
export const COMMENT_FIELD_ORDER = ['author', 'created', 'edited', 'reply_to'] as const;

export const commentSchema = z.looseObject({
    author: authorSchema,
    created: isoDateTimeSchema,
    edited: isoDateTimeSchema.optional(),
    /** Комментарий, на который это ответ, — имя его файла без `.md`. */
    reply_to: z
        .string()
        .regex(COMMENT_STEM, 'Ожидается имя файла комментария: 20261029T101200Z-автор')
        .optional(),
});

export type Comment = z.infer<typeof commentSchema>;
