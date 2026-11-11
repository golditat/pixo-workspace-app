/**
 * Своя формула балла (`prioritization.formula` при `framework: custom`, M6).
 *
 * Грамматика — только арифметика, без `eval`:
 *   выражение := слагаемое (('+' | '-' | '−') слагаемое)*
 *   слагаемое := множитель (('*' | '×' | '/' | '÷') множитель)*
 *   множитель := ('-' | '−' | '+') множитель | число | имя поля | '(' выражение ')'
 * Имя поля — как ключ `prioritization.fields`: `[a-z][a-z0-9_]*`; дефис внутри имени
 * (`time-criticality`) — только если такое поле объявлено, иначе это минус.
 */

type Node =
    | { kind: 'num'; value: number }
    | { kind: 'field'; name: string }
    | { kind: 'neg'; arg: Node }
    | { kind: 'bin'; op: '+' | '-' | '*' | '/'; left: Node; right: Node };

export interface Formula {
    source: string;
    /** Поля, на которые ссылается формула, по первому упоминанию. */
    fields: string[];
    /** Значение; нет поля, деление на ноль или не конечное число — `null`. */
    evaluate(values: (field: string) => number | null): number | null;
}

export class FormulaError extends Error {
    constructor(
        message: string,
        /** Позиция символа (с 0), на которой ошибка. */
        readonly position: number,
    ) {
        super(message);
        this.name = 'FormulaError';
    }
}

type Token =
    | { kind: 'num'; value: number; at: number }
    | { kind: 'name'; name: string; at: number }
    | { kind: 'op'; op: '+' | '-' | '*' | '/' | '(' | ')'; at: number }
    | { kind: 'end'; at: number };

const OPS: Record<string, '+' | '-' | '*' | '/' | '(' | ')'> = {
    '+': '+',
    '-': '-',
    '−': '-',
    '*': '*',
    '×': '*',
    '·': '*',
    '/': '/',
    '÷': '/',
    '(': '(',
    ')': ')',
};

const MAX_LENGTH = 500;

function tokenize(source: string, known: ReadonlySet<string>): Token[] {
    const tokens: Token[] = [];
    let i = 0;
    while (i < source.length) {
        const ch = source[i] as string;
        if (/\s/.test(ch)) {
            i += 1;
            continue;
        }
        const num = /^(?:\d+(?:[.,]\d+)?|[.,]\d+)/.exec(source.slice(i));
        if (num) {
            tokens.push({ kind: 'num', value: Number(num[0].replace(',', '.')), at: i });
            i += num[0].length;
            continue;
        }
        const name = /^[a-z][a-z0-9_]*(?:-[a-z0-9_]+)*/.exec(source.slice(i));
        if (name) {
            // Дефис внутри имени — только для объявленного поля (`time-criticality`), иначе минус.
            let value = name[0];
            while (value.includes('-') && !known.has(value)) {
                value = value.slice(0, value.lastIndexOf('-'));
            }
            tokens.push({ kind: 'name', name: value, at: i });
            i += value.length;
            continue;
        }
        const op = OPS[ch];
        if (op) {
            tokens.push({ kind: 'op', op, at: i });
            i += 1;
            continue;
        }
        throw new FormulaError(`Непонятный символ «${ch}»`, i);
    }
    tokens.push({ kind: 'end', at: source.length });
    return tokens;
}

