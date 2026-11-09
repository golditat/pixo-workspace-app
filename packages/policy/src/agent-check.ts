import { type Access, agentSchema, parseYaml, type Workspace, workspaceSchema } from '@pixo/core';

import { CONFIG_PATHS, fileActions } from './actions';
import { agentDecision, type AgentRules } from './agents';
import { type ActionDecision, type Decision, type PolicyReport, schemaError } from './check';
import { matchesAny } from './glob';

/**
 * policy-check для коммитов бота агентов (ТЗ, policy-check, п. 3): каждый коммит — от агента из
 * трейлера `Agent:`, по его конфигу из базовой ветки. Коммит бота без трейлера — `deny`.
 */

/** Трейлер с именем агента (`Agent: triage`). */
export const AGENT_TRAILER = 'agent';
/** Локальный агент человека: его коммиты — действия самого человека, не бота. */
export const LOCAL_AGENT = 'claude-code-local';
/** Откат от policy-check (MR после обхода правил в main) — утверждает админ. */
export const REVERT_AGENT = 'policy-check';

/**
 * Трейлеры сообщения коммита: последний абзац (не тема), строки `Ключ: значение`. Ключи — в нижнем
 * регистре, значения по порядку.
 */
export function parseTrailers(message: string): Map<string, string[]> {
    const result = new Map<string, string[]>();
    const paragraphs = message.trim().split(/\r?\n\s*\r?\n/);
    if (paragraphs.length < 2) return result;
    for (const line of (paragraphs.at(-1) ?? '').split(/\r?\n/)) {
        const match = /^([A-Za-z0-9][A-Za-z0-9-]*):\s*(\S.*?)\s*$/.exec(line);
        if (!match) continue;
        const key = (match[1] ?? '').toLowerCase();
        result.set(key, [...(result.get(key) ?? []), match[2] ?? '']);
    }
    return result;
}

export interface FileChange {
    before: string | null;
    after: string | null;
}

export interface BotCommit {
    sha: string;
    message: string;
    /** Merge-коммит: в `changes` — только его собственные правки (`git diff-tree --cc`). */
    merge: boolean;
    changes: ReadonlyMap<string, FileChange>;
}

export interface AgentCheckInput {
    /** Файлы базовой ветки: `agents/*.yml`, `.aiignore`, `workspace.yml`, `access.yml`. */
    base: ReadonlyMap<string, string>;
    commits: readonly BotCommit[];
}

const RANK: Record<Decision, number> = { auto: 0, review: 1, deny: 2 };

type Loaded = { rules: AgentRules; notify: string[] } | { problem: string };

/** Конфиг агента из базовой ветки — даже если проверяемые коммиты его меняют. */
function loadAgent(base: ReadonlyMap<string, string>, name: string): Loaded {
    if (!/^[a-z0-9][a-z0-9-]*$/.test(name)) return { problem: `недопустимое имя агента ${name}` };
    const text = base.get(`agents/${name}.yml`);
    if (text === undefined) return { problem: `нет agents/${name}.yml в базовой ветке` };
    const raw = parseYaml(text);
    const config = raw.success ? agentSchema.safeParse(raw.file.data) : null;
    if (!config?.success) return { problem: `agents/${name}.yml не проходит схему` };
    if (config.data.enabled === false) return { problem: `агент ${name} выключен` };
    return {
        rules: { name, config: config.data, aiIgnore: base.get('.aiignore') ?? null },
        notify: config.data.notify ?? [],
    };
}

function workspaceFrom(base: ReadonlyMap<string, string>): Workspace | undefined {
    const text = base.get('workspace.yml');
    const parsed = text ? parseYaml(text) : null;
    const result = parsed?.success ? workspaceSchema.safeParse(parsed.file.data) : null;
    return result?.success ? result.data : undefined;
}

export function checkAgentCommits(input: AgentCheckInput): PolicyReport {
    const workspace = workspaceFrom(input.base);
    const isConfig = (path: string) => matchesAny(path, CONFIG_PATHS);
    const agents = new Set<string>();
    const notify = new Set<string>();
    const decided: ActionDecision[] = [];

    for (const commit of input.commits) {
        const commitId = commit.sha.slice(0, 8);
        const names = [...new Set(parseTrailers(commit.message).get(AGENT_TRAILER) ?? [])];
        const name = names.length === 1 ? (names[0] ?? '') : null;
        let verdict: ((a: ActionDecision) => { decision: Decision; reason: string }) | null = null;
        let problem: string | null = null;
        if (commit.merge)
            verdict = () => ({
                decision: 'review',
                reason: 'merge-коммит бота с собственными правками — утверждает человек',
            });
        else if (names.length === 0) problem = 'коммит бота без трейлера Agent:';
        else if (name === null) problem = `несколько агентов в одном коммите: ${names.join(', ')}`;
        else if (name === LOCAL_AGENT) problem = `${LOCAL_AGENT} — агент человека, не бота`;
        else if (name === REVERT_AGENT)
            verdict = () => ({
                decision: 'review',
                reason: 'откат policy-check — утверждает админ',
            });
        else {
            const loaded = loadAgent(input.base, name);
            if ('problem' in loaded) problem = loaded.problem;
            else {
                const { rules } = loaded;
                for (const login of loaded.notify) notify.add(login);
                verdict = (action) => agentDecision(action, rules);
            }
        }
        const by = name && !commit.merge ? `agent:${name}` : 'бот';
        if (name && !commit.merge) agents.add(name);

        for (const [path, { before, after }] of commit.changes) {
            for (const action of fileActions(path, before, after, isConfig)) {
                const base = { ...action, by, commit: commitId };
                const schema = after === null ? null : schemaError(path, after, workspace);
                if (schema) decided.push({ ...base, decision: 'deny', reason: schema });
                else if (problem) decided.push({ ...base, decision: 'deny', reason: problem });
                else if (verdict)
                    decided.push({
                        ...base,
                        ...verdict({ ...base, decision: 'deny', reason: '' }),
                    });
            }
        }
    }
    const decision = decided.reduce<Decision>(
        (a, b) => (RANK[b.decision] > RANK[a] ? b.decision : a),
        'auto',
    );
    return {
        decision,
        author: agents.size > 0 ? [...agents].map((n) => `agent:${n}`).join(', ') : 'бот',
        role: 'agent',
        actions: decided,
        notify: [...notify].sort(),
    };
}

/** Участники `access.yml` с ролью. */
export function membersWith(access: Access | null, role: string): string[] {
    if (!access) return [];
    return Object.entries(access.members)
        .filter(([, member]) => member.role === role)
        .map(([login]) => login)
        .sort();
}

/**
 * Кто ревьюит `review`: `notify` агентов, иначе лиды (ТЗ). Настройки и откаты policy-check — ещё и
 * админы (их утверждает админ). Никого — админы.
 */
export function reviewersFor(report: PolicyReport, access: Access | null): string[] {
    const pending = report.actions.filter((a) => a.decision === 'review');
    const result = new Set(report.notify ?? []);
    if (result.size === 0) for (const login of membersWith(access, 'lead')) result.add(login);
    const adminsNeeded = pending.some(
        (a) => matchesAny(a.path, CONFIG_PATHS) || a.by === `agent:${REVERT_AGENT}`,
    );
    if (adminsNeeded || result.size === 0)
        for (const login of membersWith(access, 'admin')) result.add(login);
    return [...result].sort();
}
