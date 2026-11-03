import { isMap, isScalar, isSeq, type Node, parse, parseDocument, Scalar, stringify } from 'yaml';

import { emitScalar } from './emit';
import { clone, deepEqual, isPlainObject } from './equal';
import { detectEol } from './frontmatter';
import { type FormatIssue, yamlIssues } from './issues';
import { orderKeys } from './markdown';

/** Разобранный YAML-конфиг (`workspace.yml`, `access.yml`, `agents/*.yml`). */
export interface YamlFile {
    data: Record<string, unknown>;
    /** Откуда файл прочитан; `null` — новый файл. */
    source: { text: string; data: Record<string, unknown> } | null;
}

export type YamlParse =
    { success: true; file: YamlFile } | { success: false; issues: FormatIssue[] };

export function parseYaml(text: string): YamlParse {
    const doc = parseDocument(text);
    const issues = yamlIssues(doc);
    if (issues.length > 0) return { success: false, issues };
    const value: unknown = doc.toJS();
    if (value !== null && !isPlainObject(value)) {
        return {
            success: false,
            issues: [{ message: 'Ожидается объект на верхнем уровне', line: 1 }],
        };
    }
    const data = value ?? {};
    return { success: true, file: { data, source: { text, data: clone(data) } } };
}

interface Edit {
    start: number;
    end: number;
    text: string;
}

/**
 * Записывает конфиг точечно: изменённые скаляры меняются на месте, остальной текст — комментарии,
 * выравнивание, кавычки — не трогается. Если меняется структура (ключи, длина списков), ключ
 * верхнего уровня переписывается целиком; комментарии внутри него теряются. Новые ключи
 * встают по `order`.
 */
export function serializeYaml(file: YamlFile, order: readonly string[]): string {
    const { source } = file;
    if (!source) return canonicalYaml(file.data, order);
    if (deepEqual(file.data, source.data)) return source.text;

    const text = source.text;
    const eol = detectEol(text);
    const doc = parseDocument(text);
    const root = doc.contents;
    if (!isMap(root) || root.flow) return canonicalYaml(file.data, order, eol);

    const edits: Edit[] = [];
    const pairs = new Map<string, (typeof root.items)[number]>();
    for (const pair of root.items) {
        if (isScalar(pair.key)) pairs.set(String(pair.key.value), pair);
    }

    for (const [key, pair] of pairs) {
        const keyNode = pair.key as Scalar;
        const lineStart = startOfLine(text, keyNode.range?.[0] ?? 0);
        const valueNode = pair.value as Node | null;
        const lineEnd = endOfLine(text, valueNode?.range?.[1] ?? keyNode.range?.[1] ?? 0);
        if (!Object.hasOwn(file.data, key)) {
            edits.push({ start: lineStart, end: lineEnd, text: '' });
            continue;
        }
        const before = source.data[key];
        const after = file.data[key];
        if (deepEqual(before, after)) continue;
        const inPlace = valueNode ? diffNode(valueNode, before, after, false) : null;
        if (inPlace) {
            edits.push(...inPlace);
        } else {
            edits.push({ start: lineStart, end: lineEnd, text: emitPair(key, after, eol) });
        }
    }

    // Новые ключи — перед первым существующим ключом, который идёт позже по порядку схемы.
    const existing = [...pairs.keys()].filter((key) => Object.hasOwn(file.data, key));
    const added = Object.keys(file.data)
        .filter((k) => !pairs.has(k))
        .sort((a, b) => rankOf(a, order) - rankOf(b, order));
    for (const key of added) {
        const rank = rankOf(key, order);
        const next = existing.find((other) => rankOf(other, order) > rank);
        const nextPair = next === undefined ? undefined : pairs.get(next);
        const at = nextPair
            ? startOfLine(text, (nextPair.key as Scalar).range?.[0] ?? 0)
            : text.length;
        const prefix = at === text.length && text.length > 0 && !text.endsWith('\n') ? eol : '';
        edits.push({ start: at, end: at, text: prefix + emitPair(key, file.data[key], eol) });
    }

    const result = applyEdits(text, edits);
    // Страховка: если точечная правка дала не те данные, пишем файл канонически.
    return deepEqual(parse(result) ?? {}, file.data)
        ? result
        : canonicalYaml(file.data, order, eol);
}