function parse(source: string, known: ReadonlySet<string>): Node {
    const tokens = tokenize(source, known);
    let pos = 0;
    const peek = () => tokens[pos] as Token;
    const isOp = (t: Token, ...ops: string[]) => t.kind === 'op' && ops.includes(t.op);
    let depth = 0;

    function expression(): Node {
        let left = term();
        for (let t = peek(); isOp(t, '+', '-'); t = peek()) {
            pos += 1;
            left = { kind: 'bin', op: (t as { op: '+' | '-' }).op, left, right: term() };
        }
        return left;
    }

    function term(): Node {
        let left = factor();
        for (let t = peek(); isOp(t, '*', '/'); t = peek()) {
            pos += 1;
            left = { kind: 'bin', op: (t as { op: '*' | '/' }).op, left, right: factor() };
        }
        return left;
    }

    function factor(): Node {
        const t = peek();
        if (depth > 50) throw new FormulaError('Слишком глубокая вложенность', t.at);
        if (isOp(t, '-', '+')) {
            pos += 1;
            depth += 1;
            const arg = factor();
            depth -= 1;
            return (t as { op: string }).op === '-' ? { kind: 'neg', arg } : arg;
        }
        if (t.kind === 'num') {
            pos += 1;
            return { kind: 'num', value: t.value };
        }
        if (t.kind === 'name') {
            pos += 1;
            return { kind: 'field', name: t.name };
        }
        if (isOp(t, '(')) {
            pos += 1;
            depth += 1;
            const inner = expression();
            depth -= 1;
            const close = peek();
            if (!isOp(close, ')')) throw new FormulaError('Не хватает «)»', close.at);
            pos += 1;
            return inner;
        }
        if (t.kind === 'end') throw new FormulaError('Формула обрывается', t.at);
        throw new FormulaError(`Лишний символ «${source[t.at] ?? ''}»`, t.at);
    }

    if (peek().kind === 'end') throw new FormulaError('Формула пустая', 0);
    const node = expression();
    const rest = peek();
    if (rest.kind !== 'end') {
        throw new FormulaError(`Лишний символ «${source[rest.at] ?? ''}»`, rest.at);
    }
    return node;
}

function collect(node: Node, into: string[]): void {
    switch (node.kind) {
        case 'field':
            if (!into.includes(node.name)) into.push(node.name);
            return;
        case 'neg':
            collect(node.arg, into);
            return;
        case 'bin':
            collect(node.left, into);
            collect(node.right, into);
            return;
        default:
            return;
    }
}

function run(node: Node, values: (field: string) => number | null): number | null {
    switch (node.kind) {
        case 'num':
            return node.value;
        case 'field':
            return values(node.name);
        case 'neg': {
            const v = run(node.arg, values);
            return v === null ? null : -v;
        }
        case 'bin': {
            const a = run(node.left, values);
            if (a === null) return null;
            const b = run(node.right, values);
            if (b === null) return null;
            if (node.op === '/' && b === 0) return null;
            const r =
                node.op === '+' ? a + b : node.op === '-' ? a - b : node.op === '*' ? a * b : a / b;
            return Number.isFinite(r) ? r : null;
        }
    }
}

/**
 * Разбирает формулу. `fields` — объявленные критерии: нужны для имён с дефисом и проверки,
 * что формула не ссылается на неизвестное поле. Ошибка — `FormulaError` с позицией.
 */
export function compileFormula(source: string, fields?: Iterable<string>): Formula {
    if (source.length > MAX_LENGTH) {
        throw new FormulaError(`Формула длиннее ${MAX_LENGTH} символов`, MAX_LENGTH);
    }
    const known = new Set(fields ?? []);
    const node = parse(source, known);
    const used: string[] = [];
    collect(node, used);
    if (fields) {
        const unknown = used.find((f) => !known.has(f));
        if (unknown) {
            throw new FormulaError(
                `Поля «${unknown}» нет в prioritization.fields`,
                source.indexOf(unknown),
            );
        }
    }
    return {
        source,
        fields: used,
        evaluate: (values) => run(node, values),
    };
}

const cache = new Map<string, Formula | FormulaError>();

/** Скомпилированная формула из кэша; ошибка разбора — `null` (балла нет). */
export function cachedFormula(source: string, fields?: readonly string[]): Formula | null {
    const key = `${fields?.join(',') ?? ''}\n${source}`;
    let entry = cache.get(key);
    if (!entry) {
        try {
            entry = compileFormula(source, fields);
        } catch (error) {
            if (!(error instanceof FormulaError)) throw error;
            entry = error;
        }
        if (cache.size > 100) cache.clear();
        cache.set(key, entry);
    }
    return entry instanceof FormulaError ? null : entry;
}
