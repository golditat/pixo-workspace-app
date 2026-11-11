import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import { z } from 'zod';

import { type ContextOptions, WorkspaceContext } from './context';
import { ToolError } from './fs';
import { WorkspaceTools } from './tools';

/** Объяснение изменения — обязательно у каждого инструмента записи (поле `why` журнала). */
const why = z
    .string()
    .min(1)
    .describe('Одно-два предложения: что меняете и почему. Уходит в описание PR.');

function ok(value: unknown): CallToolResult {
    return {
        content: [{ type: 'text', text: JSON.stringify(value, null, 2) }],
        structuredContent: value as Record<string, unknown>,
    };
}

function fail(error: unknown): CallToolResult {
    const message = error instanceof Error ? error.message : String(error);
    return { isError: true, content: [{ type: 'text', text: message }] };
}

async function run(job: () => unknown): Promise<CallToolResult> {
    try {
        return ok(await job());
    } catch (error) {
        if (error instanceof ToolError) return fail(error);
        throw error;
    }
}

/**
 * MCP-сервер workspace-mcp: инструменты из ТЗ, только перечисленные в конфиге агента
 * (`tools`); каждый вызов проверяется по путям и полям и пишется в журнал запуска.
 */
export function createWorkspaceServer(options: ContextOptions): {
    server: McpServer;
    tools: WorkspaceTools;
} {
    const ctx = new WorkspaceContext(options);
    const tools = new WorkspaceTools(ctx);
    const server = new McpServer({ name: 'workspace', version: '1.0.0' });
    // Обработчики типизируются по своей схеме; SDK получает схему как есть.
    const registerTool = server.registerTool.bind(server) as unknown as (
        name: string,
        config: { description: string; inputSchema: z.ZodRawShape },
        cb: (input: unknown) => Promise<CallToolResult>,
    ) => void;
    const register = <S extends z.ZodRawShape>(
        name: string,
        description: string,
        shape: S,
        handler: (input: z.infer<z.ZodObject<S>>) => unknown,
    ) => {
        if (!ctx.allows(name)) return;
        registerTool(name, { description, inputSchema: shape }, (input) =>
            run(() => handler(input as z.infer<z.ZodObject<S>>)),
        );
    };

    register(
        'search',
        'Поиск по базе знаний: до 20 фрагментов документов и задач с путём и строкой.',
        { query: z.string().min(1), limit: z.number().int().min(1).max(20).optional() },
        (input) => tools.search(input),
    );
    register(
        'read_doc',
        'Полный текст файла пространства и разобранный frontmatter. path — путь (docs/payouts/sbp-spec.md) или ссылка из текста (sbp-spec, [[payouts/sbp-spec#Раздел]]).',
        { path: z.string().min(1) },
        (input) => tools.readDoc(input),
    );
    register(
        'read_task',
        'Задача по номеру (TASK-0142), draft:<ulid> или пути: текст, frontmatter и комментарии (если есть доступ к comments/).',
        { id: z.string().min(1) },
        (input) => tools.readTask(input),
    );
    register(
        'list_tasks',
        'Задачи по фильтру списка (status:todo assignee:@me tag:сбп …), до 500 строк.',
        { filter: z.string().optional(), limit: z.number().int().min(1).max(500).optional() },
        (input) => tools.listTasks(input),
    );
    register(
        'create_task',
        'Новая задача-черновик; номер присвоится при синхронизации. Вернёт id draft:<ulid> — его можно ставить в parent, blocked_by и related других новых черновиков.',
        {
            title: z.string().min(3).max(160),
            type: z.string().min(1),
            status: z.string().optional(),
            body: z.string().optional(),
            fields: z.record(z.string(), z.unknown()).optional(),
            why,
        },
        (input) => tools.createTask(input),
    );
    register(
        'update_task',
        'Изменить поля задачи (null — убрать поле) и/или тело. Каждое поле проверяется отдельно.',
        {
            id: z.string().min(1),
            fields: z.record(z.string(), z.unknown()).optional(),
            body: z.string().optional(),
            why,
        },
        (input) => tools.updateTask(input),
    );
    register(
        'comment',
        'Комментарий к задаче (TASK-0142) или документу (docs/…md) от имени агента.',
        {
            target: z.string().min(1),
            text: z.string().min(1),
            reply_to: z.string().optional(),
            why,
        },
        (input) => tools.comment(input),
    );
    register(
        'edit_doc',
        'Правка раздела документа по заголовку: replace — заменить текст раздела, append — дописать. Документа нет — создаётся с названием title.',
        {
            path: z.string().min(1),
            section: z.string().min(1),
            content: z.string(),
            mode: z.enum(['replace', 'append']).optional(),
            title: z.string().min(1).optional().describe('Название нового документа'),
            why,
        },
        (input) => tools.editDoc(input),
    );
    register(
        'write_artifact',
        'Создать или обновить артефакт *.artifact.html (самодостаточный HTML со схемой artifact-meta).',
        { path: z.string().min(1), html: z.string().min(1), why },
        (input) => tools.writeArtifact(input),
    );
    register(
        'find_duplicates',
        'Похожие задачи на эту — кандидаты в дубликаты.',
        { id: z.string().min(1), limit: z.number().int().min(1).max(10).optional() },
        (input) => tools.findDuplicates(input),
    );
    register(
        'git_events',
        'Ветки, PR и коммиты по номеру задачи из кодовых репозиториев (только чтение).',
        { id: z.string().min(1) },
        (input) => tools.gitEvents(input),
    );
    return { server, tools };
}
