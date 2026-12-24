import type { TaskComment } from '../comments/comments';
import { deepEqual } from '../format/equal';
import { parseMarkdown, serializeMarkdown } from '../format/markdown';
import { parseYaml } from '../format/yaml';
import { findLinkSpans } from '../links/graph';
import { TASK_FIELD_ORDER } from '../schema/task';
import { type StatusInfo, statusInfo } from './status';

/** Подписи типов задач — как на макете: «фича», «баг», «техдолг». */
export const TASK_TYPE_LABELS: Record<string, string> = {
    feature: 'фича',
    bug: 'баг',
    chore: 'техдолг',
};

/** Раздел с критериями приёмки: чекбоксы в нём дают чип «Критерии: 2 из 4» (M3). */
export const CRITERIA_HEADING = 'Критерии приёмки';

export interface Criterion {
    text: string;
    done: boolean;
}

/** Карточка задачи (экран 3) — всё, что нужно показать, из одного файла. */
export interface TaskCard {
    id: string | null;
    title: string;
    type: string;
    status: string;
    assignee: string | null;
    epic: string | null;
    /** Задача-родитель, если это подзадача: id вида `TASK-0142`. */
    parent: string | null;
    sprint: string | null;
    estimate: number | null;
    due: string | null;
    blockedBy: string[];
    tags: string[];
    /** Тело до первого раздела `## …` — описание. */
    description: string;
    criteria: Criterion[];
    /** Цели ссылок `[[…]]` из всего тела, без задач — документы. */
    links: string[];
}

function str(value: unknown): string | null {
    return typeof value === 'string' && value !== '' ? value : null;
}

/** Разделы тела: заголовок `## …` → текст под ним; до первого — пустой заголовок. */
function sections(body: string): { heading: string; text: string }[] {
    const result: { heading: string; text: string }[] = [{ heading: '', text: '' }];
    for (const line of body.split('\n')) {
        const heading = /^##\s+(.+?)\s*#*\s*$/.exec(line);
        if (heading) result.push({ heading: heading[1] ?? '', text: '' });
        else (result.at(-1) as { text: string }).text += `${line}\n`;
    }
    return result;
}

const CHECKBOX = /^(\s*[-*]\s+\[)([ xX])(\]\s+)(.*)$/;

/** Карточка из текста файла задачи. */
export function taskCard(text: string): TaskCard {
    const parsed = parseMarkdown(text);
    const data = parsed.success ? parsed.file.data : {};
    const body = parsed.success ? parsed.file.body : text;
    const parts = sections(body);
    const criteriaText =
        parts.find((s) => s.heading.toLowerCase() === CRITERIA_HEADING.toLowerCase())?.text ?? '';
    const criteria = criteriaText.split('\n').flatMap((line) => {
        const match = CHECKBOX.exec(line);
        return match ? [{ text: match[4] ?? '', done: match[2] !== ' ' }] : [];
    });
    const links = [...new Set(findLinkSpans(body).map((s) => s.target))].filter(
        (t) => !/^[A-Z][A-Z0-9]*-\d+$/.test(t) && !t.startsWith('draft:'),
    );
    return {
        id: str(data.id),
        title: str(data.title) ?? '',
        type: str(data.type) ?? 'feature',
        status: str(data.status) ?? 'backlog',
        assignee: str(data.assignee),
        epic: str(data.epic),
        parent: str(data.parent),
        sprint: str(data.sprint),
        estimate: typeof data.estimate === 'number' ? data.estimate : null,
        due: str(data.due),
        blockedBy: Array.isArray(data.blocked_by) ? data.blocked_by.map(String) : [],
        tags: Array.isArray(data.tags) ? data.tags.map(String) : [],
        description: (parts[0]?.text ?? '').trim(),
        criteria,
        links,
    };
}

function iso(now: number): string {
    return new Date(now).toISOString().replace(/\.\d{3}Z$/, 'Z');
}

