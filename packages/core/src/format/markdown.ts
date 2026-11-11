import { parseDocument } from 'yaml';

import { emitFrontmatter } from './emit';
import { clone, deepEqual, isPlainObject } from './equal';
import { joinMarkdown, splitMarkdown } from './frontmatter';
import { type FormatIssue, yamlIssues } from './issues';

/** Разобранный Markdown-файл: frontmatter, тело и исходный текст для записи без лишних правок. */
export interface MarkdownFile {
    /** Поля frontmatter. Нет frontmatter — пустой объект. */
    data: Record<string, unknown>;
    /** Тело как есть, с исходными переводами строк. */
    body: string;
    /** Откуда файл прочитан; `null` — новый файл. */
    source: MarkdownSource | null;
}

export interface MarkdownSource {
    text: string;
    head: string;
    data: Record<string, unknown>;
    body: string;
    bom: boolean;
    eol: '\n' | '\r\n';
    hasFrontmatter: boolean;
}

export type MarkdownParse =
    { success: true; file: MarkdownFile } | { success: false; issues: FormatIssue[] };

/** Читает Markdown с YAML-frontmatter. Даты остаются строками (YAML 1.2, схема core). */
export function parseMarkdown(text: string): MarkdownParse {
    const parts = splitMarkdown(text);
    let data: Record<string, unknown> = {};
    if (parts.yaml !== null) {
        const doc = parseDocument(parts.yaml);
        const issues = yamlIssues(doc, 1);
        if (issues.length > 0) return { success: false, issues };
        const value: unknown = doc.toJS();
        if (value !== null && !isPlainObject(value)) {
            return {
                success: false,
                issues: [{ message: 'Frontmatter должен быть объектом', line: 2 }],
            };
        }
        data = value ?? {};
    }
    return {
        success: true,
        file: {
            data,
            body: parts.body,
            source: {
                text,
                head: parts.head,
                data: clone(data),
                body: parts.body,
                bom: parts.bom,
                eol: parts.eol,
                hasFrontmatter: parts.yaml !== null,
            },
        },
    };
}

/** Новый файл, ещё не записанный на диск. */
export function createMarkdown(data: Record<string, unknown>, body = ''): MarkdownFile {
    return { data, body, source: null };
}

/** Порядок ключей: известные — по `order`, неизвестные — после них, в порядке файла. */
export function orderKeys(data: Record<string, unknown>, order: readonly string[]): string[] {
    const known = order.filter((key) => Object.hasOwn(data, key));
    const unknown = Object.keys(data).filter((key) => !order.includes(key));
    return [...known, ...unknown];
}

/**
 * Записывает файл. Данные не менялись — frontmatter остаётся байт-в-байт; тело не менялось —
 * тело тоже. Изменённый frontmatter пишется канонически: поля по `order`, неизвестные в конце.
 */
export function serializeMarkdown(file: MarkdownFile, order: readonly string[]): string {
    const { source } = file;
    if (source && deepEqual(file.data, source.data)) {
        return file.body === source.body ? source.text : source.head + file.body;
    }
    const eol = source?.eol ?? '\n';
    const keys = orderKeys(file.data, order);
    // Документ без frontmatter так и остаётся без него, пока в нём нет полей.
    if (keys.length === 0 && !source?.hasFrontmatter) {
        return (source?.bom ? '﻿' : '') + file.body;
    }
    return joinMarkdown({
        bom: source?.bom ?? false,
        eol,
        yaml: emitFrontmatter(file.data, keys, eol),
        body: file.body,
    });
}

/** Канонический вид файла — как если бы его записали с нуля. */
export function canonicalMarkdown(file: MarkdownFile, order: readonly string[]): string {
    return serializeMarkdown({ ...file, source: null }, order);
}
