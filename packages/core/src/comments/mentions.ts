import { findLinkSpans } from '../links/graph';

/** `@логин` — не часть почты или другого слова; логин — как в `loginSchema`, без точки в конце. */
const MENTION = /(^|[^\p{L}\p{N}_.@-])@([A-Za-z0-9](?:[A-Za-z0-9._-]{0,98}[A-Za-z0-9_-])?)/gu;

/** Вне блоков кода и `инлайн-кода`. */
function visibleText(text: string): string {
    let fence: string | null = null;
    return text
        .split('\n')
        .map((line) => {
            const marker = /^\s*(`{3,}|~{3,})/.exec(line)?.[1];
            if (marker) {
                if (fence === null) fence = marker;
                else if (marker[0] === fence[0] && marker.length >= fence.length) fence = null;
                return '';
            }
            return fence === null
                ? line.replace(/`[^`]*`/g, (code) => ' '.repeat(code.length))
                : '';
        })
        .join('\n');
}

/** Упоминания `@логин` в тексте, без повторов, в порядке появления. */
export function extractMentions(text: string): string[] {
    const found = new Set<string>();
    for (const match of visibleText(text).matchAll(MENTION)) found.add(match[2] ?? '');
    found.delete('');
    return [...found];
}

/** Кусок текста для показа: текст, ссылка `[[…]]` или упоминание `@логин`. */
export type TextSegment =
    | { text: string }
    | { link: string; alias: string | null }
    | { mention: string }
    | { code: string };

function splitMentions(text: string, into: TextSegment[]): void {
    // Инлайн-код — как есть, упоминания внутри него не ищем.
    let codeAt = 0;
    for (const match of text.matchAll(/`([^`\n]+)`/g)) {
        const start = match.index ?? 0;
        if (start > codeAt) splitPlain(text.slice(codeAt, start), into);
        into.push({ code: match[1] ?? '' });
        codeAt = start + match[0].length;
    }
    if (codeAt < text.length) splitPlain(text.slice(codeAt), into);
}

function splitPlain(text: string, into: TextSegment[]): void {
    let at = 0;
    for (const match of text.matchAll(MENTION)) {
        const start = (match.index ?? 0) + (match[1] ?? '').length;
        if (start > at) into.push({ text: text.slice(at, start) });
        into.push({ mention: match[2] ?? '' });
        at = start + 1 + (match[2] ?? '').length;
    }
    if (at < text.length) into.push({ text: text.slice(at) });
}

/** Текст описания или комментария на куски — ссылки и упоминания в интерфейсе выделяются. */
export function textSegments(text: string): TextSegment[] {
    const segments: TextSegment[] = [];
    let at = 0;
    for (const span of findLinkSpans(text)) {
        if (span.start > at) splitMentions(text.slice(at, span.start), segments);
        segments.push({ link: span.target, alias: span.alias ? span.alias.slice(1) : null });
        at = span.end;
    }
    if (at < text.length) splitMentions(text.slice(at), segments);
    return segments;
}
