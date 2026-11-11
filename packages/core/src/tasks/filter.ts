import type { TaskRow } from './rows';
import type { StatusInfo } from './status';

/**
 * Мини-язык фильтров списка задач (M3): `status:in-progress assignee:@me tag:сбп`.
 *
 * - условия через пробел — все должны выполняться; `-` перед условием — отрицание;
 * - `поле:a,b` — любое из значений; значение с пробелами — в кавычках: `status:"В работе"`;
 * - `@me` — я, `none` — пусто (`assignee:none`);
 * - числа и даты (`estimate`, `score`, `due`, `updated`): `>3`, `>=3`, `<3`, `<=3`, `2..5`;
 * - `is:open | done | draft | blocked`, `has:поле`, `no:поле`;
 * - слова без поля — поиск по номеру и названию.
 */
export type FilterField =
    | 'status'
    | 'type'
    | 'assignee'
    | 'epic'
    | 'sprint'
    | 'tag'
    | 'id'
    | 'estimate'
    | 'score'
    | 'due'
    | 'updated'
    | 'is'
    | 'has'
    | 'no';

export type FilterTerm =
    | { kind: 'text'; value: string; negate: boolean }
    | { kind: 'values'; field: FilterField; values: string[]; negate: boolean }
    | {
          kind: 'range';
          field: 'estimate' | 'score' | 'due' | 'updated';
          min: number | string | null;
          max: number | string | null;
          /** Границы включаются (`>=`, `<=`, `..`) или нет (`>`, `<`). */
          minInclusive: boolean;
          maxInclusive: boolean;
          negate: boolean;
      };

export interface FilterError {
    token: string;
    message: string;
}

export interface TaskFilter {
    terms: FilterTerm[];
    errors: FilterError[];
}

const VALUE_FIELDS = new Set(['status', 'type', 'assignee', 'epic', 'sprint', 'tag', 'id']);
const RANGE_FIELDS = new Set(['estimate', 'score', 'due', 'updated']);
const IS_VALUES = new Set(['open', 'done', 'draft', 'blocked']);
const HAS_FIELDS = new Set(['assignee', 'epic', 'sprint', 'tag', 'estimate', 'due', 'score']);
const DATE = /^\d{4}-\d{2}-\d{2}$/;

