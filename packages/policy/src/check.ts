import {
    checkArtifactHtml,
    checkFileData,
    detectFileKind,
    parseDataFile,
    readFrontmatter,
    type Workspace,
    workspaceSchema,
} from '@pixo/core';
import { parseYaml } from '@pixo/core';

import { type Action, CONFIG_PATHS, fileActions } from './actions';
import { matchesAny } from './glob';
import { readAccess, type RoleRules, rulesFor } from './rules';

export type Decision = 'auto' | 'review' | 'deny';

export interface ActionDecision extends Action {
    decision: Decision;
    reason: string;
    /** Кто сделал (коммиты бота): `agent:<имя>` или «бот». */
    by?: string;
    /** Короткий хэш коммита (коммиты бота). */
    commit?: string;
}

export interface PolicyReport {
    /** Итог: хотя бы один `deny` → `deny`, иначе хотя бы один `review` → `review`, иначе `auto`. */
    decision: Decision;
    author: string | null;
    /** Роль человека; `agent` — проверялись коммиты бота агентов. */
    role: string | null;
    actions: ActionDecision[];
    /** Ревьюеры из `notify` агентов (только для коммитов бота). */
    notify?: string[];
}

/** Изменения для проверки: файлы базовой ветки и что стало. */
export interface PolicyInput {
    /** Правила (`access.yml`, `workspace.yml`) читаются отсюда — из базовой ветки, не из изменений. */
    base: ReadonlyMap<string, string>;
    /** Изменённые пути → новый текст (`null` — удалён). */
    changes: ReadonlyMap<string, string | null>;
    /** Логин автора изменений; `null` — неизвестен. */
    author: string | null;
}

const RANK: Record<Decision, number> = { auto: 0, review: 1, deny: 2 };

function worst(decisions: readonly Decision[]): Decision {
    return decisions.reduce<Decision>((a, b) => (RANK[b] > RANK[a] ? b : a), 'auto');
}

function str(value: unknown): string | null {
    return typeof value === 'string' && value !== '' ? value : null;
}

function workspaceFrom(base: ReadonlyMap<string, string>): Workspace | undefined {
    const text = base.get('workspace.yml');
    const parsed = text ? parseYaml(text) : null;
    const result = parsed?.success ? workspaceSchema.safeParse(parsed.file.data) : null;
    return result?.success ? result.data : undefined;
}

/** Файл проходит схему? Сообщение об ошибке или `null`. */
export function schemaError(
    path: string,
    text: string,
    workspace: Workspace | undefined,
): string | null {
    if (detectFileKind(path) === null) return null;
    if (path.endsWith('.artifact.html')) {
        const result = checkArtifactHtml(text);
        return result.success ? null : `артефакт: ${result.issues[0]?.message ?? 'ошибка'}`;
    }
    const parsed = parseDataFile(path, text);
    if (!parsed.success) return `не читается: ${parsed.issues[0]?.message ?? 'ошибка разбора'}`;
    const value = parsed.value;
    const content = value.format === 'artifact' ? null : value.file.data;
    const check = checkFileData(path, content, { workspace });
    return check.success
        ? null
        : `не проходит схему: ${check.issues.map((i) => `${i.path.join('.') || 'файл'} — ${i.message}`).join('; ')}`;
}

function canWrite(rules: RoleRules, path: string): boolean {
    return matchesAny(path, rules.paths.write) && !matchesAny(path, rules.paths.deny);
}

/** Решение по одному действию человека с ролью. */
function decide(
    action: Action,
    rules: RoleRules,
    login: string,
): { decision: Decision; reason: string } {
    const { path } = action;
    const observer = rules.role === 'observer';
    const propose = (reason: string) =>
        observer ? { decision: 'deny' as const, reason } : { decision: 'review' as const, reason };

    if (matchesAny(path, CONFIG_PATHS))
        return observer
            ? { decision: 'deny', reason: 'наблюдатель не меняет настройки' }
            : { decision: 'review', reason: 'настройки — только через MR с утверждением админа' };

    // Комментарии: свои — пишем, чужие — правит и удаляет только админ.
    if (detectFileKind(path) === 'comment') {
        const author = str(readFrontmatter(action.before ?? action.after ?? '')?.data.author);
        if (action.name === 'comment.create') {
            return author === login
                ? { decision: 'auto', reason: 'свой комментарий' }
                : { decision: 'deny', reason: `автор комментария ${author ?? '—'} — не вы` };
        }
        if (author === login || rules.role === 'admin')
            return { decision: 'auto', reason: author === login ? 'свой комментарий' : 'админ' };
        return {
            decision: 'deny',
            reason: 'чужой комментарий правит и удаляет только автор или админ',
        };
    }

    if (!canWrite(rules, path)) return propose(`роль ${rules.role} не меняет ${path}`);

    if (action.name === 'task.create' && !rules.tasks.create)
        return propose(`роль ${rules.role} не создаёт задачи`);
    if (action.field) {
        const field = action.field;
        if (field === 'created_by' || field === 'id' || field === 'created')
            return { decision: 'deny', reason: `поле ${field} не меняется` };
        if (field === 'assignee') {
            const was = str(readFrontmatter(action.before ?? '')?.data.assignee);
            const now = str(readFrontmatter(action.after ?? '')?.data.assignee);
            if (rules.tasks.assignee === 'any')
                return { decision: 'auto', reason: 'назначает любого' };
            if (
                rules.tasks.assignee === 'self' &&
                (now === login || (now === null && was === login))
            )
                return { decision: 'auto', reason: 'назначает себя' };
            return propose(
                rules.tasks.assignee === 'self'
                    ? 'назначать можно только себя'
                    : 'роль не назначает исполнителей',
            );
        }
        if (rules.tasks.fields !== null && !rules.tasks.fields.includes(field))
            return propose(`поле ${field} — через MR`);
    }
    return { decision: 'auto', reason: `роль ${rules.role}` };
}

/**
 * policy-check для людей (модель доступа ТЗ): дифф → действия → `auto`, `review` или `deny` по роли
 * автора из `access.yml` базовой ветки. Файл, не прошедший схему, — всегда `deny`.
 */
export function checkChanges(input: PolicyInput): PolicyReport {
    const workspace = workspaceFrom(input.base);
    const isConfig = (path: string) => matchesAny(path, CONFIG_PATHS);
    const actions = [...input.changes].flatMap(([path, after]) =>
        fileActions(path, input.base.get(path) ?? null, after, isConfig),
    );
    const { access, error } = readAccess(input.base.get('access.yml') ?? null);
    const rules = access && input.author ? rulesFor(access, input.author) : null;
    const noRole =
        error ??
        (input.author === null ? 'автор не определён' : `${input.author} нет в access.yml`);

    const decided: ActionDecision[] = actions.map((action) => {
        if (action.after !== null) {
            const problem = schemaError(action.path, action.after, workspace);
            if (problem) return { ...action, decision: 'deny', reason: problem };
        }
        if (!rules || !input.author) return { ...action, decision: 'deny', reason: noRole };
        return { ...action, ...decide(action, rules, input.author) };
    });
    return {
        decision: worst(decided.map((a) => a.decision)),
        author: input.author,
        role: rules?.role ?? null,
        actions: decided,
    };
}

/** Пути, которые не проходят без утверждения (`review`) и которые нельзя вовсе (`deny`). */
export function pathsBy(report: PolicyReport, decision: Decision): string[] {
    return [...new Set(report.actions.filter((a) => a.decision === decision).map((a) => a.path))];
}
