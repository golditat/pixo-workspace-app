import {
    type Agent,
    agentSchema,
    aiIgnoreDeny,
    type CodeEvent,
    draftUlid,
    isTaskPath,
    parseYaml,
    readFrontmatter,
    type StatusInfo,
    workspacePrioritization,
    workspaceSchema,
    workspaceStatuses,
} from '@pixo/core';
import {
    type Action,
    agentDecision,
    agentReadProblem,
    type AgentRules,
    checkChanges,
    CONFIG_PATHS,
    type Decision,
    fileActions,
    matchesAny,
    readAccess,
    rulesFor,
    schemaError,
} from '@pixo/policy';

import { normalizePath, ToolError, type WorkspaceFs } from './fs';

/**
 * Кто действует: агент по своему конфигу, человек через локального агента или агент, которого
 * запустил человек из приложения (`login`) — тогда действует более строгое из двух.
 */
export type Actor =
    { kind: 'agent'; name: string; login?: string } | { kind: 'person'; login: string };

const RANK: Record<Decision, number> = { auto: 0, review: 1, deny: 2 };

/** Строка журнала запуска: каждое действие с решением и объяснением агента (`why`). */
export interface JournalEntry {
    time: string;
    tool: string;
    path: string;
    action: string;
    field?: string;
    decision: Decision;
    reason: string;
    why: string;
}

export interface JournalSink {
    append(entry: JournalEntry): void;
}

export class MemoryJournal implements JournalSink {
    readonly entries: JournalEntry[] = [];

    append(entry: JournalEntry): void {
        this.entries.push(entry);
    }
}

export interface ContextOptions {
    fs: WorkspaceFs;
    actor: Actor;
    journal: JournalSink;
    now?: () => number;
    /** События кодовых репозиториев, которые передало приложение (P-37) — для `git_events`. */
    events?: readonly CodeEvent[];
}

function iso(ms: number): string {
    return new Date(ms).toISOString().replace(/\.\d{3}Z$/, 'Z');
}

/**
 * Контекст запуска workspace-mcp: конфиги читаются один раз при старте (правила — из рабочей
 * копии на момент запуска, правки агента их не меняют), каждое чтение и запись проверяется.
 */
export class WorkspaceContext {
    readonly fs: WorkspaceFs;
    readonly actor: Actor;
    readonly now: () => number;
    readonly events: readonly CodeEvent[];
    readonly agent: Agent | null;
    readonly statuses: StatusInfo[];
    readonly prioritization: ReturnType<typeof workspacePrioritization>;
    readonly workspace: ReturnType<typeof workspaceSchema.safeParse>['data'];
    private readonly journal: JournalSink;
    private readonly rules: AgentRules | null;
    private readonly aiIgnore: string[];
    /** Файлы правил на старте — база для policy-check человека. */
    private readonly base: Map<string, string>;
    private changes = 0;
    /** У запустившего человека есть роль в `access.yml`. */
    private readonly hasRole: boolean;

    constructor(options: ContextOptions) {
        this.fs = options.fs;
        this.actor = options.actor;
        this.journal = options.journal;
        this.now = options.now ?? (() => Date.now());
        this.events = options.events ?? [];
        const yml = this.fs.read('workspace.yml');
        this.statuses = workspaceStatuses(yml);
        this.prioritization = workspacePrioritization(yml);
        const parsed = yml ? parseYaml(yml) : null;
        this.workspace = parsed?.success
            ? workspaceSchema.safeParse(parsed.file.data).data
            : undefined;
        const aiIgnore = this.fs.read('.aiignore');
        this.aiIgnore = aiIgnoreDeny(aiIgnore);
        this.base = new Map(
            ['workspace.yml', 'access.yml']
                .map((p) => [p, this.fs.read(p)] as const)
                .filter((e): e is readonly [string, string] => e[1] !== null),
        );
        const login = options.actor.login;
        const access = readAccess(this.base.get('access.yml') ?? null).access;
        this.hasRole = Boolean(login && access && rulesFor(access, login));
        if (options.actor.kind === 'agent') {
            const name = options.actor.name;
            if (!/^[a-z0-9][a-z0-9-]*$/.test(name))
                throw new ToolError(`Недопустимое имя агента: ${name}`);
            const text = this.fs.read(`agents/${name}.yml`);
            if (text === null) throw new ToolError(`Нет конфига агента agents/${name}.yml`);
            const raw = parseYaml(text);
            const config = raw.success ? agentSchema.safeParse(raw.file.data) : null;
            if (!config?.success)
                throw new ToolError(`Конфиг agents/${name}.yml не проходит схему`);
            if (config.data.enabled === false) throw new ToolError(`Агент ${name} выключен`);
            this.agent = config.data;
            this.rules = { name, config: config.data, aiIgnore };
        } else {
            this.agent = null;
            this.rules = null;
        }
    }

    /** Подпись в задачах и комментариях: `agent:<имя>` (и когда запустил человек) или логин. */
    get author(): string {
        return this.actor.kind === 'agent' ? `agent:${this.actor.name}` : this.actor.login;
    }

    /** Инструменты, доступные в этом запуске. */
    allows(tool: string): boolean {
        return this.agent ? (this.agent.tools as readonly string[]).includes(tool) : true;
    }

    /** Причина, почему путь читать нельзя, или `null`. */
    readProblem(path: string): string | null {
        if (this.rules) return agentReadProblem(this.rules, path);
        return matchesAny(path, this.aiIgnore) ? `${path} закрыт .aiignore` : null;
    }

