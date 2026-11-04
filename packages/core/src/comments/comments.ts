import { parseMarkdown, serializeMarkdown } from '../format/markdown';
import { COMMENT_FIELD_ORDER } from '../schema/comment';

/** Комментарий из файла `comments/<ID>/<время>-<автор>.md`. */
export interface TaskComment {
    path: string;
    author: string;
    created: string;
    edited: string | null;
    replyTo: string | null;
    body: string;
}

function str(value: unknown): string | null {
    return typeof value === 'string' && value !== '' ? value : null;
}

function iso(now: number): string {
    return new Date(now).toISOString().replace(/\.\d{3}Z$/, 'Z');
}

export function parseComment(path: string, text: string): TaskComment {
    const parsed = parseMarkdown(text);
    const data = parsed.success ? parsed.file.data : {};
    return {
        path,
        author: str(data.author) ?? '',
        created: str(data.created) ?? '',
        edited: str(data.edited),
        replyTo: str(data.reply_to),
        body: (parsed.success ? parsed.file.body : text).trim(),
    };
}

/** Имя файла комментария без `.md` — так на него ссылается `reply_to`. */
export function commentStem(path: string): string {
    return path.slice(path.lastIndexOf('/') + 1).replace(/\.md$/, '');
}

/**
 * Каталог комментариев: к задаче — `comments/<ID>`, к документу — `comments/docs/<путь>`
 * (путь документа внутри `docs/` без `.md`, как в ТЗ).
 */
export function commentDir(target: string): string {
    if (target.startsWith('docs/'))
        return `comments/docs/${target.slice('docs/'.length).replace(/\.md$/, '')}`;
    return `comments/${target}`;
}

/** Чьё это: задача `TASK-0142` или документ `docs/payouts/sbp-spec.md` — по пути комментария. */
export function commentTarget(path: string): string | null {
    const match = /^comments\/(.+)\/[^/]+\.md$/.exec(path);
    if (!match?.[1]) return null;
    return match[1].startsWith('docs/') ? `${match[1]}.md` : match[1];
}

export interface NewComment {
    target: string;
    author: string;
    body: string;
    /** Имя файла комментария, на который это ответ. */
    replyTo?: string;
}

/**
 * Новый комментарий (M3): один файл на комментарий, так два человека никогда не правят один файл.
 * Имя — `<YYYYMMDDTHHMMSSZ>-<автор>.md`; агент `agent:x` в имени — `agent-x`. Если такое имя уже
 * занято (две отправки за секунду), время сдвигается на секунду вперёд.
 */
export function createComment(
    comment: NewComment,
    now: number = Date.now(),
    taken: ReadonlySet<string> = new Set(),
): { path: string; text: string } {
    const dir = commentDir(comment.target);
    const name = comment.author.replace(':', '-');
    let at = Math.floor(now / 1000) * 1000;
    const pathAt = (t: number) => `${dir}/${iso(t).replace(/[-:]/g, '')}-${name}.md`;
    while (taken.has(pathAt(at))) at += 1000;
    const data: Record<string, unknown> = { author: comment.author, created: iso(at) };
    if (comment.replyTo) data.reply_to = comment.replyTo;
    const text = serializeMarkdown(
        { data, body: `${comment.body.trim()}\n`, source: null },
        COMMENT_FIELD_ORDER,
    );
    return { path: pathAt(at), text };
}

/** Новый текст комментария: тело заменяется, `edited` — время правки; автор и `created` те же. */
export function editComment(text: string, body: string, now: number = Date.now()): string {
    const parsed = parseMarkdown(text);
    if (!parsed.success) return text;
    const file = parsed.file;
    if (file.body.trim() === body.trim()) return text;
    return serializeMarkdown(
        { ...file, data: { ...file.data, edited: iso(now) }, body: `${body.trim()}\n` },
        COMMENT_FIELD_ORDER,
    );
}

/** Править и удалять комментарий может только автор или администратор (M3). */
export function canManageComment(
    author: string,
    login: string | null,
    role: string | null,
): boolean {
    if (role === 'admin') return true;
    return login !== null && login !== '' && author === login;
}
