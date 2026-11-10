import {
    type AgentKind,
    type CodeEvent,
    LAUNCH_SCHEMA,
    type LaunchTarget,
    parseAgentOutput,
    type WorkspaceAgent,
} from '@pixo/core';
import type { WorkspaceTools } from '@pixo/mcp/core';
import { invoke, isTauri } from '@tauri-apps/api/core';

import { loadWorkspaceConfig } from '../sync/workspace-config';

/** Строка журнала workspace-mcp: действие, решение и объяснение агента. */
export interface LaunchJournalEntry {
    time: string;
    tool: string;
    path: string;
    action: string;
    field?: string;
    decision: 'auto' | 'review' | 'deny';
    reason: string;
    why: string;
}

export interface LaunchJob {
    agent: WorkspaceAgent;
    target: LaunchTarget;
    login: string;
    prompt: string;
    /** Тексты рабочей копии — только демо: в нём агент работает в памяти. */
    files: ReadonlyMap<string, string>;
    /** Секунды; Rust ограничивает 10…900. */
    timeout?: number;
    /** Конфиг агента вместо `agents/<имя>.yml` — пробный запуск (P-36). */
    config?: string;
    /** События кодовых репозиториев для `git_events` (P-37). */
    events?: readonly CodeEvent[];
}

/** Черновик агента: итог, новые тексты файлов, журнал. Рабочая копия не тронута. */
export interface LaunchResult {
    summary: string;
    files: Map<string, string>;
    journal: LaunchJournalEntry[];
}

/** Запуск агента пространства из приложения (P-33). */
export interface AgentLauncher {
    launch(kind: AgentKind, job: LaunchJob): Promise<LaunchResult>;
}

function rustMessage(error: unknown): string {
    if (error && typeof error === 'object' && 'message' in error) return String(error.message);
    return String(error);
}

function summaryOf(value: unknown): string {
    const summary = (value as { summary?: unknown } | null)?.summary;
    return typeof summary === 'string' ? summary.trim() : '';
}

export class TauriLauncher implements AgentLauncher {
    async launch(kind: AgentKind, job: LaunchJob): Promise<LaunchResult> {
        const path = loadWorkspaceConfig()?.path;
        if (!path) throw new Error('Пространство не подключено');
        let done: {
            output: { stdout: string; stderr: string; code: number | null };
            files: Record<string, string>;
            journal: LaunchJournalEntry[];
        };
        try {
            done = await invoke('agent_launch', {
                path,
                kind,
                agent: job.agent.name,
                login: job.login,
                tools: job.agent.config.tools,
                prompt: job.prompt,
                schema: JSON.stringify(LAUNCH_SCHEMA),
                timeoutSecs: job.timeout ?? 600,
                config: job.config ?? null,
                events: job.events ? JSON.stringify(job.events) : null,
            });
        } catch (error) {
            throw new Error(rustMessage(error));
        }
        const parsed = parseAgentOutput(kind, done.output.stdout);
        const files = new Map(Object.entries(done.files));
        // Агент упал, но что-то записал — показываем черновик: человек сам решит.
        if (!parsed.ok && files.size === 0) {
            const detail = done.output.stderr.trim().split('\n').at(-1);
            throw new Error(
                detail && done.output.code !== 0 ? `${parsed.error}: ${detail}` : parsed.error,
            );
        }
        return {
            summary: parsed.ok ? summaryOf(parsed.value) : '',
            files,
            journal: done.journal,
        };
    }
}

/** Записанный вызов инструмента для демо: имя и аргументы (подставляется `{id}` задачи). */
export interface ReplayCall {
    tool: string;
    args: Record<string, unknown>;
}

/**
 * Записанные запуски для демо и e2e: агент «проигрывает» вызовы через настоящие инструменты
 * workspace-mcp — с теми же проверками прав и журналом. Нет записи — только чтение задачи.
 */
export const DEMO_REPLAYS: Record<string, ReplayCall[]> = {
    triage: [
        { tool: 'read_task', args: { id: '{id}' } },
        {
            tool: 'update_task',
            args: {
                id: '{id}',
                fields: { tags: ['{tags}', 'акт'] },
                why: 'Задача про подписание акта — добавляю тег «акт», чтобы она находилась вместе с похожими.',
            },
        },
        {
            tool: 'update_task',
            args: {
                id: '{id}',
                fields: { epic: 'EPIC-008' },
                why: 'По описанию задача ближе к эпику приёмки работ.',
            },
        },
        {
            tool: 'comment',
            args: {
                target: '{id}',
                text: 'Проверил дубли: похожих открытых задач нет.',
                why: 'Отчёт триажа для исполнителя.',
            },
        },
    ],
    statuses: [
        { tool: 'read_task', args: { id: '{id}' } },
        {
            tool: 'update_task',
            args: {
                id: '{id}',
                fields: { status: 'in-review' },
                why: 'В комментариях задачи — ссылка на открытый PR, работа ждёт ревью.',
            },
        },
        {
            tool: 'comment',
            args: {
                target: '{id}',
                text: 'Перевёл в «На ревью»: в обсуждении открыт PR. Вернуть статус — в карточке задачи.',
                why: 'Объяснение перевода для исполнителя.',
            },
        },
    ],
    decomposition: [
        { tool: 'read_task', args: { id: '{id}' } },
        {
            tool: 'create_task',
            args: {
                title: 'Схема данных и миграция',
                type: 'feature',
                fields: { parent: '{id}', estimate: 2 },
                body: '## Критерии приёмки\n\n- Миграция проходит на копии продовой базы.\n',
                why: 'Первый шаг: без схемы данных остальное не начать. Оценка — как у похожих миграций.',
            },
        },
        {
            tool: 'create_task',
            args: {
                title: 'Логика и интерфейс по спецификации',
                type: 'feature',
                fields: { parent: '{id}', estimate: 3, blocked_by: ['{draft:0}'] },
                body: '## Критерии приёмки\n\n- Сценарии из спецификации проходят e2e.\n',
                why: 'Основная работа; ждёт схему данных.',
            },
        },
    ],
    digest: [
        { tool: 'list_tasks', args: { filter: 'status:in-progress' } },
        {
            tool: 'edit_doc',
            args: {
                path: 'docs/daily/{date}.md',
                title: 'Сводка за {date}',
                section: 'Сводка',
                content:
                    '**Сделано:** закрытых задач за вчера нет.\n\n**В работе:** [[TASK-0142]] ждёт [[TASK-0139]].\n\n**Зависли:** нет.\n\n> Для чата: спринт идёт по плану, в фокусе выплаты через СБП.',
                why: 'Ежедневная сводка: что сделано, что в работе, что зависло.',
            },
        },
    ],
};

