import type { MemberOption } from '../editor/completions';
import type { StatusInfo } from '../tasks/status';
import { slugify } from '../tree/ops';
import { cells, type CsvTable } from './csv';

/** Поля задачи, которые можно взять из выгрузки. */
export const IMPORT_FIELDS = [
    'key',
    'issueId',
    'title',
    'type',
    'status',
    'assignee',
    'reporter',
    'created',
    'updated',
    'due',
    'description',
    'tags',
    'sprint',
    'estimate',
    'epic',
    'parent',
    'blockedBy',
    'blocks',
    'related',
    'comments',
] as const;

export type ImportField = (typeof IMPORT_FIELDS)[number];

export const IMPORT_FIELD_LABELS: Record<ImportField, string> = {
    key: 'Ключ (→ external_id)',
    issueId: 'Внутренний id Jira',
    title: 'Название',
    type: 'Тип',
    status: 'Статус',
    assignee: 'Исполнитель',
    reporter: 'Автор',
    created: 'Создана',
    updated: 'Изменена',
    due: 'Срок',
    description: 'Описание',
    tags: 'Теги',
    sprint: 'Спринт',
    estimate: 'Оценка (Story Points)',
    epic: 'Эпик',
    parent: 'Родительская задача',
    blockedBy: 'Блокируется',
    blocks: 'Блокирует',
    related: 'Связанные',
    comments: 'Комментарии',
};

/** Заголовки выгрузки Jira (английский и русский интерфейс). */
const KNOWN_HEADERS: Record<ImportField, string[]> = {
    key: ['Issue key', 'Ключ проблемы', 'Ключ задачи', 'Ключ'],
    issueId: ['Issue id', 'ID проблемы', 'ID задачи'],
    title: ['Summary', 'Тема', 'Резюме'],
    type: ['Issue Type', 'Тип задачи', 'Тип проблемы'],
    status: ['Status', 'Статус'],
    assignee: ['Assignee', 'Исполнитель'],
    reporter: ['Reporter', 'Автор'],
    created: ['Created', 'Создано'],
    updated: ['Updated', 'Обновлено'],
    due: ['Due date', 'Due Date', 'Срок исполнения', 'Срок'],
    description: ['Description', 'Описание'],
    tags: ['Labels', 'Метки'],
    sprint: ['Sprint', 'Спринт'],
    estimate: [
        'Custom field (Story Points)',
        'Custom field (Story point estimate)',
        'Story Points',
        'Пользовательское поле (Story Points)',
    ],
    epic: ['Custom field (Epic Link)', 'Epic Link', 'Пользовательское поле (Epic Link)'],
    parent: ['Parent', 'Parent id', 'Родительская задача'],
    blockedBy: ['Inward issue link (Blocks)', 'Входящая связь (Blocks)'],
    blocks: ['Outward issue link (Blocks)', 'Исходящая связь (Blocks)'],
    related: [
        'Outward issue link (Relates)',
        'Inward issue link (Relates)',
        'Исходящая связь (Relates)',
        'Входящая связь (Relates)',
    ],
    comments: ['Comment', 'Комментарий'],
};

/** Сопоставление выгрузки с пространством — то, что человек правит в мастере. */
export interface ImportMapping {
    /** Поле → заголовки колонок (повторы заголовка берутся все). */
    columns: Partial<Record<ImportField, string[]>>;
    /** Статус выгрузки → статус пространства. */
    statuses: Record<string, string>;
    /** Тип выгрузки → тип пространства. */
    types: Record<string, string>;
    /** Человек в выгрузке → логин; `null` — без исполнителя (автор — тот, кто импортирует). */
    users: Record<string, string | null>;
    /** Спринт выгрузки → спринт пространства; `null` — без спринта. */
    sprints: Record<string, string | null>;
    /** Смещение времени выгрузки от UTC, минуты (Jira пишет местное время). */
    offsetMinutes: number;
}

export interface MappingContext {
    statuses: readonly StatusInfo[];
    types: readonly string[];
    members: readonly MemberOption[];
    /** Имена файлов спринтов: `2026-S22`. */
    sprints: readonly string[];
    offsetMinutes?: number;
}

const STATUS_WORDS: Record<string, string[]> = {
    backlog: ['backlog', 'бэклог', 'open', 'открыта', 'открыт', 'new', 'новая', 'новый'],
    todo: [
        'to do',
        'todo',
        'selected for development',
        'к выполнению',
        'сделать',
        'к работе',
        'reopened',
        'переоткрыта',
    ],
    'in-progress': ['in progress', 'в работе', 'в процессе', 'doing'],
    'in-review': [
        'in review',
        'code review',
        'review',
        'на ревью',
        'ревью',
        'на проверке',
        'testing',
        'тестирование',
        'qa',
    ],
    done: ['done', 'closed', 'resolved', 'готово', 'закрыта', 'закрыт', 'решена', 'выполнено'],
};

