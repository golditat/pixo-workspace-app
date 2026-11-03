import { z } from 'zod';

import { authorSchema } from './primitives';

export const ARTIFACT_KINDS = ['diagram', 'chart', 'calculator', 'prototype', 'dashboard'] as const;
/** Сущности, которые артефакт может запросить у хоста через мост данных. */
export const ARTIFACT_ENTITIES = ['tasks', 'sprints'] as const;
/** Предельный размер файла артефакта, байт (M7). */
export const ARTIFACT_MAX_BYTES = 512 * 1024;

/** Порядок полей artifact-meta при записи. */
export const ARTIFACT_META_FIELD_ORDER = ['title', 'kind', 'data', 'prompt', 'created_by'] as const;

/** Содержимое `<script type="application/json" id="artifact-meta">`. */
export const artifactMetaSchema = z.looseObject({
    title: z.string().min(1),
    kind: z.enum(ARTIFACT_KINDS),
    data: z.array(z.enum(ARTIFACT_ENTITIES)).optional(),
    /** История запросов: первый запрос и правки словами, по порядку. */
    prompt: z.array(z.string().min(1)).optional(),
    created_by: authorSchema,
});

export type ArtifactMeta = z.infer<typeof artifactMetaSchema>;

export interface ArtifactIssue {
    message: string;
    path?: (string | number)[];
}

export type ArtifactCheck =
    | { success: true; meta: ArtifactMeta; state?: unknown }
    | { success: false; issues: ArtifactIssue[] };

/** Внешний адрес: схема с `:` (кроме data: и blob:) или `//host`. */
function isExternalUrl(url: string): boolean {
    const value = url.trim().toLowerCase();
    if (value.startsWith('//')) return true;
    const scheme = /^([a-z][a-z0-9+.-]*):/.exec(value)?.[1];
    return scheme !== undefined && scheme !== 'data' && scheme !== 'blob';
}

export interface JsonScriptLocation {
    /** Сколько таких скриптов в файле. */
    count: number;
    /** Начало и конец тега `<script>…</script>` первого из них. */
    tagStart: number;
    tagEnd: number;
    /** Начало и конец содержимого между тегами. */
    contentStart: number;
    contentEnd: number;
}

/** Ищет `<script type="application/json" id="…">`; `null` — такого нет. */
export function findJsonScript(html: string, id: string): JsonScriptLocation | null {
    const re = new RegExp(
        `(<script\\b(?=[^>]*\\bid\\s*=\\s*["']${id}["'])(?=[^>]*\\btype\\s*=\\s*["']application/json["'])[^>]*>)([\\s\\S]*?)</script\\s*>`,
        'gi',
    );
    const matches = [...html.matchAll(re)];
    const first = matches[0];
    if (!first) return null;
    const contentStart = first.index + (first[1] ?? '').length;
    return {
        count: matches.length,
        tagStart: first.index,
        tagEnd: first.index + first[0].length,
        contentStart,
        contentEnd: contentStart + (first[2] ?? '').length,
    };
}

function readJsonScript(
    html: string,
    id: string,
): { found: boolean; text?: string; duplicated?: boolean } {
    const found = findJsonScript(html, id);
    if (!found) return { found: false };
    return {
        found: true,
        text: html.slice(found.contentStart, found.contentEnd),
        duplicated: found.count > 1,
    };
}

function parseJson(text: string): { ok: true; value: unknown } | { ok: false } {
    try {
        return { ok: true, value: JSON.parse(text) as unknown };
    } catch {
        return { ok: false };
    }
}

/**
 * Проверяет файл `*.artifact.html`: размер, метаданные, отсутствие внешних скриптов, стилей и адресов.
 * Это проверка схемы, а не песочница: изоляцию даёт iframe с CSP (M7).
 */
export function checkArtifactHtml(html: string): ArtifactCheck {
    const issues: ArtifactIssue[] = [];

    const bytes = new TextEncoder().encode(html).length;
    if (bytes > ARTIFACT_MAX_BYTES) {
        issues.push({ message: `Артефакт больше 512 КБ (${Math.ceil(bytes / 1024)} КБ)` });
    }

    if (/<link\b/i.test(html)) {
        issues.push({ message: 'Тег <link> запрещён: стили и ресурсы — только внутри файла' });
    }
    if (/<script\b[^>]*\bsrc\s*=/i.test(html)) {
        issues.push({ message: 'Внешние скрипты <script src> запрещены' });
    }
    for (const match of html.matchAll(
        /\b(src|href|action|formaction|srcset)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/gi,
    )) {
        const url = match[2] ?? match[3] ?? match[4] ?? '';
        const urls =
            match[1]?.toLowerCase() === 'srcset'
                ? url.split(',').map((part) => part.trim().split(/\s+/)[0] ?? '')
                : [url];
        if (urls.some(isExternalUrl)) {
            issues.push({ message: `Внешний адрес запрещён: ${match[1]}="${url}"` });
        }
    }
    for (const match of html.matchAll(/(?:url\(|@import)\s*["']?\s*([^"')\s;]+)/gi)) {
        const url = match[1] ?? '';
        if (isExternalUrl(url)) {
            issues.push({ message: `Внешний адрес в CSS запрещён: ${url}` });
        }
    }

    let meta: ArtifactMeta | undefined;
    const metaScript = readJsonScript(html, 'artifact-meta');
    if (!metaScript.found) {
        issues.push({ message: 'Нет <script type="application/json" id="artifact-meta">' });
    } else {
        if (metaScript.duplicated)
            issues.push({ message: 'artifact-meta встречается больше одного раза' });
        const parsed = parseJson(metaScript.text ?? '');
        if (!parsed.ok) {
            issues.push({ message: 'artifact-meta — не JSON' });
        } else {
            const result = artifactMetaSchema.safeParse(parsed.value);
            if (result.success) {
                meta = result.data;
            } else {
                for (const issue of result.error.issues) {
                    issues.push({
                        message: issue.message,
                        path: ['artifact-meta', ...issue.path.map(pathPart)],
                    });
                }
            }
        }
    }

    let state: unknown;
    const stateScript = readJsonScript(html, 'artifact-state');
    if (stateScript.found) {
        const parsed = parseJson(stateScript.text ?? '');
        if (parsed.ok) state = parsed.value;
        else issues.push({ message: 'artifact-state — не JSON' });
    }

    if (issues.length > 0 || !meta) return { success: false, issues };
    return stateScript.found ? { success: true, meta, state } : { success: true, meta };
}

function pathPart(key: PropertyKey): string | number {
    return typeof key === 'number' ? key : String(key);
}
