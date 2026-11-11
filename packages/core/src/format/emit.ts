import { parse, stringify } from 'yaml';

import { isPlainObject } from './equal';

/**
 * Канонический YAML frontmatter, как в примере ТЗ:
 *
 *     blocked_by: [TASK-0139]
 *     score:
 *       reach: 400
 *       confidence: { value: 0.8, source: ai }
 *
 * Верхний уровень — блоком, объекты верхнего уровня — блоком с отступом 2, всё глубже и списки
 * скаляров — в строку. Списки объектов — блоком, каждый элемент в строку.
 */
export function emitFrontmatter(
    data: Record<string, unknown>,
    keys: readonly string[],
    eol = '\n',
): string {
    const lines: string[] = [];
    for (const key of keys) {
        if (!Object.hasOwn(data, key) || data[key] === undefined) continue;
        lines.push(...emitEntry(key, data[key], ''));
    }
    return lines.map((line) => line + eol).join('');
}

function emitEntry(key: string, value: unknown, indent: string): string[] {
    const k = indent + emitKey(key);
    if (Array.isArray(value)) {
        if (value.length === 0 || value.every((item) => !isCollection(item))) {
            return [`${k}: ${emitFlow(value)}`];
        }
        return [`${k}:`, ...value.map((item) => `${indent}  - ${emitFlow(item)}`)];
    }
    if (isPlainObject(value)) {
        const entries = Object.entries(value).filter(([, v]) => v !== undefined);
        if (entries.length === 0 || indent !== '') return [`${k}: ${emitFlow(value)}`];
        return [`${k}:`, ...entries.flatMap(([sub, v]) => [`  ${emitKey(sub)}: ${emitFlow(v)}`])];
    }
    if (typeof value === 'string' && /[\r\n]/.test(value)) {
        // Многострочный текст — блочным скаляром, его форму выбирает библиотека.
        const text = stringify({ [key]: value }, { lineWidth: 0 }).replace(/\n$/, '');
        return text.split('\n').map((line) => indent + line);
    }
    return [`${k}: ${emitScalar(value, 'block')}`];
}

function isCollection(value: unknown): boolean {
    return Array.isArray(value) || isPlainObject(value);
}

function emitKey(key: string): string {
    return /^[A-Za-z_][\w.-]*$/.test(key) ? key : JSON.stringify(key);
}

/** Значение в строку: `[a, b]`, `{ value: 0.8, source: ai }`, скаляр. */
export function emitFlow(value: unknown): string {
    if (Array.isArray(value)) return `[${value.map(emitFlow).join(', ')}]`;
    if (isPlainObject(value)) {
        const entries = Object.entries(value).filter(([, v]) => v !== undefined);
        if (entries.length === 0) return '{}';
        return `{ ${entries.map(([k, v]) => `${emitKey(k)}: ${emitFlow(v)}`).join(', ')} }`;
    }
    return emitScalar(value, 'flow');
}

/** Скаляр без кавычек, если он читается обратно тем же значением, иначе — в двойных кавычках. */
export function emitScalar(value: unknown, context: 'block' | 'flow'): string {
    if (value === null) return 'null';
    if (typeof value === 'boolean') return value ? 'true' : 'false';
    if (typeof value === 'number') {
        if (Number.isNaN(value)) return '.nan';
        if (!Number.isFinite(value)) return value > 0 ? '.inf' : '-.inf';
        return String(value);
    }
    if (typeof value === 'string') {
        return isPlainSafe(value, context) ? value : JSON.stringify(value);
    }
    throw new TypeError(`Нельзя записать в YAML значение типа ${typeof value}`);
}

function isPlainSafe(value: string, context: 'block' | 'flow'): boolean {
    if (value === '' || value !== value.trim() || /[\r\n\t]/.test(value)) return false;
    if (context === 'flow' && /[,[\]{}]/.test(value)) return false;
    try {
        const parsed: unknown =
            context === 'flow'
                ? parse(`[${value}]`)
                : (parse(`k: ${value}`) as Record<string, unknown>).k;
        return context === 'flow'
            ? Array.isArray(parsed) && parsed.length === 1 && parsed[0] === value
            : parsed === value;
    } catch {
        return false;
    }
}
