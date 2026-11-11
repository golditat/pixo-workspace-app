import { z } from 'zod';

/** Логин на git-хостинге (GitHub или GitLab). */
export const loginSchema = z
    .string()
    .regex(/^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/, 'Ожидается логин git-хостинга');

/** Имя агента — совпадает с именем файла `agents/<name>.yml`. */
export const agentNameSchema = z
    .string()
    .regex(/^[a-z0-9][a-z0-9-]*$/, 'Имя агента: латиница в нижнем регистре, цифры и дефис');

/** Автор изменения: логин человека или `agent:<name>`. */
export const authorSchema = z.union([
    loginSchema,
    z.string().regex(/^agent:[a-z0-9][a-z0-9-]*$/, 'Ожидается логин или agent:<имя>'),
]);

/** Дата `YYYY-MM-DD`. */
export const isoDateSchema = z.iso.date({ error: 'Ожидается дата YYYY-MM-DD' });

/** Дата-время ISO 8601 в UTC (с `Z` на конце). */
export const isoDateTimeSchema = z.iso.datetime({
    error: 'Ожидается дата-время ISO 8601 в UTC, например 2026-10-20T09:14:00Z',
});

/** Короткий идентификатор: статус, тип задачи, поле оценки. */
export const slugSchema = z
    .string()
    .regex(
        /^[a-z][a-z0-9_-]*$/,
        'Ожидается идентификатор: латиница в нижнем регистре, цифры, _ и -',
    );

/** Тег: нижний регистр, латиница, кириллица, цифры и дефис. */
export const tagSchema = z
    .string()
    .regex(/^[a-zа-яё0-9-]+$/, 'Тег: нижний регистр, буквы, цифры и дефис');

/** Glob-шаблон пути относительно корня репозитория данных. */
export const globSchema = z
    .string()
    .min(1)
    .refine((value) => !value.startsWith('/') && !value.split('/').includes('..'), {
        message: 'Путь относительно корня репозитория, без «..»',
    });

/** Префикс номеров задач (`task_prefix` в `workspace.yml`). */
export const taskPrefixSchema = z
    .string()
    .regex(/^[A-Z][A-Z0-9]*$/, 'Префикс: заглавная латиница и цифры');

export const DEFAULT_TASK_PREFIX = 'TASK';

/** Регулярное выражение номера задачи: `<префикс>-` и минимум четыре цифры. */
export function taskIdPattern(prefix: string = DEFAULT_TASK_PREFIX): RegExp {
    return new RegExp(`^${prefix}-\\d{4,}$`);
}

export function taskIdSchema(prefix: string = DEFAULT_TASK_PREFIX) {
    return z.string().regex(taskIdPattern(prefix), `Ожидается номер задачи ${prefix}-0000`);
}

/** Ссылка на черновик задачи: `draft:<ulid>`. Допустима только в другом черновике (P-34). */
export const DRAFT_REF_PATTERN = /^draft:[0-9A-HJKMNP-TV-Z]{26}$/;

/**
 * Ссылка на задачу в `parent`, `blocked_by`, `related`, `duplicate_of`: номер или `draft:<ulid>`.
 * Что ссылки на черновики стоят только в черновиках, проверяет схема задачи.
 */
export function taskRefSchema(prefix: string = DEFAULT_TASK_PREFIX) {
    return z
        .string()
        .regex(
            new RegExp(`^(?:${prefix}-\\d{4,}|draft:[0-9A-HJKMNP-TV-Z]{26})$`),
            `Ожидается номер задачи ${prefix}-0000 или draft:<ulid>`,
        );
}

/** Есть ли в массиве повторы. */
export function hasDuplicates(values: readonly unknown[]): boolean {
    return new Set(values).size !== values.length;
}
