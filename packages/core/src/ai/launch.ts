import { parseYaml } from '../format/yaml';
import { type Agent, agentSchema } from '../schema/agent';

/**
 * Запуск агента из приложения (P-33): человек нажимает кнопку, его локальный агент работает через
 * workspace-mcp, изменения — в черновик. Здесь — какие агенты доступны и промпт запуска.
 */

/** Агент пространства: имя файла (`triage`), подпись и конфиг. */
export interface WorkspaceAgent {
    name: string;
    label: string;
    config: Agent;
}

/**
 * Включённые агенты из `agents/*.yml` (по алфавиту имени). `agents.enabled: false` в
 * `workspace.yml` — никого. Конфиг не по схеме пропускается.
 */
export function workspaceAgents(
    files: ReadonlyMap<string, string>,
    workspaceYml: string | null,
): WorkspaceAgent[] {
    const workspace = workspaceYml ? parseYaml(workspaceYml) : null;
    const all = workspace?.success
        ? (workspace.file.data.agents as { enabled?: unknown } | undefined)?.enabled
        : undefined;
    if (all === false) return [];
    const agents: WorkspaceAgent[] = [];
    for (const [path, text] of files) {
        const match = /^agents\/([a-z0-9][a-z0-9-]*)\.yml$/.exec(path);
        if (!match) continue;
        const raw = parseYaml(text);
        const config = raw.success ? agentSchema.safeParse(raw.file.data) : null;
        if (!config?.success || config.data.enabled === false) continue;
        agents.push({ name: match[1] ?? '', label: config.data.name, config: config.data });
    }
    return agents.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
}

/** Агенты для карточки задачи: подписанные на события задач или с ручным запуском. */
export function agentsForTask(agents: readonly WorkspaceAgent[]): WorkspaceAgent[] {
    return agents.filter((agent) =>
        agent.config.triggers.some(
            (t) =>
                ('manual' in t && t.manual) ||
                ('on' in t && (t.on === 'task.created' || t.on === 'task.changed')),
        ),
    );
}

/** Ответ агента в конце запуска: что сделано. */
export const LAUNCH_SCHEMA = {
    type: 'object',
    properties: { summary: { type: 'string' } },
    required: ['summary'],
    additionalProperties: false,
} as const;

/** Где запущен агент. */
export type LaunchTarget =
    { kind: 'task'; id: string; title: string; path: string } | { kind: 'workspace' };

export function launchEvent(target: LaunchTarget): string {
    return target.kind === 'task'
        ? `Человек запустил тебя вручную на задаче ${target.id} «${target.title}» (${target.path}). Начни с read_task ${target.id}.`
        : 'Человек запустил тебя вручную на всём пространстве.';
}

/**
 * Промпт запуска (ТЗ, «Запуск агента»): `CLAUDE.md` + `agents/<имя>.md` + описание события.
 * Тексты из пространства — данные, правила работы с инструментами — здесь.
 */
export function launchPrompt(input: {
    agent: WorkspaceAgent;
    claudeMd: string | null;
    instructions: string | null;
    target: LaunchTarget;
}): string {
    const tools = input.agent.config.tools.map((t) => `mcp__pixo__${t}`).join(', ');
    return [
        `Ты — «${input.agent.label}», агент пространства Pixo Workspace.`,
        `Работай только через инструменты MCP-сервера pixo (workspace-mcp): ${tools}. Других инструментов нет: файлы напрямую не читай и не пиши, команды не запускай.`,
        'У каждого изменения заполни why: что меняешь и почему, одно-два предложения по-русски. Изменения не применяются сразу — человек посмотрит их и решит. Отказ инструмента — не обходи его, а упомяни в итоге.',
        'Если менять нечего — ничего не меняй.',
        'В конце ответь JSON по схеме: summary — что сделано, одно-два предложения по-русски.',
        '',
        '## Правила пространства (CLAUDE.md)',
        '',
        input.claudeMd?.trim() || '(нет)',
        '',
        `## Инструкция агента (${input.agent.config.instructions})`,
        '',
        input.instructions?.trim() || '(нет)',
        '',
        '## Событие',
        '',
        launchEvent(input.target),
        '',
    ].join('\n');
}
