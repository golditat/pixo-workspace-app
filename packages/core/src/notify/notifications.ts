import { commentTarget, parseComment } from '../comments/comments';
import { extractMentions } from '../comments/mentions';
import { parseMarkdown } from '../format/markdown';
import { taskChangePhrases } from '../tasks/card';
import type { StatusInfo } from '../tasks/status';

/** Коммит из истории со списком изменённых файлов — как `CommitEntry` из Rust. */
export interface CommitInfo {
    commit: string;
    parent: string | null;
    author: string;
    email: string;
    /** Время коммита, секунды Unix. */
    time: number;
    summary: string;
    agent: string | null;
    paths: string[];
}

/** Кто я: логин на хостинге и подпись своих коммитов (свои действия не уведомляют). */
export interface Me {
    login: string;
    name?: string;
    email?: string;
}

/** Что случилось — по M9; «ждёт решения предложение агента» добавят задачи агентов. */
export type NotificationKind = 'assigned' | 'mentioned' | 'task-changed';

export interface AppNotification {
    /** `<коммит>:<путь>` — одно уведомление на файл в коммите. */
    id: string;
    kind: NotificationKind;
    /** Кто: логин автора комментария, имя автора коммита или `agent:<имя>`. */
    actor: string;
    /** Что сделал: «назначил вас исполнителем», «упомянул вас в комментарии». */
    action: string;
    /** К чему: «TASK-0144 · Шаблон ADR» или название документа. */
    target: string;
    /** Какой файл открыть по клику. */
    open: string;
    /** Время, мс. */
    time: number;
    read: boolean;
}

/** Чтение файла на коммите; `null` — файла там нет. */
export type ReadAt = (commit: string, path: string) => Promise<string | null>;

function data(text: string | null): Record<string, unknown> {
    if (text === null) return {};
    const parsed = parseMarkdown(text);
    return parsed.success ? parsed.file.data : {};
}

function body(text: string | null): string {
    if (text === null) return '';
    const parsed = parseMarkdown(text);
    return parsed.success ? parsed.file.body : text;
}

function titled(id: string, text: string | null): string {
    const title = data(text).title;
    return typeof title === 'string' && title !== '' ? `${id} · ${title}` : id;
}

function docTitle(path: string, text: string | null): string {
    const title = data(text).title;
    return typeof title === 'string' && title !== '' ? title : path;
}

function isMine(commit: CommitInfo, me: Me): boolean {
    if (commit.agent) return false;
    if (me.email && commit.email === me.email) return true;
    return Boolean(me.name) && commit.author === me.name;
}

function taskId(text: string, fallback: string): string {
    const id = data(text).id;
    return typeof id === 'string' && id !== '' ? id : fallback;
}

const has = (list: string[], login: string) => list.includes(login);

/**
 * Уведомления по новым коммитам (M9): меня назначили, меня упомянули, изменилась моя задача.
 * Свои коммиты пропускаются. Новые сверху.
 */
export async function collectNotifications(
    commits: readonly CommitInfo[],
    readAt: ReadAt,
    me: Me,
    statuses: readonly StatusInfo[],
): Promise<AppNotification[]> {
    const result: AppNotification[] = [];
    for (const commit of commits) {
        if (isMine(commit, me)) continue;
        const actor = commit.agent ? `agent:${commit.agent}` : commit.author;
        const base = { time: commit.time * 1000, read: false };
        for (const path of commit.paths) {
            const id = `${commit.commit}:${path}`;
            const task = /^tasks\/([^/]+)\.md$/.exec(path);
            const isComment = path.startsWith('comments/') && path.endsWith('.md');
            const isDoc = path.startsWith('docs/') && path.endsWith('.md');
            if (!task && !isComment && !isDoc) continue;
            const before = commit.parent ? await readAt(commit.parent, path) : null;
            const after = await readAt(commit.commit, path);

            if (isComment) {
                if (after === null || before !== null) continue;
                const comment = parseComment(path, after);
                if (comment.author === me.login || !has(extractMentions(comment.body), me.login))
                    continue;
                const target = commentTarget(path) ?? '';
                const open = target.startsWith('docs/') ? target : `tasks/${target}.md`;
                const openText = await readAt(commit.commit, open);
                result.push({
                    ...base,
                    id,
                    kind: 'mentioned',
                    actor: comment.author || actor,
                    action: 'упомянул вас в комментарии',
                    target: target.startsWith('docs/')
                        ? docTitle(target, openText)
                        : titled(target, openText),
                    open,
                });
                continue;
            }

            if (after === null) continue;
            const label = task
                ? titled(taskId(after, task[1] ?? ''), after)
                : docTitle(path, after);
            const newMention =
                has(extractMentions(body(after)), me.login) &&
                !has(extractMentions(body(before)), me.login);
            if (task) {
                const was = data(before).assignee;
                const now = data(after).assignee;
                if (now === me.login && was !== me.login) {
                    result.push({
                        ...base,
                        id,
                        kind: 'assigned',
                        actor,
                        action: 'назначил вас исполнителем',
                        target: label,
                        open: path,
                    });
                    continue;
                }
                if (newMention) {
                    result.push({
                        ...base,
                        id,
                        kind: 'mentioned',
                        actor,
                        action: 'упомянул вас в задаче',
                        target: label,
                        open: path,
                    });
                    continue;
                }
                if (before !== null && (now === me.login || was === me.login)) {
                    const phrases = taskChangePhrases(before, after, statuses);
                    result.push({
                        ...base,
                        id,
                        kind: 'task-changed',
                        actor,
                        action: phrases.join('; '),
                        target: label,
                        open: path,
                    });
                }
                continue;
            }
            if (newMention) {
                result.push({
                    ...base,
                    id,
                    kind: 'mentioned',
                    actor,
                    action: 'упомянул вас в документе',
                    target: label,
                    open: path,
                });
            }
        }
    }
    return result.sort((a, b) => b.time - a.time);
}

/** Сколько уведомлений храним локально. */
export const MAX_NOTIFICATIONS = 100;

/** Новые — к старым без повторов (прочитанность старых сохраняется), новые сверху, не больше лимита. */
export function mergeNotifications(
    existing: readonly AppNotification[],
    incoming: readonly AppNotification[],
    max = MAX_NOTIFICATIONS,
): AppNotification[] {
    const known = new Set(existing.map((n) => n.id));
    return [...incoming.filter((n) => !known.has(n.id)), ...existing]
        .sort((a, b) => b.time - a.time)
        .slice(0, max);
}
