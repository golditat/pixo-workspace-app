import { type Access, accessSchema, parseYaml, type Role, type RolePermissions } from '@pixo/core';

/** Права роли с подставленными значениями по умолчанию. */
export interface RoleRules {
    role: Role;
    tasks: {
        create: boolean;
        /** Поля, которые роль меняет сама; `null` — любые. `body` — тело файла. */
        fields: string[] | null;
        assignee: 'any' | 'self' | 'none';
    };
    paths: { write: string[]; deny: string[] };
}

/** Поля разработчика по умолчанию — как в примере `access.yml` из ТЗ. */
export const DEVELOPER_FIELDS = [
    'title',
    'body',
    'type',
    'status',
    'estimate',
    'tags',
    'blocked_by',
    'related',
    'parent',
    'due',
];

/**
 * Роли по таблице «Роли людей» ТЗ. Админ и лид меняют всё; разработчик — документы (кроме ADR),
 * задачи (без `score`, `pin`, `sprint` и спринтов) и комментарии, назначает только себя;
 * наблюдатель — только комментарии.
 */
export const DEFAULT_ROLES: Record<Role, RoleRules> = {
    admin: {
        role: 'admin',
        tasks: { create: true, fields: null, assignee: 'any' },
        paths: { write: ['**'], deny: [] },
    },
    lead: {
        role: 'lead',
        tasks: { create: true, fields: null, assignee: 'any' },
        paths: { write: ['**'], deny: [] },
    },
    developer: {
        role: 'developer',
        tasks: { create: true, fields: DEVELOPER_FIELDS, assignee: 'self' },
        paths: { write: ['docs/**', 'tasks/**', 'comments/**'], deny: ['docs/adr/**'] },
    },
    observer: {
        role: 'observer',
        tasks: { create: false, fields: [], assignee: 'none' },
        paths: { write: ['comments/**'], deny: [] },
    },
};

/** Донастройка роли из `access.yml roles`: указанное заменяет значение по умолчанию. */
export function roleRules(role: Role, custom: RolePermissions | undefined): RoleRules {
    const base = DEFAULT_ROLES[role];
    return {
        role,
        tasks: {
            create: custom?.tasks?.create ?? base.tasks.create,
            fields: custom?.tasks?.fields ?? base.tasks.fields,
            assignee: custom?.tasks?.assignee ?? base.tasks.assignee,
        },
        paths: {
            write: custom?.paths?.write ?? base.paths.write,
            deny: custom?.paths?.deny ?? base.paths.deny,
        },
    };
}

export interface AccessRules {
    access: Access | null;
    /** Почему правила не прочитаны — тогда всё `deny`. */
    error: string | null;
}

/** `access.yml` из базовой ветки (правила никогда не берутся из проверяемых изменений). */
export function readAccess(text: string | null): AccessRules {
    if (text === null) return { access: null, error: 'Нет access.yml в базовой ветке' };
    const parsed = parseYaml(text);
    if (!parsed.success) return { access: null, error: 'access.yml не читается' };
    const result = accessSchema.safeParse(parsed.file.data);
    return result.success
        ? { access: result.data, error: null }
        : { access: null, error: 'access.yml не проходит схему' };
}

/** Права человека: роль из `members`; нет в списке — `null`. */
export function rulesFor(access: Access, login: string): RoleRules | null {
    const member = access.members[login];
    return member ? roleRules(member.role, access.roles?.[member.role]) : null;
}

/** Права на репозитории на хостинге по роли (последняя строка таблицы ролей; шаблон — P-21). */
export const HOSTING_ACCESS: Record<Role, 'admin' | 'maintain' | 'write'> = {
    admin: 'admin',
    lead: 'maintain',
    developer: 'write',
    observer: 'write',
};

/** Кто утверждает MR с настройками пространства: только админ (CODEOWNERS). */
export function approvesConfig(rules: RoleRules): boolean {
    return rules.role === 'admin';
}

/** Принимать предложения агентов: админ и лид — любые, разработчик — по своим задачам. */
export function acceptsAgentProposal(
    rules: RoleRules,
    login: string,
    assignee: string | null,
): boolean {
    if (rules.role === 'admin' || rules.role === 'lead') return true;
    return rules.role === 'developer' && assignee === login;
}
