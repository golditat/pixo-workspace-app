import type { AgentEvent } from './agent-config';
import { type AgentForm, newAgentForm, type PolicyDecision } from './agent-config';

/** Рецепт агента: готовый каркас конфига, человек подправляет в обычной форме (E-01). */
export interface AgentRecipe {
    id: string;
    title: string;
    /** Одна строка — под карточкой в каталоге. */
    detail: string;
    events: AgentEvent[];
    schedule: string | null;
    read: string[];
    write: string[];
    policy: Record<string, PolicyDecision>;
    maxChanges: number | null;
    notify: string[];
    instructions: string;
}

const REVIEW_ME: PolicyDecision = 'review';

/** Каталог рецептов: у каждого — что делает, когда запускается и что можно. */
export const AGENT_RECIPES: readonly AgentRecipe[] = [
    {
        id: 'backlog-triage',
        title: 'Дежурный по бэклогу',
        detail: 'Разбирает новые задачи: теги, эпик, дубли; сомнительное — на ваше ревью.',
        events: ['task.created'],
        schedule: null,
        read: ['tasks/**', 'docs/**'],
        write: ['tasks/**'],
        policy: {
            'task.update.tags': 'auto',
            'task.update.epic': 'auto',
            'task.mark_duplicate': REVIEW_ME,
            'task.update.type': REVIEW_ME,
            'task.update.body': REVIEW_ME,
            'comment.create': 'auto',
        },
        maxChanges: 10,
        notify: [],
        instructions:
            '# Дежурный по бэклогу\n\nРазбирай новые задачи:\n\n1. Прочитай задачу и похожие открытые (по тегам и эпику).\n2. Поставь теги и эпик, если это ясно из описания.\n3. Похоже на дубликат — предложи `mark_duplicate`, не отмечай сам.\n4. Сомневаешься — оставь поле агенту под ревью и объясни `why`.\n5. К каждому действию — `why` одной фразой для исполнителя.\n',
    },
    {
        id: 'acceptance-checker',
        title: 'Проверка критериев приёмки',
        detail: 'По комментариям и связанным задачам решает, можно ли закрыть задачу; закрывает только явные.',
        events: ['task.changed'],
        schedule: null,
        read: ['tasks/**', 'comments/**', 'docs/**'],
        write: ['tasks/**'],
        policy: {
            'task.update.status': REVIEW_ME,
            'comment.create': 'auto',
            'task.update.body': 'deny',
        },
        maxChanges: 10,
        notify: [],
        instructions:
            '# Проверка критериев приёмки\n\n1. Сверь раздел «Критерии приёмки» задачи с комментариями и подзадачами.\n2. Все критерии закрыты — предложи «Готово», объяснив каждый пункт ссылкой на доказательство.\n3. Хотя бы один не закрыт — статус не меняй, оставь комментарий, чего не хватает.\n4. Переходы проверяй по правилам статусов пространства.\n',
    },
    {
        id: 'weekly-digest',
        title: 'Сводка недели',
        detail: 'По будням утром пишет сводку по спринту: сделано, в работе, зависло.',
        events: [],
        schedule: '0 6 * * 1-5',
        read: ['tasks/**', 'sprints/**', 'docs/**'],
        write: ['docs/digest/**'],
        policy: { 'doc.edit': 'auto', 'comment.create': 'deny' },
        maxChanges: 2,
        notify: [],
        instructions:
            '# Сводка недели\n\nКаждый будний день:\n\n1. Возьми задачи активного спринта: закрытые за вчера, в работе, без движения больше трёх дней.\n2. Пиши в `docs/digest/`: что сделано, что в работе, что зависло — по три строки на раздел.\n3. Ссылки на задачи — `[[TASK-…]]`.\n4. Оценку «как идёт спринт» давай одной фразой в конце, без прикрас.\n',
    },
    {
        id: 'blocker-watch',
        title: 'Контроль блокеров',
        detail: 'Следит за «Блокируется» и зависшими задачами, стучится исполнителям.',
        events: ['task.changed'],
        schedule: '0 9 * * 1-5',
        read: ['tasks/**', 'comments/**'],
        write: ['tasks/**'],
        policy: { 'comment.create': 'auto', 'task.update.status': 'deny', 'doc.edit': 'deny' },
        maxChanges: 8,
        notify: [],
        instructions:
            '# Контроль блокеров\n\n1. Найди открытые задачи с `blocked_by` или без движения больше трёх дней.\n2. Проверь по комментариям и связанным задачам, блокер ещё актуален.\n3. Актуален — комментарий исполнителю: что ждёт и кто может разгрузить.\n4. Статусы и сроки агент не меняет.\n',
    },
    {
        id: 'standup-prep',
        title: 'Подготовка к статусы-встрече',
        detail: 'Собирает на ручной запуск карточку статуса: планы, риски, вопросы.',
        events: [],
        schedule: null,
        read: ['tasks/**', 'sprints/**', 'comments/**'],
        write: ['docs/digest/**'],
        policy: { 'doc.edit': 'auto', 'comment.create': 'deny' },
        maxChanges: 2,
        notify: [],
        instructions:
            '# Подготовка к статус-встрече\n\nПо кнопке собери документ «Статус <дата>»:\n\n1. Мои задачи: что сделал, что сегодня, что мешает.\n2. Риски спринта — по блокерам и переносам сроков.\n3. Вопросы, которые надо решить командой, — списком.\n',
    },
    {
        id: 'spec-linker',
        title: 'Связка задач со спецификациями',
        detail: 'Новой задаче предлагает ссылки на документы и связанные задачи.',
        events: ['task.created'],
        schedule: null,
        read: ['tasks/**', 'docs/**'],
        write: ['tasks/**'],
        policy: {
            'task.update.body': 'auto',
            'comment.create': 'auto',
            'task.update.status': 'deny',
        },
        maxChanges: 10,
        notify: [],
        instructions:
            '# Связка задач со спецификациями\n\n1. Прочитай новую задачу и найди документы по теме (по названиям и текстам `docs/**`).\n2. Дополни описание ссылками `[[документ]]` и связанными задачами — только уверенные совпадения.\n3. Не уверена связь — предложи её комментарием, описание не трогай.\n',
    },
] as const;

