import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';

import { emitScalar, exportJsonSchemas, loginSchema, serializeJsonSchema } from '@pixo/core';

/** Папка файлов шаблона. */
export const TEMPLATE_DIR = join(import.meta.dirname, '..', 'files');

export interface WorkspaceOptions {
    /** Название пространства: «Pixo». */
    name: string;
    /** Префикс номеров задач: `TASK` → TASK-0001. */
    prefix?: string;
    /** Логины админов на хостинге (хотя бы один). */
    admins: string[];
    /** Сегодня (`YYYY-MM-DD`) — начало первого спринта. */
    today: string;
    /** Длина спринта в днях. */
    sprintDays?: number;
}

/** Файлы пространства: путь → текст. */
export type WorkspaceFiles = Map<string, string>;

function addDays(day: string, days: number): string {
    const date = new Date(`${day}T00:00:00Z`);
    date.setUTCDate(date.getUTCDate() + days);
    return date.toISOString().slice(0, 10);
}

/** Проверка входа: понятная ошибка вместо битого репозитория. */
export function validateOptions(options: WorkspaceOptions): string[] {
    const errors: string[] = [];
    if (!options.name.trim() || /[\r\n]/.test(options.name))
        errors.push('Нужно название пространства в одну строку');
    if (options.prefix !== undefined && !/^[A-Z][A-Z0-9]*$/.test(options.prefix))
        errors.push('Префикс задач — латинские заглавные и цифры: TASK, PIXO');
    if (options.admins.length === 0) errors.push('Нужен хотя бы один админ');
    for (const login of options.admins)
        if (!loginSchema.safeParse(login).success)
            errors.push(`Логин «${login}» не похож на логин GitLab`);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(options.today)) errors.push('Дата — ГГГГ-ММ-ДД');
    if (
        options.sprintDays !== undefined &&
        (!Number.isInteger(options.sprintDays) || options.sprintDays < 1)
    )
        errors.push('Длина спринта — целое число дней');
    return errors;
}

function readTemplate(dir = TEMPLATE_DIR): Map<string, string> {
    const files = new Map<string, string>();
    for (const entry of readdirSync(dir, { recursive: true, withFileTypes: true })) {
        if (!entry.isFile()) continue;
        const full = join(entry.parentPath, entry.name);
        files.set(relative(dir, full).split('\\').join('/'), readFileSync(full, 'utf8'));
    }
    return files;
}

/**
 * Файлы нового пространства из шаблона (P-21): настройки, доступ (админы), правила для агентов,
 * `.aiignore`, GitLab CI с policy-check, CODEOWNERS, шаблоны документов, первый спринт и JSON Schema
 * форматов. Собранный policy-check (`.gitlab/pixo-policy.mjs`) добавляет `createWorkspace`.
 */
export function renderWorkspace(options: WorkspaceOptions): WorkspaceFiles {
    const errors = validateOptions(options);
    if (errors.length > 0) throw new Error(errors.join('; '));
    const prefix = options.prefix ?? 'TASK';
    const days = options.sprintDays ?? 14;
    const year = options.today.slice(0, 4);
    const sprint = `${year}-S01`;
    const values: Record<string, string> = {
        NAME: options.name.trim(),
        YAML_NAME: emitScalar(options.name.trim(), 'block'),
        PREFIX: prefix,
        ADMINS: options.admins.map((login) => `@${login}`).join(' '),
        SPRINT: sprint,
        START: options.today,
        END: addDays(options.today, days - 1),
        SPRINT_DAYS: String(days),
    };
    const fill = (text: string) =>
        text.replace(/\{\{([A-Z_]+)\}\}/g, (match, key: string) => values[key] ?? match);
    const files: WorkspaceFiles = new Map();
    for (const [path, text] of readTemplate()) {
        let content = text;
        if (path === 'workspace.yml')
            content = content.replace('name: {{NAME}}', 'name: {{YAML_NAME}}');
        if (path === 'access.yml')
            content = content.replace(
                '  {{ADMIN}}: { role: admin }\n',
                options.admins.map((login) => `  ${login}: { role: admin }\n`).join(''),
            );
        files.set(fill(path), fill(content));
    }
    for (const [name, schema] of Object.entries(exportJsonSchemas()))
        files.set(`.gitlab/schema/${name}.schema.json`, serializeJsonSchema(schema));
    return new Map([...files].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));
}