const TYPE_WORDS: Record<string, string[]> = {
    feature: [
        'story',
        'task',
        'new feature',
        'improvement',
        'epic',
        'sub-task',
        'subtask',
        'история',
        'задача',
        'улучшение',
        'эпик',
        'подзадача',
        'новая функция',
    ],
    bug: ['bug', 'баг', 'ошибка', 'дефект'],
    chore: [
        'technical debt',
        'tech debt',
        'technical task',
        'chore',
        'техдолг',
        'технический долг',
        'техническая задача',
    ],
};

/** Все различные значения колонок поля. */
export function distinctValues(table: CsvTable, headers: readonly string[] = []): string[] {
    const seen = new Set<string>();
    for (const row of table.rows)
        for (const header of headers)
            for (const value of cells(table, row, header)) seen.add(value);
    return [...seen].sort((a, b) => a.localeCompare(b, 'ru'));
}

/** Имя автора комментария Jira: `28/Oct/26 4:40 PM;Иван Петров;текст`. */
export function commentAuthor(cell: string): string | null {
    const parts = cell.split(';');
    return parts.length >= 3 ? (parts[1] ?? '').trim() || null : null;
}

function normalizeName(text: string): string[] {
    return slugify(text)
        .replace(/ks/g, 'x')
        .replace(/iy/g, 'i')
        .replace(/y/g, 'i')
        .split('-')
        .filter(Boolean);
}

/**
 * Логин по имени из Jira: точное совпадение логина или транслит, где каждая часть логина — начало
 * части имени («Иван Петров» → ivan-petrov, «Алексей Кузнецов» → alexey-k). Иначе `null`.
 */
export function matchUser(name: string, members: readonly MemberOption[]): string | null {
    const exact = members.find((m) => m.login.toLowerCase() === name.trim().toLowerCase());
    if (exact) return exact.login;
    const words = normalizeName(name);
    const found = members.filter((m) => {
        const parts = normalizeName(m.login.replace(/[._]/g, '-'));
        return (
            parts.length > 0 &&
            parts.every((p) => words.some((w) => w.startsWith(p) || p.startsWith(w)))
        );
    });
    return found.length === 1 ? (found[0]?.login ?? null) : null;
}

function matchWord(
    value: string,
    words: Record<string, string[]>,
    allowed: readonly string[],
    labels: Record<string, string> = {},
): string | null {
    const v = value.trim().toLowerCase();
    const direct = allowed.find((id) => id === v || labels[id]?.toLowerCase() === v);
    if (direct) return direct;
    for (const id of allowed) if (words[id]?.includes(v)) return id;
    return null;
}

/** Спринт по номеру: «PIXO Sprint 22» → `2026-S22`, если такой один. */
function matchSprint(value: string, sprints: readonly string[]): string | null {
    if (sprints.includes(value)) return value;
    const number = /(\d+)\s*$/.exec(value)?.[1];
    if (!number) return null;
    const found = sprints.filter((s) => new RegExp(`\\D0*${Number(number)}$`).test(s));
    return found.length === 1 ? (found[0] ?? null) : null;
}

/** Сопоставление по умолчанию: колонки по известным заголовкам, значения — по словарям и логинам. */
export function suggestMapping(table: CsvTable, ctx: MappingContext): ImportMapping {
    const columns: Partial<Record<ImportField, string[]>> = {};
    for (const field of IMPORT_FIELDS) {
        const found = KNOWN_HEADERS[field].filter((h) => table.headers.includes(h));
        if (found.length > 0) columns[field] = found;
    }
    const statusIds = ctx.statuses.map((s) => s.id);
    const labels = Object.fromEntries(ctx.statuses.map((s) => [s.id, s.label]));
    const statuses: Record<string, string> = {};
    for (const value of distinctValues(table, columns.status))
        statuses[value] =
            matchWord(value, STATUS_WORDS, statusIds, labels) ?? statusIds[0] ?? 'backlog';
    const types: Record<string, string> = {};
    for (const value of distinctValues(table, columns.type))
        types[value] = matchWord(value, TYPE_WORDS, ctx.types) ?? ctx.types[0] ?? 'feature';
    const people = new Set([
        ...distinctValues(table, columns.assignee),
        ...distinctValues(table, columns.reporter),
        ...distinctValues(table, columns.comments)
            .map(commentAuthor)
            .filter((a): a is string => a !== null),
    ]);
    const users: Record<string, string | null> = {};
    for (const name of [...people].sort((a, b) => a.localeCompare(b, 'ru')))
        users[name] = matchUser(name, ctx.members);
    const sprints: Record<string, string | null> = {};
    for (const value of distinctValues(table, columns.sprint))
        sprints[value] = matchSprint(value, ctx.sprints);
    return { columns, statuses, types, users, sprints, offsetMinutes: ctx.offsetMinutes ?? 0 };
}
