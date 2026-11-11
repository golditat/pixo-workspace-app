import { deepEqual, detectFileKind, readFrontmatter } from '@pixo/core';

/**
 * Действие из диффа (ТЗ, policy-check): `task.create`, `task.update.<поле>`, `doc.create`,
 * `doc.edit`, `comment.create`, `artifact.write`, `file.delete` и служебные: `comment.edit`,
 * `sprint.write`, `config.write`, `file.write` (прочие файлы).
 */
export interface Action {
    /** `task.update.status`, `doc.edit`… */
    name: string;
    path: string;
    /** Для `task.update.*` — поле; `body` — тело задачи. */
    field?: string;
    before: string | null;
    after: string | null;
}

/** Служебные файлы: меняются только через PR с утверждением админа (CODEOWNERS). */
export const CONFIG_PATHS = [
    'workspace.yml',
    'access.yml',
    'agents/**',
    '.github/**',
    '.gitlab/**',
    '.gitlab-ci.yml',
    'CODEOWNERS',
    '.aiignore',
    'CLAUDE.md',
    // Промпты агентов и настройки локального агента (P-29).
    '.pixo/**',
    '.claude/**',
];

/** Поля, которые ставит приложение: сами по себе не действие человека. */
const TECHNICAL_FIELDS = new Set(['updated']);

function data(text: string | null): Record<string, unknown> | null {
    return text === null ? null : (readFrontmatter(text)?.data ?? null);
}

function body(text: string | null): string {
    return text === null ? '' : (readFrontmatter(text)?.body ?? text);
}

/** Действия по одному файлу: было → стало (`null` — файла нет). */
export function fileActions(
    path: string,
    before: string | null,
    after: string | null,
    isConfig: (path: string) => boolean,
): Action[] {
    if (before === after) return [];
    const base = { path, before, after };
    if (after === null) return [{ name: 'file.delete', ...base }];
    if (isConfig(path)) return [{ name: 'config.write', ...base }];
    const kind = detectFileKind(path);
    switch (kind) {
        case 'task':
        case 'task-draft': {
            if (before === null) return [{ name: 'task.create', ...base }];
            const a = data(before) ?? {};
            const b = data(after) ?? {};
            const fields = [...new Set([...Object.keys(a), ...Object.keys(b)])].filter(
                (key) => !TECHNICAL_FIELDS.has(key) && !deepEqual(a[key], b[key]),
            );
            const actions = fields.map((field) => ({
                name: `task.update.${field}`,
                field,
                ...base,
            }));
            if (body(before).trimEnd() !== body(after).trimEnd())
                actions.push({ name: 'task.update.body', field: 'body', ...base });
            return actions;
        }
        case 'comment':
            return [{ name: before === null ? 'comment.create' : 'comment.edit', ...base }];
        case 'doc':
            return [{ name: before === null ? 'doc.create' : 'doc.edit', ...base }];
        case 'sprint':
            return [{ name: 'sprint.write', ...base }];
        case 'artifact':
            return [{ name: 'artifact.write', ...base }];
        default:
            return [{ name: 'file.write', ...base }];
    }
}
