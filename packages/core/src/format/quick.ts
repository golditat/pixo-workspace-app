import { parseDocument } from 'yaml';

import { isPlainObject } from './equal';
import { splitMarkdown } from './frontmatter';

/** Значение не разобрать быстро — нужен полный разбор. */
const SLOW = Symbol('slow');

const INT = /^[-+]?[0-9]+$/;
const FLOAT = /^[-+]?(?:\.[0-9]+|[0-9]+\.[0-9]*)(?:[eE][-+]?[0-9]+)?$|^[-+]?[0-9]+[eE][-+]?[0-9]+$/;
/** Простой скаляр без особых символов YAML — строка как есть. */
const PLAIN = /^[^\s\-?:,[\]{}#&*!|>'"%@`][^#]*$/;
const PLAIN_IN_FLOW = /^[^\s\-?:,[\]{}#&*!|>'"%@`][^,[\]{}#:]*$/;

function scalar(raw: string, flow: boolean): unknown {
    const value = raw.trim();
    if (value === '' || value === 'null' || value === '~') return null;
    if (value === 'true') return true;
    if (value === 'false') return false;
    if (INT.test(value)) {
        const n = Number(value);
        return Number.isSafeInteger(n) ? n : SLOW;
    }
    if (FLOAT.test(value)) return Number(value);
    if (value.startsWith('"')) {
        if (!value.endsWith('"') || value.length < 2 || /\\[^"\\/bfnrtu]/.test(value)) return SLOW;
        try {
            const parsed: unknown = JSON.parse(value);
            return typeof parsed === 'string' ? parsed : SLOW;
        } catch {
            return SLOW;
        }
    }
    if (value.startsWith("'")) {
        const inner = value.slice(1, -1);
        if (!value.endsWith("'") || value.length < 2 || inner.replace(/''/g, '').includes("'"))
            return SLOW;
        return inner.replace(/''/g, "'");
    }
    // Особые слова и формы YAML 1.2 (True, NULL, .inf, 0x1F, 0o7) — пусть решает полный разбор.
    if (
        /^(?:True|TRUE|False|FALSE|Null|NULL|[-+]?\.(?:inf|Inf|INF)|\.(?:nan|NaN|NAN)|0x[0-9a-fA-F]+|0o[0-7]+)$/.test(
            value,
        )
    )
        return SLOW;
    if (!(flow ? PLAIN_IN_FLOW : PLAIN).test(value) || value.includes(': ') || value.endsWith(':'))
        return SLOW;
    return value;
}

function flowValue(raw: string): unknown {
    const value = raw.trim();
    if (value.startsWith('[')) {
        if (!value.endsWith(']')) return SLOW;
        const inner = value.slice(1, -1).trim();
        if (inner === '') return [];
        const items: unknown[] = [];
        for (const part of inner.split(',')) {
            const item = scalar(part, true);
            if (item === SLOW || part.trim() === '') return SLOW;
            items.push(item);
        }
        return items;
    }
    if (value.startsWith('{')) {
        if (!value.endsWith('}')) return SLOW;
        const inner = value.slice(1, -1).trim();
        const map: Record<string, unknown> = {};
        if (inner === '') return map;
        for (const part of inner.split(',')) {
            const match = /^\s*([A-Za-z0-9_][A-Za-z0-9_-]*):\s+(.*)$/.exec(part);
            if (!match) return SLOW;
            const item = scalar(match[2] ?? '', true);
            if (item === SLOW || (match[1] ?? '') in map) return SLOW;
            map[match[1] ?? ''] = item;
        }
        return map;
    }
    return scalar(value, false);
}

/**
 * Быстрый разбор frontmatter в каноническом виде приложения (P-04): ключи верхнего уровня, объекты
 * верхнего уровня блоком с отступом 2, списки и вложенные объекты — в строку. Всё остальное
 * (комментарии, блочные списки, многострочные строки, якоря) — полным разбором `yaml`.
 * Нужен, где разбираются сотни задач сразу: доска, списки.
 */
export function quickFrontmatter(yaml: string): Record<string, unknown> | null {
    const data: Record<string, unknown> = {};
    let nested: Record<string, unknown> | null = null;
    let nestedKey: string | null = null;
    // `key:` без вложенных строк — это null, как в YAML.
    const close = () => {
        if (nestedKey !== null && nested && Object.keys(nested).length === 0)
            data[nestedKey] = null;
        nested = null;
        nestedKey = null;
    };
    for (const line of yaml.split(/\r?\n/)) {
        if (line.trim() === '') continue;
        const top = /^([A-Za-z0-9_][A-Za-z0-9_-]*):(?:[ \t]+(.*)|[ \t]*)$/.exec(line);
        if (top) {
            close();
            const key = top[1] ?? '';
            if (key in data) return null;
            const rest = top[2] ?? '';
            if (rest.trim() === '') {
                nested = {};
                nestedKey = key;
                data[key] = nested;
                continue;
            }
            const value = flowValue(rest);
            if (value === SLOW) return null;
            data[key] = value;
            continue;
        }
        const sub = /^ {2}([A-Za-z0-9_][A-Za-z0-9_-]*):[ \t]+(.*)$/.exec(line);
        const target: Record<string, unknown> | null = nested;
        if (!sub || target === null || (sub[1] ?? '') in target) return null;
        const value = flowValue(sub[2] ?? '');
        if (value === SLOW) return null;
        target[sub[1] ?? ''] = value;
    }
    close();
    return data;
}

/**
 * Данные frontmatter Markdown-файла: быстрый путь, иначе полный разбор. `null` — битый YAML
 * или frontmatter не объект. Файл без frontmatter — `{}`.
 */
export function readFrontmatter(
    text: string,
): { data: Record<string, unknown>; body: string } | null {
    const parts = splitMarkdown(text);
    if (parts.yaml === null) return { data: {}, body: parts.body };
    const quick = quickFrontmatter(parts.yaml);
    if (quick) return { data: quick, body: parts.body };
    const doc = parseDocument(parts.yaml);
    if (doc.errors.length > 0) return null;
    const value: unknown = doc.toJS();
    if (value !== null && !isPlainObject(value)) return null;
    return { data: value ?? {}, body: parts.body };
}