/** Новый статус: меняются ровно `status:` и `updated:` (M3). */
export function setTaskStatus(text: string, status: string, now: number = Date.now()): string {
    const parsed = parseMarkdown(text);
    if (!parsed.success) return text;
    const file = parsed.file;
    if (file.data.status === status) return text;
    return serializeMarkdown(
        { ...file, data: { ...file.data, status, updated: iso(now) } },
        TASK_FIELD_ORDER,
    );
}

/** Секция `## …` в теле задачи. */
const HEADING = /^##\s+(.+?)\s*#*\s*$/;

/**
 * Правка названия и описания (этап 2, по итогам пилота): меняются `title:`, `updated:` и тело
 * до первого раздела `## …`. Разделы (критерии приёмки и другие) остаются как были.
 */
export function setTaskDetails(
    text: string,
    details: { title?: string; description?: string },
    now: number = Date.now(),
): string {
    const parsed = parseMarkdown(text);
    if (!parsed.success) return text;
    const file = parsed.file;
    const lines = file.body.split('\n');
    const firstHeading = lines.findIndex((line) => HEADING.exec(line) !== null);
    const tail = firstHeading >= 0 ? lines.slice(firstHeading).join('\n') : '';
    const description = details.description?.trim() ?? '';
    const body = [description, tail].filter((part) => part !== '').join('\n\n');
    const title = details.title?.trim();
    return serializeMarkdown(
        {
            ...file,
            data: {
                ...file.data,
                ...(title !== undefined && title !== '' ? { title } : {}),
                updated: iso(now),
            },
            body,
        },
        TASK_FIELD_ORDER,
    );
}

/** Переключить критерий приёмки по номеру; меняется одна строка тела и `updated:`. */
export function toggleCriterion(text: string, index: number, now: number = Date.now()): string {
    const parsed = parseMarkdown(text);
    if (!parsed.success) return text;
    const lines = parsed.file.body.split('\n');
    let inCriteria = false;
    let n = -1;
    for (let i = 0; i < lines.length; i += 1) {
        const heading = /^##\s+(.+?)\s*#*\s*$/.exec(lines[i] ?? '');
        if (heading)
            inCriteria = (heading[1] ?? '').toLowerCase() === CRITERIA_HEADING.toLowerCase();
        const match = inCriteria ? CHECKBOX.exec(lines[i] ?? '') : null;
        if (!match) continue;
        n += 1;
        if (n !== index) continue;
        lines[i] = `${match[1]}${match[2] === ' ' ? 'x' : ' '}${match[3]}${match[4]}`;
        const file = parsed.file;
        return serializeMarkdown(
            { ...file, data: { ...file.data, updated: iso(now) }, body: lines.join('\n') },
            TASK_FIELD_ORDER,
        );
    }
    return text;
}

/**
 * Правка свойств задачи (этап 2, по итогам пилота): исполнитель, эпик, родитель, спринт,
 * оценка, срок, теги, блокеры. `null` — убрать поле; массивы — заменить целиком. Меняются
 * перечисленные поля и `updated:`, тело не трогается.
 */
export interface TaskProps {
    type?: string;
    assignee?: string | null;
    epic?: string | null;
    parent?: string | null;
    sprint?: string | null;
    estimate?: number | null;
    due?: string | null;
    blockedBy?: string[] | null;
    tags?: string[] | null;
}

const PROP_KEYS = {
    type: 'type',
    assignee: 'assignee',
    epic: 'epic',
    parent: 'parent',
    sprint: 'sprint',
    estimate: 'estimate',
    due: 'due',
    blockedBy: 'blocked_by',
    tags: 'tags',
} as const;

export function setTaskProps(text: string, props: TaskProps, now: number = Date.now()): string {
    const parsed = parseMarkdown(text);
    if (!parsed.success) return text;
    const data: Record<string, unknown> = { ...parsed.file.data };
    for (const [prop, key] of Object.entries(PROP_KEYS)) {
        const value = props[prop as keyof TaskProps];
        if (value === undefined) continue;
        if (value === null || (Array.isArray(value) && value.length === 0)) delete data[key];
        else data[key] = value;
    }
    return serializeMarkdown(
        { ...parsed.file, data: { ...data, updated: iso(now) } },
        TASK_FIELD_ORDER,
    );
}

