import { commentTarget, parseComment } from '../comments/comments';
import { extractMentions } from '../comments/mentions';
import { readFrontmatter } from '../format/quick';
import { detectFileKind } from '../schema/files';
import type { StatusInfo } from '../tasks/status';

/**
 * Уведомления в чат команды (M8, P-37): задание GitLab CI на push в main разбирает изменения и
 * шлёт одно сообщение ботом в `integrations.messenger.chat`. События — назначение, упоминание
 * в комментарии, смена статуса задачи активного спринта.
 */

export interface MessengerInput {
    /** Файлы push: путь → было / стало (`null` — файла нет). */
    changes: ReadonlyMap<string, { before: string | null; after: string | null }>;
    statuses: readonly StatusInfo[];
    /** Активные спринты (`status: active` в `sprints/*.md`). */
    activeSprints: ReadonlySet<string>;
    /** Кто отправил изменения — логин GitLab. */
    author: string | null;
}

function data(text: string | null): Record<string, unknown> {
    return text === null ? {} : (readFrontmatter(text)?.data ?? {});
}

function str(value: unknown): string | null {
    return typeof value === 'string' && value !== '' ? value : null;
}

/** Строки сообщения; пусто — писать в чат нечего. */
export function messengerLines(input: MessengerInput): string[] {
    const label = (id: string) => input.statuses.find((s) => s.id === id)?.label ?? id;
    const lines: string[] = [];
    const by = input.author ? ` (${input.author})` : '';
    for (const [path, { before, after }] of [...input.changes].sort(([a], [b]) =>
        a < b ? -1 : 1,
    )) {
        if (after === null) continue;
        const kind = detectFileKind(path);
        if (kind === 'task') {
            const was = data(before);
            const now = data(after);
            const id = str(now.id) ?? path;
            const title = str(now.title) ?? '';
            const name = `${id} «${title}»`;
            const assignee = str(now.assignee);
            if (assignee && assignee !== str(was.assignee))
                lines.push(`${name}: исполнитель — @${assignee}${by}`);
            const from = str(was.status);
            const to = str(now.status);
            const sprint = str(now.sprint);
            if (
                before !== null &&
                to &&
                from &&
                to !== from &&
                sprint &&
                input.activeSprints.has(sprint)
            )
                lines.push(`${name}: ${label(from)} → ${label(to)}${by}`);
        } else if (kind === 'comment' && before === null) {
            const comment = parseComment(path, after);
            const mentions = extractMentions(comment.body).filter((m) => m !== comment.author);
            if (mentions.length === 0) continue;
            const target = commentTarget(path) ?? '';
            const quote = comment.body.replace(/\s+/g, ' ').slice(0, 120);
            lines.push(
                `${comment.author} упомянул ${mentions.map((m) => `@${m}`).join(', ')} в ${target}: «${quote}${comment.body.length > 120 ? '…' : ''}»`,
            );
        }
    }
    return lines;
}

/** Текст сообщения: заголовок и события, ссылка на коммит — если есть. */
export function messengerText(name: string, lines: readonly string[], url: string | null): string {
    return [`${name}: изменения в main`, ...lines.map((l) => `• ${l}`), ...(url ? [url] : [])].join(
        '\n',
    );
}

/** Активные спринты из файлов `sprints/*.md`. */
export function activeSprints(files: ReadonlyMap<string, string>): Set<string> {
    const active = new Set<string>();
    for (const [path, text] of files) {
        const match = /^sprints\/([^/]+)\.md$/.exec(path);
        if (match?.[1] && data(text).status === 'active') active.add(match[1]);
    }
    return active;
}