/** Форма из рецепта: название уникализируется по занятым именам файлов. */
export function applyRecipe(recipe: AgentRecipe, taken: ReadonlySet<string>): AgentForm {
    const form = newAgentForm(recipe.title, taken);
    return {
        ...form,
        label: recipe.title,
        events: [...recipe.events],
        schedule: recipe.schedule,
        manual: recipe.events.length === 0 && !recipe.schedule,
        read: [...recipe.read],
        write: [...recipe.write],
        policy: { ...form.policy, ...recipe.policy },
        maxChanges: recipe.maxChanges,
        notify: [...recipe.notify],
        instructions: recipe.instructions,
    };
}

/* --- Черновик агента «словами» (E-01): текст по-русски → каркас конфига --- */

/** Ответ агента по схеме; промпт по умолчанию можно заменить файлом `.pixo/prompts/`. */
export const AGENT_DRAFT_PROMPT_PATH = '.pixo/prompts/agent-draft.md';

/** JSON-схема ответа агента на «опиши агента словами». */
export const AGENT_DRAFT_SCHEMA = {
    type: 'object',
    properties: {
        label: { type: 'string' },
        events: { type: 'array', items: { type: 'string' } },
        schedule: { type: ['string', 'null'] },
        read: { type: 'array', items: { type: 'string' } },
        write: { type: 'array', items: { type: 'string' } },
        policy: { type: 'object', additionalProperties: { type: 'string' } },
        maxChanges: { type: ['integer', 'null'] },
        notify: { type: 'array', items: { type: 'string' } },
        instructions: { type: 'string' },
    },
    required: ['label', 'instructions'],
} as const;

const EVENTS: readonly string[] = [
    'task.created',
    'task.changed',
    'pr.opened',
    'pr.merged',
    'branch.created',
];
const DECISIONS: readonly string[] = ['auto', 'review', 'deny'];

export type DraftResult = { ok: true; form: AgentForm } | { ok: false; error: string };

