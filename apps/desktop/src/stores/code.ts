import {
    type CodeEvent,
    codeForTask,
    gitStatusMove,
    parseYaml,
    readFrontmatter,
    setTaskFields,
    taskPrefixOf,
    workspaceTransitions,
} from '@pixo/core';
import { defineStore } from 'pinia';
import { computed, ref, shallowRef, watch } from 'vue';

import { createCodeHosting } from '../code/hosting';
import { currentIdentity } from '../identity';
import { useWorkspaceStore } from './workspace';

/** Кэш событий кода — 5 минут (ТЗ, M8): MR с номером задачи появляется в карточке не позже. */
export const CODE_TTL = 5 * 60_000;

/** Перевод статуса правилом: задача, откуда и куда, почему. */
export interface RuleMove {
    id: string;
    path: string;
    from: string;
    to: string;
    reason: string;
}

/**
 * Кодовые репозитории в карточке задачи (M8, P-37) и правило статусов без ИИ: ветка → «В работе»,
 * открыт MR → «На ревью», MR смёржен → закрыт. Правило применяет приложение исполнителя задачи —
 * коммит от его имени с трейлером `Rule: git-status`; один и тот же перевод — один раз.
 */
export const useCodeStore = defineStore('code', () => {
    const workspace = useWorkspaceStore();
    const hosting = shallowRef(createCodeHosting());
    const events = ref<CodeEvent[]>([]);
    const loadedAt = ref(0);
    const repos = ref<string[]>([]);
    const error = ref<string | null>(null);
    let timer: ReturnType<typeof setInterval> | null = null;
    let stopLoaded: (() => void) | null = null;

    const appliedKey = computed(() => `pixo.git-status:${workspace.name}`);

    function applied(): Set<string> {
        try {
            const raw = window.localStorage.getItem(appliedKey.value);
            return new Set(raw ? (JSON.parse(raw) as string[]) : []);
        } catch {
            return new Set();
        }
    }

    function remember(keys: Set<string>): void {
        try {
            window.localStorage.setItem(appliedKey.value, JSON.stringify([...keys].slice(-500)));
        } catch {
            // Хранилище недоступно — повтор правила безвреден: статус уже такой.
        }
    }

    /** Пространство прочитано: задачи и статусы из workspace.yml (статусы читаются после задач). */
    function ready(): boolean {
        return workspace.texts.size > 0 && workspace.statuses.length > 0;
    }

    /** События задачи, новые сверху. */
    function forTask(id: string | null): CodeEvent[] {
        return id ? codeForTask(events.value, id) : [];
    }

    /** Переводы по правилу для задач, где я исполнитель (ещё не применённые). */
    function pendingMoves(transitions: Record<string, string[]>): RuleMove[] {
        const me = currentIdentity().login;
        const tasks = [...workspace.texts]
            .filter(([path]) => /^tasks\/[^/]+\.md$/.test(path))
            .map(([path, text]) => ({ path, data: readFrontmatter(text)?.data ?? {} }));
        const finals = new Set(workspace.statuses.filter((s) => s.final).map((s) => s.id));
        const done = applied();
        const moves: RuleMove[] = [];
        for (const { path, data } of tasks) {
            const id = typeof data.id === 'string' ? data.id : null;
            const status = typeof data.status === 'string' ? data.status : null;
            if (!id || !status || data.assignee !== me) continue;
            const blocking = tasks.some(
                ({ data: other }) =>
                    Array.isArray(other.blocked_by) &&
                    other.blocked_by.includes(id) &&
                    !finals.has(String(other.status)) &&
                    !other.duplicate_of,
            );
            const move = gitStatusMove(
                { status, blocking },
                codeForTask(events.value, id),
                workspace.statuses,
                transitions,
            );
            if (move && !done.has(`${id}:${move.to}`))
                moves.push({ id, path, from: status, to: move.to, reason: move.reason });
        }
        return moves;
    }

    /** Применить правило одним коммитом. Вернёт применённые переводы. */
    async function applyRule(transitions: Record<string, string[]>): Promise<RuleMove[]> {
        const moves = pendingMoves(transitions);
        if (moves.length === 0) return [];
        const changes = new Map<string, string>();
        for (const move of moves) {
            const text = workspace.texts.get(move.path);
            if (text) changes.set(move.path, setTaskFields(text, { status: move.to }));
        }
        await workspace.saveGroup(changes, `tasks: status from git (${moves.length})`, {
            body: moves.map((m) => `- ${m.id}: ${m.from} → ${m.to} — ${m.reason}`).join('\n'),
            trailers: [['Rule', 'git-status']],
        });
        const done = applied();
        for (const move of moves) done.add(`${move.id}:${move.to}`);
        remember(done);
        return moves;
    }

    /**
     * Обновить события (не чаще раза в 5 минут, `force` — сразу) и применить правило.
     * Вернёт применённые переводы — для уведомления.
     */
    async function refresh(force = false, now = Date.now()): Promise<RuleMove[]> {
        const port = workspace.port;
        const host = hosting.value;
        // Задачи ещё не прочитаны — правилу не на чем работать, опрос подождёт загрузки.
        if (!port || !host || !ready()) return [];
        if (!force && now - loadedAt.value < CODE_TTL) return [];
        const yml = await port.read('workspace.yml');
        const parsed = yml ? parseYaml(yml) : null;
        const integrations = parsed?.success
            ? (parsed.file.data.integrations as { code_repos?: unknown } | undefined)
            : undefined;
        repos.value = Array.isArray(integrations?.code_repos)
            ? integrations.code_repos.filter((r): r is string => typeof r === 'string')
            : [];
        loadedAt.value = now;
        if (repos.value.length === 0) {
            events.value = [];
            return [];
        }
        try {
            events.value = await host.events(repos.value, taskPrefixOf(yml), now);
            error.value = null;
        } catch (e) {
            error.value = e instanceof Error ? e.message : String(e);
            return [];
        }
        return applyRule(workspaceTransitions(yml));
    }

    /** Опрос каждые 5 минут; `notify` — текст о переводах правилом. */
    function start(notify: (text: string) => void): void {
        if (timer) return;
        const tick = async () => {
            const moves = await refresh();
            for (const m of moves)
                notify(`${m.id}: статус «${label(m.to)}» — ${m.reason} (правило git)`);
        };
        void tick();
        timer = setInterval(() => void tick(), CODE_TTL);
        // Первый опрос — как только пространство прочитано.
        stopLoaded = watch(
            () => [workspace.texts, workspace.statuses] as const,
            () => {
                if (ready() && loadedAt.value === 0) void tick();
            },
        );
    }

    function stop(): void {
        if (timer) clearInterval(timer);
        timer = null;
        stopLoaded?.();
        stopLoaded = null;
    }

    function label(id: string): string {
        return workspace.statuses.find((s) => s.id === id)?.label ?? id;
    }

    return {
        hosting,
        events,
        repos,
        loadedAt,
        error,
        forTask,
        pendingMoves,
        refresh,
        start,
        stop,
    };
});
