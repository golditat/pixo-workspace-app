// Примеры из раздела «Формат данных» ТЗ. Данные выдуманные.
import type { Workspace } from '../../src';

export const workspace: Workspace = {
    version: 1,
    name: 'Pixo',
    task_prefix: 'TASK',
    statuses: [
        { id: 'backlog', label: 'Бэклог', tone: 'neutral' },
        { id: 'todo', label: 'К работе', tone: 'primary' },
        { id: 'in-progress', label: 'В работе', tone: 'success' },
        { id: 'in-review', label: 'На ревью', tone: 'violet' },
        { id: 'done', label: 'Готово', tone: 'neutral', final: true },
    ],
    transitions: { done: ['in-progress'] },
    types: ['feature', 'bug', 'chore'],
    prioritization: {
        framework: 'rice',
        fields: {
            reach: { label: 'Охват', min: 0 },
            impact: { label: 'Влияние', enum: [0.25, 0.5, 1, 2, 3] },
            confidence: { label: 'Уверенность', enum: [0.5, 0.8, 1] },
            effort: { label: 'Усилия', min: 0.5 },
        },
        formula: 'reach * impact * confidence / effort',
    },
    sprints: { length_days: 14, capacity_sp: 20 },
    ai: { monthly_limit_rub: 10000, model: 'claude-sonnet-5-5', embeddings: 'local' },
    integrations: {
        git_host: 'github',
        code_repos: ['pixo/pixo-backend', 'pixo/pixo-frontend'],
        messenger: { kind: 'telegram', chat: '[ID ЧАТА]' },
    },
    sections: [{ path: 'finance', repo: 'pixo/pixo-workspace-finance' }],
};

export const access = {
    members: {
        'maria-smirnova': { role: 'admin' },
        'ivan-petrov': { role: 'lead' },
        'alexey-k': { role: 'developer' },
        'olga-design': { role: 'observer' },
    },
    roles: {
        developer: {
            tasks: {
                create: true,
                fields: [
                    'title',
                    'body',
                    'type',
                    'status',
                    'estimate',
                    'tags',
                    'blocked_by',
                    'related',
                    'parent',
                    'due',
                ],
                assignee: 'self',
            },
            paths: { write: ['docs/**', 'tasks/**', 'comments/**'], deny: ['docs/adr/**'] },
        },
        observer: { paths: { write: ['comments/**'] } },
    },
};

export const agent = {
    name: 'Агент триажа',
    enabled: true,
    instructions: 'agents/triage.md',
    model: 'claude-sonnet-5-5',
    triggers: [{ on: 'task.created' }, { schedule: '0 6 * * 1-5' }, { manual: true }],
    access: { read: ['tasks/**', 'docs/**', 'comments/**'], write: ['tasks/**', 'comments/**'] },
    tools: ['search', 'read_doc', 'read_task', 'update_task', 'comment', 'find_duplicates'],
    policy: {
        'task.update.tags': 'auto',
        'task.update.type': 'auto',
        'task.update.epic': 'review',
        'task.update.body': 'review',
        'task.mark_duplicate': 'review',
        'comment.create': 'auto',
        '*': 'deny',
    },
    limits: { monthly_rub: 2000, max_changes_per_run: 20, max_runs_per_day: 50 },
    notify: ['ivan-petrov'],
};

export const task = {
    id: 'TASK-0142',
    title: 'Выплаты исполнителям через СБП',
    type: 'feature',
    status: 'in-progress',
    assignee: 'ivan-petrov',
    epic: 'EPIC-007',
    sprint: '2026-S22',
    estimate: 5,
    blocked_by: ['TASK-0139'],
    score: {
        reach: 400,
        impact: 2,
        confidence: { value: 0.8, source: 'ai' },
        effort: { value: 5, source: 'ai' },
    },
    created: '2026-10-20T09:14:00Z',
    updated: '2026-10-29T10:12:00Z',
    created_by: 'maria-smirnova',
};

export const comment = {
    author: 'agent:triage',
    created: '2026-10-29T10:12:00Z',
    reply_to: '20261029T094500Z-ivan-petrov',
};

export const sprint = {
    id: '2026-S22',
    start: '2026-10-26',
    end: '2026-11-08',
    goal: 'Выплаты через СБП',
    capacity_sp: 20,
    status: 'active',
};

export const doc = {
    title: 'Спецификация выплат через СБП',
    type: 'spec',
    owner: 'maria-smirnova',
    status: 'active',
    tags: ['выплаты', 'sbp'],
};

export const artifactMeta = {
    title: 'Калькулятор выплат',
    kind: 'calculator',
    data: ['tasks'],
    prompt: ['Калькулятор комиссии по сумме выплаты', 'Добавь переключатель НДС'],
    created_by: 'maria-smirnova',
};

export function artifactHtml(meta: unknown = artifactMeta, extra = ''): string {
    return `<!doctype html>
<html lang="ru">
<head>
<meta charset="utf-8">
<script type="application/json" id="artifact-meta">${JSON.stringify(meta)}</script>
<style>body { background: url(data:image/png;base64,AAAA); }</style>
${extra}
</head>
<body><img src="data:image/png;base64,AAAA" alt=""><a href="#total">Итог</a><script>workspace.tasks({});</script></body>
</html>`;
}

/** Копия объекта с изменёнными полями; `undefined` удаляет поле. */
export function withFields<T extends object>(
    base: T,
    patch: Record<string, unknown>,
): Record<string, unknown> {
    const result = { ...base } as Record<string, unknown>;
    for (const [key, value] of Object.entries(patch)) {
        if (value === undefined) delete result[key];
        else result[key] = value;
    }
    return result;
}
