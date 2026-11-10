import { readFrontmatter } from '../format/quick';
import { parseYaml, serializeYaml } from '../format/yaml';
import type { AGENT_EVENTS, POLICY_DECISIONS } from '../schema/agent';
import { type Agent, AGENT_KEY_ORDER, AGENT_TOOLS, agentSchema } from '../schema/agent';
import { slugify } from '../tree/ops';

/**
 * Экран 8 «Настройка агента» (P-36): форма поверх `agents/<имя>.yml`. Форма меняет только то,
 * что на ней есть; остальные поля конфига (`model`, `limits.monthly_rub`…) остаются как в файле.
 * Запись — точечная (`serializeYaml`), комментарии в файле сохраняются.
 */

export type PolicyDecision = (typeof POLICY_DECISIONS)[number];
export type AgentEvent = (typeof AGENT_EVENTS)[number];
export type AgentTool = (typeof AGENT_TOOLS)[number];

/** Действия на форме — как на макете; остальные ключи политики конфига добавляются строками ниже. */
export const POLICY_ROWS: readonly { key: string; label: string }[] = [
    { key: 'task.update.tags', label: 'Ставить теги' },
    { key: 'task.update.type', label: 'Менять тип задачи' },
    { key: 'task.update.epic', label: 'Назначать эпик' },
    { key: 'task.update.body', label: 'Дописывать описание' },
    { key: 'task.mark_duplicate', label: 'Отмечать дубли' },
    { key: 'comment.create', label: 'Комментировать' },
    { key: 'task.update.status', label: 'Менять статус' },
    { key: 'task.update.assignee', label: 'Назначать исполнителя' },
    { key: 'task.create', label: 'Создавать задачи' },
    { key: 'doc.edit', label: 'Править документы' },
];

/** Подписи других известных действий. */
const ACTION_LABELS: Record<string, string> = {
    'doc.create': 'Создавать документы',
    'task.update.parent': 'Назначать родителя',
    'task.update.estimate': 'Ставить оценку',
    'task.update.blocked_by': 'Ставить зависимости',
    'task.update.related': 'Связывать задачи',
    'task.update.sprint': 'Ставить спринт',
    'task.update.due': 'Ставить срок',
    'task.update.score': 'Ставить оценки приоритета',
    'task.update.title': 'Менять название',
    'artifact.write': 'Создавать артефакты',
};

export function actionLabel(key: string): string {
    return POLICY_ROWS.find((r) => r.key === key)?.label ?? ACTION_LABELS[key] ?? key;
}

export const EVENT_LABELS: Record<AgentEvent, string> = {
    'task.created': 'Новая задача',
    'task.changed': 'Изменение задачи',
    'pr.opened': 'Открыт PR',
    'pr.merged': 'Смёржен PR',
    'branch.created': 'Создана ветка',
};

/** Расписание сводок по умолчанию — будни 9:00 по Москве. */
export const DEFAULT_SCHEDULE = '0 6 * * 1-5';

export interface AgentForm {
    /** Имя файла без `.yml`; у нового агента — из названия. */
    name: string;
    label: string;
    enabled: boolean;
    events: AgentEvent[];
    /** Cron (UTC) или `null` — без расписания. */
    schedule: string | null;
    manual: boolean;
    read: string[];
    write: string[];
    /** Решения по действиям формы; `*` не показывается и остаётся `deny`. */
    policy: Record<string, PolicyDecision>;
    maxChanges: number | null;
    notify: string[];
    /** Текст `agents/<имя>.md`. */
    instructions: string;
}

/** Решение по ключу так, как его найдёт workspace-mcp: точный, затем `a.b.*`, `*`, иначе `deny`. */
function decisionFor(
    policy: Readonly<Record<string, PolicyDecision>>,
    key: string,
): PolicyDecision {
    if (policy[key]) return policy[key];
    const parts = key.split('.');
    for (let i = parts.length - 1; i > 0; i -= 1) {
        const wildcard = policy[`${parts.slice(0, i).join('.')}.*`];
        if (wildcard) return wildcard;
    }
    return policy['*'] ?? 'deny';
}