/** Токены с учётом кавычек: `status:"В работе"` — один токен. */
function tokenize(text: string): string[] {
    const tokens: string[] = [];
    for (const match of text.matchAll(/(?:[^\s"]+|"[^"]*")+|"[^"]*$/g)) tokens.push(match[0]);
    return tokens;
}

function unquote(value: string): string {
    return value.replace(/"/g, '');
}

function splitValues(raw: string): string[] {
    const values: string[] = [];
    for (const match of raw.matchAll(/"([^"]*)"|([^,]+)/g)) {
        const value = (match[1] ?? match[2] ?? '').trim();
        if (value !== '') values.push(value);
    }
    return values;
}

function rangeValue(field: string, raw: string): number | string | null {
    if (field === 'due' || field === 'updated') return DATE.test(raw) ? raw : null;
    const n = Number(raw.replace(',', '.'));
    return raw !== '' && Number.isFinite(n) ? n : null;
}

function parseRange(
    field: 'estimate' | 'score' | 'due' | 'updated',
    raw: string,
    negate: boolean,
): FilterTerm | string {
    const bad =
        field === 'due' || field === 'updated' ? 'Ожидается дата ГГГГ-ММ-ДД' : 'Ожидается число';
    const between = /^(.+)\.\.(.+)$/.exec(raw);
    if (between) {
        const min = rangeValue(field, between[1] ?? '');
        const max = rangeValue(field, between[2] ?? '');
        if (min === null || max === null) return bad;
        return { kind: 'range', field, min, max, minInclusive: true, maxInclusive: true, negate };
    }
    const cmp = /^(>=|<=|>|<|=)?(.*)$/.exec(raw);
    const op = cmp?.[1] ?? '=';
    const value = rangeValue(field, cmp?.[2] ?? '');
    if (value === null) return bad;
    if (op === '=')
        return {
            kind: 'range',
            field,
            min: value,
            max: value,
            minInclusive: true,
            maxInclusive: true,
            negate,
        };
    if (op.startsWith('>'))
        return {
            kind: 'range',
            field,
            min: value,
            max: null,
            minInclusive: op === '>=',
            maxInclusive: true,
            negate,
        };
    return {
        kind: 'range',
        field,
        min: null,
        max: value,
        minInclusive: true,
        maxInclusive: op === '<=',
        negate,
    };
}

export function parseTaskFilter(text: string): TaskFilter {
    const terms: FilterTerm[] = [];
    const errors: FilterError[] = [];
    for (const token of tokenize(text)) {
        const negate = token.startsWith('-') && token.length > 1;
        const body = negate ? token.slice(1) : token;
        const field = /^([a-z]+):(.*)$/.exec(body);
        if (!field) {
            terms.push({ kind: 'text', value: unquote(body).toLowerCase(), negate });
            continue;
        }
        const name = field[1] ?? '';
        const raw = field[2] ?? '';
        if (raw === '') {
            errors.push({ token, message: `Нет значения после «${name}:»` });
            continue;
        }
        if (RANGE_FIELDS.has(name)) {
            const range = parseRange(name as 'estimate', unquote(raw), negate);
            if (typeof range === 'string') errors.push({ token, message: `${name}: ${range}` });
            else terms.push(range);
            continue;
        }
        if (VALUE_FIELDS.has(name) || name === 'tags') {
            terms.push({
                kind: 'values',
                field: name === 'tags' ? 'tag' : (name as FilterField),
                values: splitValues(raw),
                negate,
            });
            continue;
        }
        if (name === 'is' || name === 'has' || name === 'no') {
            const values = splitValues(raw).map((v) => (v === 'tags' ? 'tag' : v));
            const allowed = name === 'is' ? IS_VALUES : HAS_FIELDS;
            const wrong = values.find((v) => !allowed.has(v));
            if (wrong) {
                errors.push({
                    token,
                    message: `${name}: нет варианта «${wrong}» — можно ${[...allowed].join(', ')}`,
                });
                continue;
            }
            terms.push({ kind: 'values', field: name, values, negate });
            continue;
        }
        errors.push({ token, message: `Неизвестное поле «${name}»` });
    }
    return { terms, errors };
}

export interface FilterContext {
    /** Мой логин — для `@me`. */
    me: string;
    statuses: readonly StatusInfo[];
    /** Номер задачи → закрыта ли она (для `is:blocked`). Нет в карте — блокер считается открытым. */
    done?: ReadonlyMap<string, boolean>;
}

const TYPE_ALIASES: Record<string, string> = { фича: 'feature', баг: 'bug', техдолг: 'chore' };

function present(row: TaskRow, field: string): boolean {
    switch (field) {
        case 'tag':
            return row.tags.length > 0;
        case 'assignee':
        case 'epic':
        case 'sprint':
        case 'estimate':
        case 'due':
        case 'score':
            return row[field] !== null;
        default:
            return false;
    }
}

function matchValue(row: TaskRow, field: FilterField, value: string, ctx: FilterContext): boolean {
    const v = value.toLowerCase();
    const resolved = v === '@me' ? ctx.me.toLowerCase() : v;
    const eq = (actual: string | null) =>
        resolved === 'none'
            ? actual === null
            : actual !== null && actual.toLowerCase() === resolved;
    switch (field) {
        case 'status': {
            const label = ctx.statuses.find((s) => s.id === row.status)?.label ?? '';
            return eq(row.status) || label.toLowerCase() === resolved;
        }
        case 'type':
            return eq(row.type) || TYPE_ALIASES[resolved] === row.type;
        case 'assignee':
        case 'epic':
        case 'sprint':
            return eq(row[field]);
        case 'id':
            return eq(row.id) || (resolved === 'draft' && row.id === null);
        case 'tag':
            return resolved === 'none'
                ? row.tags.length === 0
                : row.tags.some((t) => t.toLowerCase() === resolved);
        case 'is':
            if (v === 'open') return !row.done;
            if (v === 'done') return row.done;
            if (v === 'draft') return row.id === null;
            return row.blockedBy.some((id) => ctx.done?.get(id) !== true);
        case 'has':
            return present(row, v);
        case 'no':
            return !present(row, v);
        default:
            return false;
    }
}

function inRange(
    actual: number | string | null,
    term: Extract<FilterTerm, { kind: 'range' }>,
): boolean {
    if (actual === null) return false;
    // `updated` — дата-время; сравниваем по дню.
    const value = typeof actual === 'string' ? actual.slice(0, 10) : actual;
    if (term.min !== null && (term.minInclusive ? value < term.min : value <= term.min))
        return false;
    if (term.max !== null && (term.maxInclusive ? value > term.max : value >= term.max))
        return false;
    return true;
}

function matchTerm(row: TaskRow, term: FilterTerm, ctx: FilterContext): boolean {
    switch (term.kind) {
        case 'text':
            return `${row.label} ${row.title}`.toLowerCase().includes(term.value);
        case 'values':
            return term.values.some((value) => matchValue(row, term.field, value, ctx));
        case 'range':
            return inRange(row[term.field], term);
    }
}

/** Подходит ли задача под фильтр. Ошибочные условия не учитываются (их показывает поле фильтра). */
export function matchTask(row: TaskRow, filter: TaskFilter, ctx: FilterContext): boolean {
    return filter.terms.every((term) => matchTerm(row, term, ctx) !== term.negate);
}

/** Строки под фильтр; карта закрытости блокеров строится по самим строкам. */
export function filterRows(
    rows: readonly TaskRow[],
    text: string,
    ctx: Omit<FilterContext, 'done'>,
): {
    rows: TaskRow[];
    errors: FilterError[];
} {
    const filter = parseTaskFilter(text);
    const done = new Map(rows.filter((r) => r.id !== null).map((r) => [r.id as string, r.done]));
    return {
        rows: rows.filter((row) => matchTask(row, filter, { ...ctx, done })),
        errors: filter.errors,
    };
}