/** Куда можно перевести задачу: `transitions` из workspace.yml, нет ключа — в любой статус. */
export function allowedStatuses(
    from: string,
    statuses: readonly StatusInfo[],
    transitions: Record<string, string[]> = {},
): Set<string> {
    const allowed = transitions[from];
    return new Set(
        statuses
            .map((s) => s.id)
            .filter((id) => id !== from && (allowed === undefined || allowed.includes(id))),
    );
}

/** Сколько дней до конца спринта: «ещё 14 дней»; прошёл — 0. */
export function daysLeft(end: string, now: number = Date.now()): number {
    const finish = Date.parse(`${end}T23:59:59Z`);
    return Math.max(0, Math.ceil((finish - now) / 86_400_000) - 1);
}

const FIELD_NAMES: Record<string, string> = {
    title: 'название',
    type: 'тип',
    assignee: 'исполнителя',
    epic: 'эпик',
    parent: 'родительскую задачу',
    sprint: 'спринт',
    estimate: 'оценку',
    due: 'срок',
    blocked_by: 'блокеры',
    related: 'связанные задачи',
    duplicate_of: 'дубль',
    tags: 'теги',
    score: 'оценку приоритета',
    pin: 'закрепление',
};

function show(value: unknown, statuses: readonly StatusInfo[], field: string): string {
    if (value === undefined || value === null || value === '') return '—';
    if (field === 'status') return statusInfo(value, statuses).label;
    if (Array.isArray(value)) return value.map(scalar).join(', ');
    const text = scalar(value);
    return field === 'type' ? (TASK_TYPE_LABELS[text] ?? text) : text;
}

/** Скаляр как текст; объект (оценка `score`, `pin`) — многоточием. */
function scalar(value: unknown): string {
    if (typeof value === 'string') return value;
    if (typeof value === 'number' || typeof value === 'boolean') return String(value);
    return '…';
}

/**
 * Изменения задачи читаемыми фразами для ленты (M3): «сменил статус: К работе → В работе»,
 * «назначил исполнителя: alexey-k». `before = null` — задача создана.
 */
export function taskChangePhrases(
    before: string | null,
    after: string | null,
    statuses: readonly StatusInfo[],
): string[] {
    if (after === null) return ['удалил задачу'];
    if (before === null) return ['создал задачу'];
    const a = parseMarkdown(before);
    const b = parseMarkdown(after);
    if (!a.success || !b.success) return ['изменил задачу'];
    const phrases: string[] = [];
    const keys = TASK_FIELD_ORDER.filter(
        (k) => !['id', 'created', 'updated', 'created_by'].includes(k),
    );
    for (const key of keys) {
        const from = a.file.data[key];
        const to = b.file.data[key];
        if (deepEqual(from, to)) continue;
        if (key === 'status')
            phrases.push(
                `сменил статус: ${show(from, statuses, key)} → ${show(to, statuses, key)}`,
            );
        else if (key === 'assignee' && (to === undefined || to === null))
            phrases.push('снял исполнителя');
        else if (key === 'assignee')
            phrases.push(`назначил исполнителя: ${show(to, statuses, key)}`);
        else if (from === undefined)
            phrases.push(`указал ${FIELD_NAMES[key] ?? key}: ${show(to, statuses, key)}`);
        else if (to === undefined) phrases.push(`убрал ${FIELD_NAMES[key] ?? key}`);
        else
            phrases.push(
                `изменил ${FIELD_NAMES[key] ?? key}: ${show(from, statuses, key)} → ${show(to, statuses, key)}`,
            );
    }
    if (a.file.body !== b.file.body) {
        const done = (text: string) => taskCard(text).criteria.filter((c) => c.done).length;
        const delta = done(after) - done(before);
        if (delta > 0) phrases.push(`отметил критерии приёмки: +${delta}`);
        else phrases.push('изменил описание');
    }
    return phrases.length > 0 ? phrases : ['изменил задачу'];
}

