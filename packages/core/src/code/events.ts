import { DEFAULT_TASK_PREFIX } from '../schema/primitives';
import { allowedStatuses } from '../tasks/card';
import type { StatusInfo } from '../tasks/status';
import { slugify } from '../tree/ops';

/**
 * Кодовые репозитории (M8, P-37): ветки, коммиты и MR из `integrations.code_repos`, в имени или
 * заголовке которых есть номер задачи, привязываются к ней. Чтение — через API хостинга (GitLab).
 */

export type CodeEventKind = 'branch' | 'commit' | 'mr';

export interface CodeEvent {
    kind: CodeEventKind;
    /** Проект на хостинге: `pixo/pixo-backend`. */
    repo: string;
    /** Имя ветки, короткий хэш коммита или `!12`. */
    ref: string;
    /** Заголовок MR или первая строка коммита; у ветки — имя ветки. */
    title: string;
    url: string | null;
    /** У MR: открыт, смёржен или закрыт; у ветки и коммита — `null`. */
    state: 'open' | 'merged' | 'closed' | null;
    /** Логин или имя автора. */
    author: string;
    /** Время события, мс: создание ветки (последний коммит), коммита, обновления MR. */
    time: number;
    /** Номера задач из имени, заголовка или описания — `TASK-0142`. */
    tasks: string[];
}

/**
 * Номера задач в тексте: `TASK-142`, `task-0142`, `feature/TASK-0142-sbp` → `TASK-0142`.
 * Регистр префикса не важен, номер дополняется нулями до четырёх цифр.
 */
export function taskIdsIn(text: string, prefix: string = DEFAULT_TASK_PREFIX): string[] {
    const pattern = new RegExp(`(?<![A-Za-z0-9])${prefix}-(\\d+)(?![A-Za-z0-9])`, 'gi');
    const ids = new Set<string>();
    for (const match of text.matchAll(pattern))
        ids.add(`${prefix}-${(match[1] ?? '').padStart(4, '0')}`);
    return [...ids];
}

/** События задачи, новые сверху. */
export function codeForTask(events: readonly CodeEvent[], id: string): CodeEvent[] {
    return events.filter((e) => e.tasks.includes(id)).sort((a, b) => b.time - a.time);
}

/** Команда «Создать ветку» из карточки: `git checkout -b feature/TASK-0142-<slug>`. */
export function branchCommand(id: string, title: string): string {
    const slug = slugify(title).slice(0, 40).replace(/-+$/, '');
    return `git checkout -b feature/${id}${slug && slug !== 'document' ? `-${slug}` : ''}`;
}

const MR_STATE: Record<string, string> = {
    open: 'открыт',
    merged: 'смёржен',
    closed: 'закрыт',
};

/** Плашка MR в карточке: последний MR задачи — `MR !12 · открыт`. */
export function codeChip(
    events: readonly CodeEvent[],
): { text: string; url: string | null } | null {
    const mr = events.filter((e) => e.kind === 'mr').sort((a, b) => b.time - a.time)[0];
    if (!mr) return null;
    return { text: `MR ${mr.ref} · ${MR_STATE[mr.state ?? 'open'] ?? ''}`, url: mr.url };
}

/** Фраза для ленты задачи. */
export function codePhrase(event: CodeEvent): string {
    const repo = event.repo.split('/').pop() ?? event.repo;
    if (event.kind === 'branch') return `создал ветку ${event.ref} в ${repo}`;
    if (event.kind === 'commit') return `коммит ${event.ref} в ${repo}: «${event.title}»`;
    const verb =
        event.state === 'merged' ? 'смёржил' : event.state === 'closed' ? 'закрыл' : 'открыл';
    return `${verb} MR ${event.ref} в ${repo}: «${event.title}»`;
}

/** Перевод статуса по событиям кода: куда и почему. */
export interface StatusMove {
    to: string;
    reason: string;
}

/**
 * Правило без ИИ (ТЗ, «Запуск агента», п. 5): ветка или коммит → `in-progress`, открыт MR →
 * `in-review`, MR смёржен → закрытый статус. Статус двигается только вперёд по порядку
 * `workspace.yml`; статусов `in-progress`/`in-review` нет — этот шаг пропускается. Закрыть задачу,
 * которую ждут другие (`blocked`), правило не может — это решает человек.
 */
export function gitStatusMove(
    task: { status: string; blocking: boolean },
    events: readonly CodeEvent[],
    statuses: readonly StatusInfo[],
    transitions: Record<string, string[]> = {},
): StatusMove | null {
    const index = (id: string) => statuses.findIndex((s) => s.id === id);
    const current = index(task.status);
    if (current === -1 || statuses[current]?.final) return null;
    const merged = events.find((e) => e.kind === 'mr' && e.state === 'merged');
    const open = events.find((e) => e.kind === 'mr' && e.state === 'open');
    const work = events.find((e) => e.kind !== 'mr') ?? open ?? merged;
    const final = statuses.find((s) => s.final)?.id;
    const repo = (e: CodeEvent) => e.repo.split('/').pop() ?? e.repo;
    const candidates: (StatusMove | null)[] = [
        merged && final && !task.blocking
            ? { to: final, reason: `MR ${merged.ref} в ${repo(merged)} смёржен` }
            : null,
        open && index('in-review') !== -1
            ? { to: 'in-review', reason: `открыт MR ${open.ref} в ${repo(open)}` }
            : null,
        work && index('in-progress') !== -1
            ? {
                  to: 'in-progress',
                  reason:
                      work.kind === 'branch'
                          ? `создана ветка ${work.ref} в ${repo(work)}`
                          : work.kind === 'commit'
                            ? `коммит ${work.ref} в ${repo(work)}`
                            : `MR ${work.ref} в ${repo(work)}`,
              }
            : null,
    ];
    const allowed = allowedStatuses(task.status, statuses, transitions);
    for (const move of candidates)
        if (move && index(move.to) > current && allowed.has(move.to)) return move;
    return null;
}