/** Строки «Что может делать»: действия макета, затем остальные ключи конфига (без `*`). */
export function policyRows(form: Pick<AgentForm, 'policy'>): { key: string; label: string }[] {
    const extra = Object.keys(form.policy)
        .filter((key) => key !== '*' && !POLICY_ROWS.some((r) => r.key === key))
        .sort();
    return [...POLICY_ROWS, ...extra.map((key) => ({ key, label: actionLabel(key) }))];
}

export function agentForm(name: string, config: Agent, instructions: string): AgentForm {
    const policy: Record<string, PolicyDecision> = {};
    for (const row of POLICY_ROWS) policy[row.key] = decisionFor(config.policy, row.key);
    for (const [key, decision] of Object.entries(config.policy))
        if (key !== '*') policy[key] = decision;
    const events: AgentEvent[] = [];
    let schedule: string | null = null;
    let manual = false;
    for (const t of config.triggers) {
        if ('on' in t) events.push(t.on);
        else if ('schedule' in t) schedule ??= t.schedule;
        else manual = true;
    }
    return {
        name,
        label: config.name,
        enabled: config.enabled !== false,
        events,
        schedule,
        manual,
        read: [...config.access.read],
        write: [...(config.access.write ?? [])],
        policy,
        maxChanges: config.limits?.max_changes_per_run ?? null,
        notify: [...(config.notify ?? [])],
        instructions,
    };
}

/** Новый агент: только ручной запуск, читает задачи, ничего не пишет. */
export function newAgentForm(label: string, taken: ReadonlySet<string>): AgentForm {
    const base = slugify(label) === 'document' ? 'agent' : slugify(label);
    let name = base;
    for (let i = 2; taken.has(name); i += 1) name = `${base}-${i}`;
    const policy: Record<string, PolicyDecision> = {};
    for (const row of POLICY_ROWS) policy[row.key] = 'deny';
    return {
        name,
        label: label.trim(),
        enabled: true,
        events: [],
        schedule: null,
        manual: true,
        read: ['tasks/**'],
        write: [],
        policy,
        maxChanges: 10,
        notify: [],
        instructions: '',
    };
}

/** Какие инструменты нужны действию — чтобы разрешённое на форме агент мог сделать. */
function toolsFor(key: string): AgentTool[] {
    if (key === 'comment.create') return ['comment'];
    if (key === 'task.create') return ['create_task', 'list_tasks'];
    if (key === 'task.mark_duplicate') return ['update_task', 'find_duplicates'];
    if (key.startsWith('task.update.')) return ['update_task'];
    if (key === 'doc.edit' || key === 'doc.create') return ['edit_doc', 'read_doc'];
    if (key === 'artifact.write') return ['write_artifact'];
    return [];
}

/**
 * Данные конфига из формы поверх прежних: неизвестные форме поля и инструменты сохраняются,
 * инструменты для разрешённых действий добавляются; ключи политики `deny`, совпадающие с `*`,
 * не пишутся — кроме строк, которые были в файле.
 */