/** Разрешённые переходы из `workspace.yml transitions`; нет ключа — любые. */
export function workspaceTransitions(workspaceYml: string | null): Record<string, string[]> {
    const parsed = workspaceYml ? parseYaml(workspaceYml) : null;
    const raw = parsed?.success ? parsed.file.data.transitions : undefined;
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
    const result: Record<string, string[]> = {};
    for (const [from, to] of Object.entries(raw as Record<string, unknown>)) {
        if (Array.isArray(to)) result[from] = to.map(String);
    }
    return result;
}

/** Шаг степпера статусов: пройден, текущий или впереди. */
export interface StatusStep extends StatusInfo {
    state: 'done' | 'current' | 'next';
    /** Можно ли перевести задачу в этот статус по `transitions`. */
    allowed: boolean;
}

export function statusSteps(
    status: string,
    statuses: readonly StatusInfo[],
    transitions: Record<string, string[]> = {},
): StatusStep[] {
    const current = statuses.findIndex((s) => s.id === status);
    const allowed = allowedStatuses(status, statuses, transitions);
    return statuses.map((s, i) => ({
        ...s,
        state: i < current ? 'done' : i === current ? 'current' : 'next',
        allowed: allowed.has(s.id),
    }));
}

const MONTHS = [
    'января',
    'февраля',
    'марта',
    'апреля',
    'мая',
    'июня',
    'июля',
    'августа',
    'сентября',
    'октября',
    'ноября',
    'декабря',
];

/** Дата `2026-11-12` → «12 ноября». */
export function dayMonth(date: string): string {
    const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(date);
    if (!match) return date;
    return `${Number(match[3])} ${MONTHS[Number(match[2]) - 1] ?? ''}`.trim();
}

/** Время в ленте: «сегодня, 10:12», «вчера, 16:40», «28 октября, 16:40». */
export function activityTime(time: number, now: number, timeZone?: string): string {
    const day = (t: number) =>
        new Intl.DateTimeFormat('en-CA', {
            timeZone,
            year: 'numeric',
            month: '2-digit',
            day: '2-digit',
        }).format(t);
    const clock = new Intl.DateTimeFormat('ru-RU', {
        timeZone,
        hour: '2-digit',
        minute: '2-digit',
    }).format(time);
    const date = day(time);
    if (date === day(now)) return `сегодня, ${clock}`;
    if (date === day(now - 86_400_000)) return `вчера, ${clock}`;
    return `${dayMonth(date)}, ${clock}`;
}

/** Изменение файла задачи из `git log` — уже переведённое во фразы. */
export interface TaskChange {
    commit: string;
    /** Время, мс. */
    time: number;
    author: string;
    agent: string | null;
    phrases: string[];
}

export type ActivityItem =
    | { kind: 'comment'; time: number; comment: TaskComment }
    | { kind: 'change'; time: number; change: TaskChange };

/**
 * Лента активности (M3): комментарии и изменения задачи, старые сверху — как на макете.
 * События git-хостинга (ветки, PR) — третий источник, добавит P-37.
 */
export function buildActivity(
    comments: readonly TaskComment[],
    changes: readonly TaskChange[],
): ActivityItem[] {
    const items: ActivityItem[] = [
        ...comments.map((comment) => ({
            kind: 'comment' as const,
            time: Date.parse(comment.created) || 0,
            comment,
        })),
        ...changes.map((change) => ({ kind: 'change' as const, time: change.time, change })),
    ];
    return items.sort((a, b) => a.time - b.time);
}

/**
 * Изменения из истории файла задачи (новые сверху, как отдаёт `git log`): каждая версия
 * сравнивается с предыдущей, самая старая — «создал задачу».
 */
export function taskChanges(
    history: readonly {
        commit: string;
        time: number;
        author: string;
        agent: string | null;
        text: string | null;
    }[],
    statuses: readonly StatusInfo[],
): TaskChange[] {
    return history.map((entry, i) => ({
        commit: entry.commit,
        time: entry.time,
        author: entry.author,
        agent: entry.agent,
        phrases: taskChangePhrases(
            i + 1 < history.length ? (history[i + 1]?.text ?? null) : null,
            entry.text,
            statuses,
        ),
    }));
}
