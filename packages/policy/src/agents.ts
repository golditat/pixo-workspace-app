import { type Agent, aiIgnoreDeny, readFrontmatter } from '@pixo/core';

import { type Action, CONFIG_PATHS } from './actions';
import type { Decision } from './check';
import { matchesAny } from './glob';

/**
 * Решение по действию агента (ТЗ, «Агенты»): сначала то, что запрещено всегда, «что бы ни было
 * в конфиге», — служебные пути, удаление файлов, `created_by`, чужие комментарии, `.aiignore`; потом
 * `access.write`; потом `policy` конфига (`auto | review | deny`, неперечисленное — `deny`).
 * Общая для workspace-mcp (каждый вызов) и policy-check агентских PR (P-32).
 */

/** Поля, которые не меняет никто. */
const FROZEN_FIELDS = new Set(['created_by', 'id', 'created']);

/** Синонимы действий из ТЗ: пометка дубликатом — поле `duplicate_of`. */
const ALIASES: Record<string, string> = { 'task.update.duplicate_of': 'task.mark_duplicate' };

/**
 * Политика для действия: точное имя, синоним, затем всё более общие `a.b.*`, `a.*`, `*`.
 * Нет подходящего ключа — `deny`.
 */
export function policyFor(policy: Readonly<Record<string, Decision>>, action: string): Decision {
    const names = ALIASES[action] ? [ALIASES[action], action] : [action];
    for (const name of names) if (policy[name]) return policy[name];
    const parts = action.split('.');
    for (let i = parts.length - 1; i > 0; i -= 1) {
        const key = `${parts.slice(0, i).join('.')}.*`;
        if (policy[key]) return policy[key];
    }
    return policy['*'] ?? 'deny';
}

export interface AgentRules {
    /** Имя файла конфига без `.yml` — автор `agent:<имя>`. */
    name: string;
    config: Pick<Agent, 'access' | 'policy'>;
    /** Текст `.aiignore` (правила .gitignore). */
    aiIgnore: string | null;
}

/** Агенту можно читать путь: `access.read` и не `.aiignore`. Вернёт причину отказа или `null`. */
export function agentReadProblem(rules: AgentRules, path: string): string | null {
    if (matchesAny(path, aiIgnoreDeny(rules.aiIgnore))) return `${path} закрыт .aiignore`;
    if (!matchesAny(path, rules.config.access.read)) return `${path} вне access.read`;
    return null;
}

export function agentDecision(
    action: Action,
    rules: AgentRules,
): { decision: Decision; reason: string } {
    const { path } = action;
    const deny = (reason: string) => ({ decision: 'deny' as const, reason });
    if (matchesAny(path, CONFIG_PATHS)) return deny(`${path} — служебный файл, агентам запрещён`);
    if (action.name === 'file.delete') return deny('агенты не удаляют файлы');
    if (matchesAny(path, aiIgnoreDeny(rules.aiIgnore))) return deny(`${path} закрыт .aiignore`);
    if (!matchesAny(path, rules.config.access.write ?? [])) return deny(`${path} вне access.write`);
    if (action.name === 'task.create') {
        const by = readFrontmatter(action.after ?? '')?.data.created_by;
        if (by !== `agent:${rules.name}`)
            return deny(`created_by ${typeof by === 'string' ? by : '—'} — не agent:${rules.name}`);
    }
    if (action.field && FROZEN_FIELDS.has(action.field))
        return deny(`поле ${action.field} не меняется`);
    if (action.name === 'comment.create' || action.name === 'comment.edit') {
        const author = readFrontmatter(action.before ?? action.after ?? '')?.data.author;
        if (author !== `agent:${rules.name}`) {
            const who = typeof author === 'string' ? author : '—';
            return deny(`комментарий от имени ${who} — не агента ${rules.name}`);
        }
    }
    const decision = policyFor(rules.config.policy, action.name);
    return {
        decision,
        reason:
            decision === 'deny'
                ? `политика агента: ${action.name} запрещено`
                : `политика агента: ${action.name} — ${decision}`,
    };
}
