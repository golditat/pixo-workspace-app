import { ARTIFACT_META_FIELD_ORDER, findJsonScript } from '../schema/artifact';
import { clone, deepEqual, isPlainObject } from './equal';
import type { FormatIssue } from './issues';
import { orderKeys } from './markdown';

/** Артефакт: метаданные и сохранённое состояние; остальной HTML не разбирается. */
export interface ArtifactFile {
    meta: Record<string, unknown>;
    /** Содержимое `artifact-state`; `undefined` — состояния нет. */
    state: unknown;
    source: { html: string; meta: Record<string, unknown>; state: unknown };
}

export type ArtifactParse =
    { success: true; file: ArtifactFile } | { success: false; issues: FormatIssue[] };

function readJson(
    html: string,
    id: string,
): { ok: true; value: unknown; found: boolean } | { ok: false } {
    const at = findJsonScript(html, id);
    if (!at) return { ok: true, value: undefined, found: false };
    try {
        return {
            ok: true,
            value: JSON.parse(html.slice(at.contentStart, at.contentEnd)) as unknown,
            found: true,
        };
    } catch {
        return { ok: false };
    }
}

/** Читает `artifact-meta` и `artifact-state`. Схему метаданных проверяет `checkArtifactHtml`. */
export function parseArtifact(html: string): ArtifactParse {
    const meta = readJson(html, 'artifact-meta');
    if (!meta.ok) return { success: false, issues: [{ message: 'artifact-meta — не JSON' }] };
    if (!meta.found) return { success: false, issues: [{ message: 'Нет artifact-meta' }] };
    if (!isPlainObject(meta.value))
        return { success: false, issues: [{ message: 'artifact-meta — не объект' }] };
    const state = readJson(html, 'artifact-state');
    if (!state.ok) return { success: false, issues: [{ message: 'artifact-state — не JSON' }] };
    return {
        success: true,
        file: {
            meta: meta.value,
            state: state.value,
            source: { html, meta: clone(meta.value), state: clone(state.value) },
        },
    };
}

/** JSON внутри `<script>`: `<` экранируется, чтобы `</script>` в строке не закрыл тег. */
function scriptJson(value: unknown): string {
    return JSON.stringify(value, null, 2).replace(/</g, '\\u003c');
}

/**
 * Записывает артефакт: меняет только содержимое скриптов `artifact-meta` и `artifact-state`.
 * Новое состояние вставляется сразу после `artifact-meta`.
 */
export function serializeArtifact(file: ArtifactFile): string {
    let html = file.source.html;
    const stateChanged = !deepEqual(file.state, file.source.state);
    if (stateChanged) {
        const at = findJsonScript(html, 'artifact-state');
        if (file.state === undefined) {
            if (at) {
                // Вместе с переводом строки перед тегом — его добавляет вставка ниже.
                const start = html[at.tagStart - 1] === '\n' ? at.tagStart - 1 : at.tagStart;
                html = html.slice(0, start) + html.slice(at.tagEnd);
            }
        } else if (at) {
            html =
                html.slice(0, at.contentStart) + scriptJson(file.state) + html.slice(at.contentEnd);
        } else {
            const meta = findJsonScript(html, 'artifact-meta');
            const tag = `<script type="application/json" id="artifact-state">${scriptJson(file.state)}</script>`;
            const insertAt = meta?.tagEnd ?? 0;
            html = `${html.slice(0, insertAt)}\n${tag}${html.slice(insertAt)}`;
        }
    }
    if (!deepEqual(file.meta, file.source.meta)) {
        const at = findJsonScript(html, 'artifact-meta');
        if (at) {
            const ordered = Object.fromEntries(
                orderKeys(file.meta, ARTIFACT_META_FIELD_ORDER).map((key) => [key, file.meta[key]]),
            );
            html = html.slice(0, at.contentStart) + scriptJson(ordered) + html.slice(at.contentEnd);
        }
    }
    return html;
}