/** Конфиг с нуля: ключи по `order`, неизвестные — после них. */
export function canonicalYaml(
    data: Record<string, unknown>,
    order: readonly string[],
    eol = '\n',
): string {
    const keys = orderKeys(data, order);
    return keys.map((key) => emitPair(key, data[key], eol)).join('');
}

function emitPair(key: string, value: unknown, eol: string): string {
    const text = stringify({ [key]: value }, { lineWidth: 0 });
    return eol === '\n' ? text : text.replace(/\n/g, eol);
}

function rankOf(key: string, order: readonly string[]): number {
    const i = order.indexOf(key);
    return i === -1 ? order.length : i;
}

/** Правки на месте для узла или `null`, если на месте не получится. */
function diffNode(node: Node, before: unknown, after: unknown, inFlow: boolean): Edit[] | null {
    if (isScalar(node)) {
        if (Array.isArray(after) || isPlainObject(after)) return null;
        const text = formatLike(node, after, inFlow);
        const range = node.range;
        return text === null || !range ? null : [{ start: range[0], end: range[1], text }];
    }
    if (isMap(node) && isPlainObject(before) && isPlainObject(after)) {
        const keys = Object.keys(after);
        if (!deepEqual([...keys].sort(), Object.keys(before).sort())) return null;
        const edits: Edit[] = [];
        for (const pair of node.items) {
            if (!isScalar(pair.key)) return null;
            const key = String(pair.key.value);
            if (deepEqual(before[key], after[key])) continue;
            const value = pair.value as Node | null;
            const sub = value
                ? diffNode(value, before[key], after[key], inFlow || Boolean(node.flow))
                : null;
            if (!sub) return null;
            edits.push(...sub);
        }
        return edits;
    }
    if (
        isSeq(node) &&
        Array.isArray(before) &&
        Array.isArray(after) &&
        before.length === after.length
    ) {
        const edits: Edit[] = [];
        for (const [i, item] of node.items.entries()) {
            if (deepEqual(before[i], after[i])) continue;
            const sub = item
                ? diffNode(item as Node, before[i], after[i], inFlow || Boolean(node.flow))
                : null;
            if (!sub) return null;
            edits.push(...sub);
        }
        return edits;
    }
    return null;
}

/** Новое значение скаляра в той же форме записи, что и старое. */
function formatLike(node: Scalar, value: unknown, inFlow: boolean): string | null {
    if (node.type === Scalar.BLOCK_LITERAL || node.type === Scalar.BLOCK_FOLDED) return null;
    if (typeof value === 'string') {
        if (/[\r\n]/.test(value)) return null;
        if (node.type === Scalar.QUOTE_DOUBLE) return JSON.stringify(value);
        if (node.type === Scalar.QUOTE_SINGLE) return `'${value.replace(/'/g, "''")}'`;
    }
    return emitScalar(value, inFlow ? 'flow' : 'block');
}

function startOfLine(text: string, index: number): number {
    return text.lastIndexOf('\n', index - 1) + 1;
}

function endOfLine(text: string, index: number): number {
    const i = text.indexOf('\n', Math.max(index - 1, 0));
    return i === -1 ? text.length : i + 1;
}

function applyEdits(text: string, edits: Edit[]): string {
    let result = text;
    // С конца файла; вставки в одну точку — в обратном порядке, чтобы сохранить их очерёдность.
    const sorted = edits
        .map((edit, i) => ({ ...edit, i }))
        .sort((a, b) => b.start - a.start || b.end - a.end || b.i - a.i);
    for (const edit of sorted) {
        result = result.slice(0, edit.start) + edit.text + result.slice(edit.end);
    }
    return result;
}