/** Черновик из ответа агента: проверяем каждое поле, неизвестное — с ошибкой. */
export function draftAgentForm(answer: unknown, taken: ReadonlySet<string>): DraftResult {
    const data = (answer ?? {}) as Record<string, unknown>;
    const label = typeof data.label === 'string' ? data.label.trim() : '';
    const instructions = typeof data.instructions === 'string' ? data.instructions.trim() : '';
    if (!label) return { ok: false, error: 'В ответе нет названия агента' };
    if (!instructions) return { ok: false, error: 'В ответе нет инструкции агенту' };
    const events = Array.isArray(data.events) ? data.events : [];
    for (const e of events)
        if (!EVENTS.includes(String(e))) return { ok: false, error: `Неизвестное событие: ${e}` };
    const schedule = data.schedule ?? null;
    if (schedule !== null && typeof schedule !== 'string')
        return { ok: false, error: 'Расписание — строка cron или null' };
    const policy: Record<string, PolicyDecision> = {};
    for (const [key, value] of Object.entries(
        typeof data.policy === 'object' && data.policy !== null ? data.policy : {},
    )) {
        if (!DECISIONS.includes(String(value)))
            return { ok: false, error: `Неизвестное решение политики: ${key} = ${value}` };
        policy[key] = String(value) as PolicyDecision;
    }
    const maxChanges = data.maxChanges ?? null;
    if (maxChanges !== null && typeof maxChanges !== 'number')
        return { ok: false, error: 'Лимит изменений — число или null' };
    const list = (value: unknown): string[] => (Array.isArray(value) ? value.map(String) : []);
    const cron = typeof schedule === 'string' && schedule.trim() ? schedule.trim() : null;
    const form = newAgentForm(label, taken);
    return {
        ok: true,
        form: {
            ...form,
            events: [...(events as AgentEvent[])],
            schedule: cron,
            manual: events.length === 0 && !cron,
            read: list(data.read),
            write: list(data.write),
            policy: { ...form.policy, ...policy },
            maxChanges: maxChanges === null ? null : Math.max(1, Math.round(maxChanges)),
            notify: list(data.notify),
            instructions,
        },
    };
}

export const AGENT_DRAFT_RETRIES = 2;

/** Промпт по умолчанию: правила агентов пространства — коротко и по делу. */
export function agentDraftPrompt(text: string, taken: readonly string[]): string {
    return `Составь каркас агента для рабочего пространства. Описание человека:

"""
${text.trim()}
"""

Верни JSON строго по схеме: label (название агента по-русски, 2–4 слова), events — из
task.created, task.changed, pr.opened, pr.merged, branch.created (что подходит, можно несколько),
schedule — cron UTC из пяти полей или null, read/write — glob-пути (tasks/**, docs/**,
comments/**, sprints/**, agents/**…), policy — решения auto/review/deny по действиям
(task.update.tags, task.update.type, task.update.epic, task.update.body, task.mark_duplicate,
comment.create, task.update.status, task.update.assignee, task.create, doc.edit; пиши только те,
что нужны: разрешай точечно, сомнительное — review, остальное запрещено по умолчанию),
maxChanges — разумный лимит изменений за запуск, notify — кому сообщать (логины),
instructions — инструкция агенту по-русски в Markdown: шаги по порядку, что можно и что нельзя.

Имена файлов уже заняты: ${taken.length > 0 ? taken.join(', ') : 'нет'} — своё название дай другое.
Ответ — только JSON.`;
}

/** С повторами: ответ не по схеме — ошибка уходит агенту, максимум 1 + N попыток. */
export async function generateAgentDraft(
    run: (prompt: string) => Promise<unknown>,
    text: string,
    taken: readonly string[],
): Promise<DraftResult & { attempts?: number }> {
    const base = agentDraftPrompt(text, taken);
    let lastError = 'Агент не ответил';
    for (let attempt = 1; attempt <= AGENT_DRAFT_RETRIES + 1; attempt += 1) {
        const answer = await run(
            attempt === 1
                ? base
                : `${base}\n\nПрошлый ответ не прошёл проверку: ${lastError}. Исправь и пришли JSON целиком.`,
        );
        const parsed = draftAgentForm(answer, new Set(taken));
        if (parsed.ok) return { ...parsed, attempts: attempt };
        lastError = parsed.error;
    }
    return { ok: false, error: lastError, attempts: AGENT_DRAFT_RETRIES + 1 };
}
