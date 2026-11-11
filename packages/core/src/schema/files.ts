import type { z } from 'zod';

import { accessSchema } from './access';
import { agentSchema } from './agent';
import { COMMENT_STEM, commentSchema } from './comment';
import { docSchema } from './doc';
import { sprintSchema } from './sprint';
import { createTaskSchema, taskSchema } from './task';
import { viewSchema } from './view';
import type { Workspace } from './workspace';
import { workspaceSchema } from './workspace';

export type FileKind =
    | 'workspace'
    | 'access'
    | 'agent'
    | 'task'
    | 'task-draft'
    | 'comment'
    | 'sprint'
    | 'doc'
    | 'view'
    | 'artifact';

const ULID = /^[0-9A-HJKMNP-TV-Z]{26}$/;

function stem(path: string, ext: string): string {
    const name = path.slice(path.lastIndexOf('/') + 1);
    return name.slice(0, name.length - ext.length);
}

/**
 * Тип файла по пути относительно корня репозитория данных. `null` — файл без схемы
 * (шаблоны, CLAUDE.md, инструкции агентов и прочее).
 */
export function detectFileKind(path: string): FileKind | null {
    if (path === 'workspace.yml') return 'workspace';
    if (path === 'access.yml') return 'access';
    if (/^agents\/[^/]+\.yml$/.test(path)) return 'agent';
    if (/^views\/[^/]+\.yml$/.test(path)) return 'view';
    if (/^tasks\/_drafts\/[^/]+\.md$/.test(path)) return 'task-draft';
    if (/^tasks\/[^/]+\.md$/.test(path)) return 'task';
    if (/^comments\/.+\/[^/]+\.md$/.test(path)) return 'comment';
    if (/^sprints\/[^/]+\.md$/.test(path)) return 'sprint';
    if (path.endsWith('.artifact.html')) return 'artifact';
    if (/^docs\/.+\.md$/.test(path)) return 'doc';
    return null;
}

export interface FileIssue {
    message: string;
    path: (string | number)[];
}

export type FileCheck<T = unknown> =
    | { success: true; kind: FileKind; data: T }
    | { success: false; kind: FileKind | null; issues: FileIssue[] };

export interface FileCheckContext {
    /** Если задан — задачи проверяются по его типам, статусам, префиксу и критериям. */
    workspace?: Workspace;
}

function toIssues(error: z.ZodError): FileIssue[] {
    return error.issues.map((issue) => ({
        message: issue.message,
        path: issue.path.map((key) => (typeof key === 'number' ? key : String(key))),
    }));
}

/** Проверки имени файла, которые не выразить схемой содержимого. */
function checkName(kind: FileKind, path: string, data: Record<string, unknown>): FileIssue[] {
    switch (kind) {
        case 'task':
            return data.id === stem(path, '.md')
                ? []
                : [
                      {
                          message: `id должен совпадать с именем файла (${stem(path, '.md')})`,
                          path: ['id'],
                      },
                  ];
        case 'task-draft': {
            const issues: FileIssue[] = [];
            if (!ULID.test(stem(path, '.md'))) {
                issues.push({ message: 'Имя черновика — ULID', path: [] });
            }
            if (data.id !== null) {
                issues.push({ message: 'У черновика id: null', path: ['id'] });
            }
            return issues;
        }
        case 'sprint':
            return data.id === stem(path, '.md')
                ? []
                : [
                      {
                          message: `id должен совпадать с именем файла (${stem(path, '.md')})`,
                          path: ['id'],
                      },
                  ];
        case 'comment':
            return COMMENT_STEM.test(stem(path, '.md'))
                ? []
                : [{ message: 'Имя комментария: <YYYYMMDDTHHMMSSZ>-<автор>.md', path: [] }];
        default:
            return [];
    }
}

function schemaFor(kind: Exclude<FileKind, 'artifact'>, context: FileCheckContext): z.ZodType {
    switch (kind) {
        case 'workspace':
            return workspaceSchema;
        case 'access':
            return accessSchema;
        case 'agent':
            return agentSchema;
        case 'task':
        case 'task-draft':
            return context.workspace ? createTaskSchema(context.workspace) : taskSchema;
        case 'comment':
            return commentSchema;
        case 'sprint':
            return sprintSchema;
        case 'doc':
            return docSchema;
        case 'view':
            return viewSchema;
    }
}

/**
 * Проверяет разобранное содержимое файла: YAML целиком или frontmatter для Markdown.
 * У документа без frontmatter данные — пустой объект. Артефакты проверяет `checkArtifactHtml`.
 */
export function checkFileData(
    path: string,
    data: unknown,
    context: FileCheckContext = {},
): FileCheck {
    const kind = detectFileKind(path);
    if (kind === null) {
        return {
            success: false,
            kind,
            issues: [{ message: `Для файла ${path} нет схемы`, path: [] }],
        };
    }
    if (kind === 'artifact') {
        return {
            success: false,
            kind,
            issues: [{ message: 'Артефакт проверяется по HTML: checkArtifactHtml', path: [] }],
        };
    }
    const result = schemaFor(kind, context).safeParse(data);
    const issues = result.success ? [] : toIssues(result.error);
    if (data !== null && typeof data === 'object' && !Array.isArray(data)) {
        issues.push(...checkName(kind, path, data as Record<string, unknown>));
    }
    if (issues.length > 0 || !result.success) return { success: false, kind, issues };
    return { success: true, kind, data: result.data };
}