/**
 * Демо без агента (веб-сборка, e2e): workspace-mcp в памяти поверх текстов демо, черновик — отдельно.
 * `?launch=fail` — агент падает.
 */
export class DemoLauncher implements AgentLauncher {
    /** Последний запуск — для проверок в e2e. */
    lastJob: LaunchJob | null = null;

    async launch(_kind: AgentKind, job: LaunchJob): Promise<LaunchResult> {
        this.lastJob = job;
        if (new URLSearchParams(globalThis.location?.search ?? '').get('launch') === 'fail')
            throw new Error('Агент завершился с ошибкой: демо');
        const { MemoryFs, MemoryJournal, OverlayFs, WorkspaceContext, WorkspaceTools } =
            await import('@pixo/mcp/core');
        const draft = new MemoryFs();
        const journal = new MemoryJournal();
        const tools = new WorkspaceTools(
            new WorkspaceContext({
                fs: new OverlayFs(new MemoryFs(new Map(job.files)), draft),
                actor: { kind: 'agent', name: job.agent.name, login: job.login },
                journal,
                ...(job.events ? { events: job.events } : {}),
            }),
        );
        const target = job.target;
        const id =
            target.kind === 'task'
                ? target.id
                : target.kind === 'trial'
                  ? (target.tasks[0]?.id ?? '')
                  : '';
        const date = (target.kind !== 'task' && target.date) || '';
        let tags: string[] = [];
        const done: string[] = [];
        // Номера созданных черновиков — для ссылок `{draft:N}` в следующих вызовах.
        const drafts: string[] = [];
        for (const call of DEMO_REPLAYS[job.agent.name] ?? [{ tool: 'read_task', args: { id } }]) {
            if (!job.agent.config.tools.includes(call.tool as never)) continue;
            const json = JSON.stringify(call.args)
                .replaceAll('{id}', id)
                .replaceAll('{date}', date)
                .replace(/\{draft:(\d+)\}/g, (_m, n: string) => drafts[Number(n)] ?? '');
            const args = JSON.parse(json) as Record<string, unknown>;
            const fields = args.fields as Record<string, unknown> | undefined;
            if (fields && Array.isArray(fields.tags)) {
                const wanted = (fields.tags as unknown[]).filter(
                    (t): t is string => typeof t === 'string' && t !== '{tags}',
                );
                fields.tags = [...new Set([...tags, ...wanted])];
            }
            try {
                const result = (await callTool(tools, call.tool, args)) as {
                    frontmatter?: { tags?: unknown };
                    id?: unknown;
                };
                if (call.tool === 'create_task' && typeof result.id === 'string')
                    drafts.push(result.id);
                if (call.tool === 'read_task' && Array.isArray(result.frontmatter?.tags))
                    tags = result.frontmatter.tags.filter(
                        (t): t is string => typeof t === 'string',
                    );
                if (call.tool !== 'read_task') done.push(call.tool);
            } catch {
                // Отказ инструмента уже в журнале — агент идёт дальше, как настоящий.
            }
        }
        return {
            summary:
                done.length > 0
                    ? `Демо-запуск: ${done.length} изменени${done.length === 1 ? 'е' : 'я'} на ${id || 'пространстве'}.`
                    : 'Демо-запуск: менять нечего.',
            files: new Map(draft.files),
            journal: journal.entries,
        };
    }
}

/** Вызов инструмента по имени MCP. */
function callTool(tools: WorkspaceTools, name: string, args: Record<string, unknown>): unknown {
    const input = args as never;
    switch (name) {
        case 'read_task':
            return tools.readTask(input);
        case 'read_doc':
            return tools.readDoc(input);
        case 'list_tasks':
            return tools.listTasks(input);
        case 'update_task':
            return tools.updateTask(input);
        case 'create_task':
            return tools.createTask(input);
        case 'comment':
            return tools.comment(input);
        case 'edit_doc':
            return tools.editDoc(input);
        default:
            throw new Error(`Нет инструмента ${name} в демо`);
    }
}

export function createLauncher(): AgentLauncher {
    if (isTauri()) return new TauriLauncher();
    const demo = new DemoLauncher();
    (globalThis as { __pixoLaunch?: DemoLauncher }).__pixoLaunch = demo;
    return demo;
}