export function agentData(
    form: AgentForm,
    previous: Record<string, unknown> | null,
): Record<string, unknown> {
    const prev = previous ?? {};
    const prevPolicy = (prev.policy ?? {}) as Record<string, PolicyDecision>;
    const policy: Record<string, PolicyDecision> = {};
    for (const [key, decision] of Object.entries(form.policy)) {
        if (decision === 'deny' && !(key in prevPolicy)) continue;
        policy[key] = decision;
    }
    policy['*'] = prevPolicy['*'] ?? 'deny';
    const triggers: Record<string, unknown>[] = [
        ...form.events.map((on) => ({ on })),
        ...(form.schedule ? [{ schedule: form.schedule }] : []),
        ...(form.manual ? [{ manual: true }] : []),
    ];
    const prevTools = Array.isArray(prev.tools) ? (prev.tools as AgentTool[]) : [];
    const wanted = new Set<AgentTool>([...prevTools, 'read_task']);
    for (const [key, decision] of Object.entries(form.policy))
        if (decision !== 'deny') for (const tool of toolsFor(key)) wanted.add(tool);
    const tools = AGENT_TOOLS.filter((t) => wanted.has(t));
    const prevLimits = (prev.limits ?? {}) as Record<string, unknown>;
    const limits = { ...prevLimits };
    if (form.maxChanges === null) delete limits.max_changes_per_run;
    else limits.max_changes_per_run = form.maxChanges;
    const prevAccess = (prev.access ?? {}) as Record<string, unknown>;
    const access: Record<string, unknown> = { ...prevAccess, read: [...form.read] };
    if (form.write.length > 0) access.write = [...form.write];
    else delete access.write;
    const data: Record<string, unknown> = {
        ...prev,
        name: form.label.trim(),
        enabled: form.enabled,
        instructions: `agents/${form.name}.md`,
        triggers,
        access,
        tools,
        policy,
    };
    if (Object.keys(limits).length > 0) data.limits = limits;
    else delete data.limits;
    if (form.notify.length > 0) data.notify = [...form.notify];
    else delete data.notify;
    return data;
}

/** Текст `agents/<имя>.yml` из формы: точечно поверх прежнего текста (`null` — новый файл). */
export function agentYaml(form: AgentForm, previousText: string | null): string {
    const parsed = previousText === null ? null : parseYaml(previousText);
    const source = parsed?.success ? parsed.file.source : null;
    return serializeYaml({ data: agentData(form, source?.data ?? null), source }, AGENT_KEY_ORDER);
}

/** Ошибки схемы конфига человеческим текстом: `путь: сообщение`. Пусто — можно сохранять. */
export function agentProblems(form: AgentForm, yaml: string): string[] {
    const problems: string[] = [];
    // Понятные сообщения по полям формы; ошибки схемы по этим же полям не повторяются.
    const covered = new Set<string>();
    const check = (ok: boolean, field: string, message: string) => {
        if (ok) return;
        problems.push(message);
        covered.add(field);
    };
    check(
        /^[a-z0-9][a-z0-9-]*$/.test(form.name),
        'instructions',
        'Имя файла агента — латиница, цифры и дефис',
    );
    check(form.label.trim() !== '', 'name', 'Нужно название агента');
    check(
        form.events.length > 0 || form.schedule !== null || form.manual,
        'triggers',
        'Нужен хотя бы один способ запуска',
    );
    check(form.read.length > 0, 'access', 'Нужен хотя бы один путь в «Читает»');
    const parsed = parseYaml(yaml);
    if (!parsed.success) return [...problems, ...parsed.issues.map((i) => i.message)];
    const result = agentSchema.safeParse(parsed.file.data);
    if (!result.success)
        for (const issue of result.error.issues) {
            const field = String(issue.path[0] ?? '');
            if (!covered.has(field))
                problems.push(`${issue.path.join('.') || 'конфиг'}: ${issue.message}`);
        }
    return [...new Set(problems)];
}

/** Задачи для пробного запуска: последние созданные с номером (до `limit`). */
export function latestTasks(
    texts: ReadonlyMap<string, string>,
    limit = 5,
): { id: string; title: string; path: string }[] {
    const tasks: { id: string; title: string; path: string; created: string }[] = [];
    for (const [path, text] of texts) {
        if (!/^tasks\/[^/]+\.md$/.test(path)) continue;
        const data = readFrontmatter(text)?.data;
        if (typeof data?.id !== 'string' || !data.id) continue;
        tasks.push({
            id: data.id,
            title: typeof data.title === 'string' ? data.title : data.id,
            path,
            created: typeof data.created === 'string' ? data.created : '',
        });
    }
    return tasks
        .sort((a, b) => (a.created < b.created ? 1 : a.created > b.created ? -1 : 0))
        .slice(0, limit)
        .map(({ created: _created, ...task }) => task);
}
