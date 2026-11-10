import type { Agent } from '../schema/agent';
import type { LaunchTarget } from './launch';

/**
 * Очередь предложений агентов (P-35, экран 6). По решению 09.11 агенты работают локально, поэтому
 * предложение — не PR, а черновик запуска: лежит у человека, пока он не примет или не отклонит его.
 * «Принять» — коммит с трейлером `Agent:`, «Поправить» — тот же коммит и правка файла руками.
 */

export type ProposalStatus = 'pending' | 'accepted' | 'edited' | 'rejected';

/** Действие из журнала workspace-mcp: решение правил и объяснение агента. */
export interface ProposalEntry {
    time: string;
    tool: string;
    path: string;
    action: string;
    field?: string;
    decision: 'auto' | 'review' | 'deny';
    reason: string;
    why: string;
}

export interface ProposalChange {
    path: string;
    /** Текст файла на момент запуска; `null` — файла не было. */
    before: string | null;
    after: string;
    entries: ProposalEntry[];
}

export interface ProposalRecord {
    id: string;
    /** Имя файла конфига (`triage`) и подпись (`Агент триажа`). */
    agent: string;
    agentLabel: string;
    target: LaunchTarget;
    /** ISO-время запуска. */
    created: string;
    summary: string;
    changes: ProposalChange[];
    /** Что правила не пустили. */
    denied: ProposalEntry[];
    status: ProposalStatus;
    decided?: string;
}

/** Заголовок карточки: на чём запускали. */
export function proposalTitle(record: ProposalRecord): string {
    const target = record.target;
    return target.kind === 'task' ? `${target.id} · ${target.title}` : 'Всё пространство';
}

/**
 * Файлы, которые изменились после запуска: принимать такое предложение нельзя — агент видел
 * другую версию. `read` — текущий текст рабочей копии (`null` — файла нет).
 */
export function staleFiles(
    record: ProposalRecord,
    read: (path: string) => string | null,
): string[] {
    return record.changes.filter((c) => read(c.path) !== c.before).map((c) => c.path);
}

/**
 * Держим очередь небольшой: решённые — не дольше `keepDays` дней, всего не больше `max`
 * (ожидающие не выбрасываются никогда).
 */
export function pruneProposals(
    records: readonly ProposalRecord[],
    now: number,
    keepDays = 30,
    max = 100,
): ProposalRecord[] {
    const border = now - keepDays * 86_400_000;
    const kept = records.filter(
        (r) => r.status === 'pending' || Date.parse(r.decided ?? r.created) >= border,
    );
    const desc = (a: string, b: string) => (a < b ? 1 : a > b ? -1 : 0);
    const pending = kept
        .filter((r) => r.status === 'pending')
        .sort((a, b) => desc(a.created, b.created));
    const decided = kept
        .filter((r) => r.status !== 'pending')
        .sort((a, b) => desc(a.decided ?? a.created, b.decided ?? b.created))
        .slice(0, Math.max(0, max - pending.length));
    // Ожидающие — сначала новые; решённые — по времени решения.
    return [...pending, ...decided];
}

/**
 * «Принято без правок» за месяц (`YYYY-MM`, по времени решения) — цель гейта 3: не меньше 70 %.
 * `percent` — `null`, пока решений нет.
 */
export function acceptanceRate(
    records: readonly ProposalRecord[],
    month: string,
): { decided: number; clean: number; percent: number | null } {
    const decided = records.filter(
        (r) => r.status !== 'pending' && (r.decided ?? '').startsWith(month),
    );
    const clean = decided.filter((r) => r.status === 'accepted').length;
    return {
        decided: decided.length,
        clean,
        percent: decided.length === 0 ? null : Math.round((clean / decided.length) * 100),
    };
}

/** Как агент обращается с изменениями: всё сам, что-то предлагает или только читает. */
export type AgentMode = 'auto' | 'review' | 'read';

export const AGENT_MODE_LABELS: Record<AgentMode, string> = {
    auto: 'Сам',
    review: 'Предлагает',
    read: 'Только читает',
};

export function agentMode(config: Pick<Agent, 'policy'>): AgentMode {
    const decisions = Object.values(config.policy);
    if (decisions.includes('review')) return 'review';
    return decisions.includes('auto') ? 'auto' : 'read';
}

const DAYS: Record<string, string> = {
    '*': 'каждый день',
    '1-5': 'по будням',
    '0,6': 'по выходным',
    '6,0': 'по выходным',
};

/** Расписание cron (UTC) человеческими словами по Москве: `0 6 * * 1-5` → «по будням в 9:00». */
export function scheduleText(cron: string): string {
    const [minute, hour, day, month, week] = cron.trim().split(/\s+/);
    const h = Number(hour);
    const m = Number(minute);
    if (!Number.isInteger(h) || !Number.isInteger(m) || day !== '*' || month !== '*')
        return 'по расписанию';
    const days = DAYS[week ?? ''] ?? 'по расписанию';
    // Москва — UTC+3 круглый год; смена дня недели на границе суток здесь не учитывается.
    const time = `${(h + 3) % 24}:${String(m).padStart(2, '0')}`;
    return `${days} в ${time}`;
}

/** Когда агента зовут: события и расписание из `triggers` — подпись в списке агентов. */
export function triggerText(config: Pick<Agent, 'triggers'>): string {
    const parts: string[] = [];
    const add = (text: string) => {
        if (!parts.includes(text)) parts.push(text);
    };
    for (const trigger of config.triggers) {
        if ('on' in trigger) {
            if (trigger.on === 'task.created') add('новые задачи');
            else if (trigger.on === 'task.changed') add('изменения задач');
            else add('по событиям git');
        } else if ('schedule' in trigger) add(scheduleText(trigger.schedule));
    }
    return parts.length > 0 ? parts.join(', ') : 'вручную';
}
