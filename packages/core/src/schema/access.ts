import { z } from 'zod';

import { globSchema, loginSchema } from './primitives';

export const ROLES = ['admin', 'lead', 'developer', 'observer'] as const;
export type Role = (typeof ROLES)[number];

/** Кого роль может назначать исполнителем: любого, только себя, никого. */
export const ASSIGNEE_RULES = ['any', 'self', 'none'] as const;

export const rolePermissionsSchema = z.strictObject({
    tasks: z
        .strictObject({
            create: z.boolean().optional(),
            /** Поля задачи, которые роль меняет сама; `body` — тело файла. */
            fields: z.array(z.string().min(1)).optional(),
            assignee: z.enum(ASSIGNEE_RULES).optional(),
        })
        .optional(),
    paths: z
        .strictObject({
            write: z.array(globSchema).optional(),
            deny: z.array(globSchema).optional(),
        })
        .optional(),
});

export const accessSchema = z.strictObject({
    members: z.record(loginSchema, z.strictObject({ role: z.enum(ROLES) })),
    /** Донастройка встроенных ролей; не указанная роль работает по умолчанию. */
    roles: z.partialRecord(z.enum(ROLES), rolePermissionsSchema).optional(),
});

export type Access = z.infer<typeof accessSchema>;
export type RolePermissions = z.infer<typeof rolePermissionsSchema>;

/** Порядок ключей верхнего уровня при записи — как в схеме. */
export const ACCESS_KEY_ORDER: readonly string[] = Object.keys(accessSchema.shape);
