import { z } from 'zod';

import { accessSchema } from './access';
import { agentSchema } from './agent';
import { artifactMetaSchema } from './artifact';
import { commentSchema } from './comment';
import { docSchema } from './doc';
import { sprintSchema } from './sprint';
import { taskSchema } from './task';
import { viewSchema } from './view';
import { workspaceSchema } from './workspace';

interface SchemaEntry {
    schema: z.ZodType;
    title: string;
    /** Какие файлы репозитория данных описывает схема. */
    files: string;
}

/** Схемы, которые уходят в репозиторий данных как JSON Schema. Ключ — имя файла без `.schema.json`. */
export const JSON_SCHEMA_ENTRIES = {
    workspace: { schema: workspaceSchema, title: 'workspace.yml', files: 'workspace.yml' },
    access: { schema: accessSchema, title: 'access.yml', files: 'access.yml' },
    agent: { schema: agentSchema, title: 'Конфиг агента', files: 'agents/*.yml' },
    task: { schema: taskSchema, title: 'Frontmatter задачи', files: 'tasks/**/*.md' },
    comment: { schema: commentSchema, title: 'Frontmatter комментария', files: 'comments/**/*.md' },
    sprint: { schema: sprintSchema, title: 'Frontmatter спринта', files: 'sprints/*.md' },
    doc: { schema: docSchema, title: 'Frontmatter документа', files: 'docs/**/*.md' },
    view: { schema: viewSchema, title: 'Общий вид списка задач', files: 'views/*.yml' },
    'artifact-meta': {
        schema: artifactMetaSchema,
        title: 'Метаданные артефакта (script#artifact-meta)',
        files: '**/*.artifact.html',
    },
} satisfies Record<string, SchemaEntry>;

export type JsonSchemaName = keyof typeof JSON_SCHEMA_ENTRIES;

/**
 * JSON Schema (draft 2020-12) для каждого типа файла. Проверки между полями
 * (повторы, «конец раньше начала», статусы из workspace.yml) в JSON Schema не попадают —
 * их делает только Zod-схема в `@pixo/core`.
 */
export function exportJsonSchemas(): Record<JsonSchemaName, Record<string, unknown>> {
    const result = {} as Record<JsonSchemaName, Record<string, unknown>>;
    for (const [name, entry] of Object.entries(JSON_SCHEMA_ENTRIES) as [
        JsonSchemaName,
        SchemaEntry,
    ][]) {
        const json = z.toJSONSchema(entry.schema, {
            target: 'draft-2020-12',
            unrepresentable: 'any',
        });
        result[name] = {
            $schema: json.$schema,
            title: entry.title,
            description: `Файлы: ${entry.files}. Сгенерировано из @pixo/core — не править руками.`,
            ...Object.fromEntries(Object.entries(json).filter(([key]) => key !== '$schema')),
        };
    }
    return result;
}

/** Текст файла `<name>.schema.json` — стабильный, с переводом строки в конце. */
export function serializeJsonSchema(schema: Record<string, unknown>): string {
    return `${JSON.stringify(schema, null, 4)}\n`;
}