    /** Прочитать с проверкой; нет файла — ошибка. */
    read(input: string): { path: string; text: string } {
        const path = normalizePath(input);
        const problem = this.readProblem(path);
        if (problem) throw new ToolError(`Чтение запрещено: ${problem}`);
        const text = this.fs.read(path);
        if (text === null) throw new ToolError(`Нет файла ${path}`);
        return { path, text };
    }

    /** Файлы, которые можно читать. */
    readable(): string[] {
        return this.fs.list().filter((path) => this.readProblem(path) === null);
    }

    /**
     * Открытые задачи, которые ждут эту (`blocked_by` с её номером или `draft:<ulid>`).
     * По рабочей копии с черновиком запуска.
     */
    waitingFor(path: string, text: string): string[] {
        const ulid = draftUlid(path);
        const self = ulid ? `draft:${ulid}` : readFrontmatter(text)?.data.id;
        if (typeof self !== 'string' || !self) return [];
        const finals = new Set(this.statuses.filter((s) => s.final).map((s) => s.id));
        const waiting: string[] = [];
        for (const other of this.fs.list()) {
            if (other === path || !isTaskPath(other)) continue;
            const data = readFrontmatter(this.fs.read(other) ?? '')?.data;
            if (!data || finals.has(String(data.status)) || data.duplicate_of) continue;
            if (Array.isArray(data.blocked_by) && data.blocked_by.includes(self))
                waiting.push(typeof data.id === 'string' ? data.id : other);
        }
        return waiting.sort();
    }

    /**
     * Встроенное правило (ТЗ, «Встроенные агенты»): перевод в закрытый статус задачи, которую
     * кто-то ждёт, — только ревью, даже если политика агента разрешает статус сам.
     */
    private closingBlocker(
        action: Action,
        decided: { decision: Decision; reason: string },
    ): { decision: Decision; reason: string } {
        if (action.name !== 'task.update.status' || decided.decision !== 'auto') return decided;
        const status = readFrontmatter(action.after ?? '')?.data.status;
        if (!this.statuses.some((s) => s.final && s.id === status)) return decided;
        const waiting = this.waitingFor(action.path, action.after ?? '');
        if (waiting.length === 0) return decided;
        return {
            decision: 'review',
            reason: `задачу ждут ${waiting.join(', ')}: закрытие — на ревью`,
        };
    }

    private decide(
        path: string,
        before: string | null,
        after: string,
    ): (Action & { decision: Decision; reason: string })[] {
        const actions = fileActions(path, before, after, (p) => matchesAny(p, CONFIG_PATHS));
        const login = this.actor.login;
        let person: (Action & { decision: Decision; reason: string })[] = [];
        if (login) {
            const base = new Map(this.base);
            if (before !== null) base.set(path, before);
            person = checkChanges({
                base,
                changes: new Map([[path, after]]),
                author: login,
            }).actions;
        }
        if (!this.rules) return person;
        const rules = this.rules;
        return actions.map((action) => {
            const agent = this.closingBlocker(action, agentDecision(action, rules));
            // Агент, запущенный человеком: решение человека по тому же действию, если строже.
            // Комментарий агента подписан `agent:<имя>`, поэтому для человека важна только роль:
            // комментировать может любой участник.
            const own = action.name.startsWith('comment.')
                ? this.hasRole
                    ? undefined
                    : person.find((p) => p.name === action.name)
                : person.find((p) => p.name === action.name && p.field === action.field);
            return own && RANK[own.decision] > RANK[agent.decision]
                ? { ...action, decision: own.decision, reason: `${login}: ${own.reason}` }
                : { ...action, ...agent };
        });
    }

    /**
     * Записать файл с проверкой: схема, правила агента или роли человека, лимит изменений.
     * Любой `deny` — отказ целиком; в журнал пишутся и отказы. Вернёт решения по действиям.
     */
    write(
        tool: string,
        input: string,
        after: string,
        why: string,
    ): { path: string; decisions: { action: string; decision: Decision; reason: string }[] } {
        const path = normalizePath(input);
        const reason = why.trim();
        if (!reason) throw new ToolError('Нужно объяснение why: что меняете и почему');
        const before = this.fs.read(path);
        if (before === after) throw new ToolError(`В ${path} ничего не меняется`);
        const time = iso(this.now());
        // Сначала правила (служебные пути, поля, политика), потом схема файла.
        const decided: (Action & { decision: Decision; reason: string })[] = this.decide(
            path,
            before,
            after,
        );
        const problem = schemaError(path, after, this.workspace);
        if (problem)
            decided.push({
                name: 'file.write',
                path,
                before,
                after,
                decision: 'deny',
                reason: problem,
            });
        const log = (decision: Decision, entryReason: string, action: string, field?: string) =>
            this.journal.append({
                time,
                tool,
                path,
                action,
                ...(field ? { field } : {}),
                decision,
                reason: entryReason,
                why: reason,
            });
        const denied = decided.filter((d) => d.decision === 'deny');
        if (denied.length > 0) {
            for (const d of denied) log('deny', d.reason, d.name, d.field);
            throw new ToolError(`Отклонено: ${denied.map((d) => d.reason).join('; ')}`);
        }
        const limit = this.agent?.limits?.max_changes_per_run;
        if (limit !== undefined && this.changes >= limit) {
            log('deny', `лимит изменений за запуск: ${limit}`, 'limit');
            throw new ToolError(`Лимит изменений за запуск исчерпан (${limit})`);
        }
        this.fs.write(path, after);
        this.changes += 1;
        for (const d of decided) log(d.decision, d.reason, d.name, d.field);
        return {
            path,
            decisions: decided.map((d) => ({
                action: d.name,
                decision: d.decision,
                reason: d.reason,
            })),
        };
    }
}
