import {
    AGENT_LABELS,
    type AgentKind,
    agentsForTask,
    agentsForWorkspace,
    type CommitInfo,
    launchPrompt,
    type LaunchTarget,
    type ProposalChange,
    type ProposalEntry,
    type ProposalRecord,
    pruneProposals,
    staleFiles,
    ulid,
    type WorkspaceAgent,
} from '@pixo/core';
import { defineStore } from 'pinia';
import { computed, ref, shallowRef, watch } from 'vue';

import { createLauncher } from '../agent/launch';
import { currentIdentity } from '../identity';
import { useAgentStore } from './agent';
import { useCodeStore } from './code';
import { usePersonalAgentsStore } from './personal-agents';
import { useWorkspaceStore } from './workspace';

/** Конфиги, которые workspace-mcp читает при старте, — для демо в памяти. */
const CONFIG_FILES = ['workspace.yml', 'access.yml', '.aiignore', 'CLAUDE.md'];

/** Итог запуска: ошибка или запись в очереди (`null` — менять нечего). */
export interface LaunchOutcome {
    error: string | null;
    record: ProposalRecord | null;
}

/** Итог решения по предложению: сколько файлов записано, ошибка, что открыть для правки. */
export interface DecisionOutcome {
    count: number;
    error: string | null;
    open: string | null;
}

function iso(now: number): string {
    return new Date(now).toISOString().replace(/\.\d{3}Z$/, 'Z');
}

/**
 * Запуск агента и очередь его предложений (P-33, P-35). Локальный агент человека пишет в
 * черновик; результат ложится в очередь «Ждут решения» и хранится локально, пока человек не
 * примет («Принять» — один коммит с трейлером `Agent: <имя>`) или не отклонит его.
 */
export const useLaunchStore = defineStore('launch', () => {
    const launcher = shallowRef(createLauncher());
    const running = ref<WorkspaceAgent | null>(null);
    const deciding = ref<string | null>(null);
    const proposals = ref<ProposalRecord[]>([]);
    /** Коммиты агентов в пространстве (трейлер `Agent:`) — у всей команды. */
    const team = ref<CommitInfo[]>([]);

    const workspace = useWorkspaceStore();
    const personal = usePersonalAgentsStore();
    // Личные агенты (E-02) — ручной запуск с карточки задачи, от имени владельца.
    const allAgents = computed(() => [
        ...workspace.agents,
        ...personal.names
            .map((name) => personal.agent(name))
            .filter((a): a is NonNullable<typeof a> => a !== null),
    ]);
    const forTask = computed(() => agentsForTask(allAgents.value));
    const forWorkspace = computed(() => agentsForWorkspace(allAgents.value));
    const pending = computed(() => proposals.value.filter((p) => p.status === 'pending'));

    const storageKey = computed(() => `pixo.proposals:${workspace.name}`);
    let loading = false;
    watch(
        storageKey,
        (key) => {
            loading = true;
            try {
                const raw = window.localStorage.getItem(key);
                proposals.value = raw ? (JSON.parse(raw) as ProposalRecord[]) : [];
            } catch {
                proposals.value = [];
            }
            loading = false;
        },
        { immediate: true },
    );
    watch(
        proposals,
        (list) => {
            if (loading) return;
            try {
                window.localStorage.setItem(storageKey.value, JSON.stringify(list));
            } catch {
                // Хранилище недоступно (приватный режим) — очередь живёт до перезапуска.
            }
        },
        { deep: true },
    );

    function update(id: string, patch: Partial<ProposalRecord>): void {
        proposals.value = pruneProposals(
            proposals.value.map((p) => (p.id === id ? { ...p, ...patch } : p)),
            Date.now(),
        );
    }

    /**
     * Запуск без очереди: черновик агента и журнал. `trial` — пробный запуск с экрана настройки
     * (P-36): конфиг и инструкция — из несохранённой формы.
     */
    async function execute(
        agent: WorkspaceAgent,
        target: LaunchTarget,
        trial: { config: string; instructions: string } | null,
    ): Promise<LaunchOutcome & { empty: boolean }> {
        if (running.value)
            return {
                error: 'Агент уже работает — дождитесь результата',
                record: null,
                empty: false,
            };
        running.value = agent;
        const agents = useAgentStore();
        let kind: AgentKind | null = null;
        const fail = (error: string) => ({ error, record: null, empty: false });
        try {
            if (!agents.detected) await agents.detect();
            kind = agents.kind;
            if (!kind)
                return fail(
                    'Не найден локальный агент: установите Claude Code или Codex CLI и перезапустите приложение',
                );
            const port = workspace.port;
            if (!port) return fail('Пространство не подключено');
            const read = async (path: string) => [path, await port.read(path)] as const;
            const configs = await Promise.all(
                [...CONFIG_FILES, `agents/${agent.name}.yml`].map(read),
            );
            const files = new Map(workspace.texts);
            for (const [path, text] of configs) if (text !== null) files.set(path, text);
            // Личный агент (E-02): конфиг и инструкция — с этого компьютера.
            const own = personal.files[agent.name];
            if (own) {
                files.set(`agents/${agent.name}.yml`, own.yml);
                files.set(`agents/${agent.name}.md`, own.md);
            }
            if (trial) files.set(`agents/${agent.name}.yml`, trial.config);
            const prompt = launchPrompt({
                agent,
                claudeMd: files.get('CLAUDE.md') ?? null,
                instructions: trial
                    ? trial.instructions
                    : (own?.md ??
                      workspace.texts.get(agent.config.instructions) ??
                      (await port.read(agent.config.instructions))),
                target,
            });
            const result = await launcher.value.launch(kind, {
                agent,
                target,
                login: currentIdentity().login,
                prompt,
                files,
                events: useCodeStore().events,
                ...(trial ? { config: trial.config } : {}),
            });
            const changes: ProposalChange[] = [];
            for (const [path, after] of [...result.files].sort(([a], [b]) => (a < b ? -1 : 1))) {
                const before = files.get(path) ?? (await port.read(path));
                if (before === after) continue;
                changes.push({
                    path,
                    before,
                    after,
                    entries: result.journal.filter((e) => e.path === path && e.decision !== 'deny'),
                });
            }
            const denied: ProposalEntry[] = result.journal.filter((e) => e.decision === 'deny');
            const now = Date.now();
            const empty = changes.length === 0 && denied.length === 0;
            const record: ProposalRecord = {
                id: ulid(now),
                agent: agent.name,
                agentLabel: agent.label,
                target,
                created: iso(now),
                summary: result.summary,
                changes,
                denied,
                // Только отказы и ничего к записи — сразу в отклонённые: решать нечего.
                status: changes.length === 0 ? 'rejected' : 'pending',
                ...(changes.length === 0 ? { decided: iso(now) } : {}),
            };
            return { error: null, record, empty };
        } catch (error) {
            const message = error instanceof Error ? error.message : String(error);
            return fail(kind ? `${agent.label} (${AGENT_LABELS[kind]}): ${message}` : message);
        } finally {
            running.value = null;
        }
    }

    /** Запустить агента; результат — в очередь. */
    async function start(agent: WorkspaceAgent, target: LaunchTarget): Promise<LaunchOutcome> {
        const outcome = await execute(agent, target, null);
        if (outcome.error || !outcome.record || outcome.empty)
            return { error: outcome.error, record: null };
        proposals.value = pruneProposals([outcome.record, ...proposals.value], Date.now());
        return { error: null, record: outcome.record };
    }

    /** Пробный запуск (P-36): результат только показывается — ни очереди, ни записи. */
    async function trial(
        agent: WorkspaceAgent,
        target: LaunchTarget,
        config: string,
        instructions: string,
    ): Promise<LaunchOutcome> {
        const outcome = await execute(agent, target, { config, instructions });
        return { error: outcome.error, record: outcome.record };
    }

    /**
     * «Принять» — все изменения одним коммитом; почему — в тексте коммита. `edit` — «Поправить»:
     * то же, но человек сразу правит первый файл (в метрике — «принято с правками»).
     */
    async function accept(id: string, edit = false): Promise<DecisionOutcome> {
        const record = proposals.value.find((p) => p.id === id);
        if (!record || record.status !== 'pending') return { count: 0, error: null, open: null };
        const port = workspace.port;
        if (!port) return { count: 0, error: 'Пространство не подключено', open: null };
        const current = new Map<string, string | null>();
        for (const change of record.changes) current.set(change.path, await port.read(change.path));
        const stale = staleFiles(record, (path) => current.get(path) ?? null);
        if (stale.length > 0)
            return {
                count: 0,
                error: `После запуска агента изменились ${stale.join(', ')} — запустите агента заново или отклоните предложение`,
                open: null,
            };
        deciding.value = id;
        try {
            const why = [
                ...new Set(record.changes.flatMap((c) => c.entries.map((e) => `- ${e.why}`))),
            ];
            const where = record.target.kind === 'task' ? record.target.id : 'workspace';
            await workspace.saveGroup(
                new Map(record.changes.map((c) => [c.path, c.after])),
                `agent(${record.agent}): ${where}`,
                { body: why.join('\n'), trailers: [['Agent', record.agent]] },
            );
            update(id, { status: edit ? 'edited' : 'accepted', decided: iso(Date.now()) });
            return {
                count: record.changes.length,
                error: null,
                // Править — задачу или документ, а не комментарий агента.
                open: edit
                    ? ((
                          record.changes.find((c) => !c.path.startsWith('comments/')) ??
                          record.changes[0]
                      )?.path ?? null)
                    : null,
            };
        } finally {
            deciding.value = null;
        }
    }

    /** «Отклонить»: черновик остаётся только в очереди отклонённых, в git ничего не меняется. */
    function reject(id: string): void {
        update(id, { status: 'rejected', decided: iso(Date.now()) });
    }

    /** «Вернуть» отклонённое в очередь. */
    function restore(id: string): void {
        const record = proposals.value.find((p) => p.id === id);
        if (record?.status !== 'rejected' || record.changes.length === 0) return;
        const { decided: _decided, ...rest } = record;
        proposals.value = pruneProposals(
            proposals.value.map((p) => (p.id === id ? { ...rest, status: 'pending' } : p)),
            Date.now(),
        );
    }

    /** Коммиты агентов из истории пространства — последние 200 коммитов. */
    async function loadTeam(): Promise<void> {
        const port = workspace.port;
        if (!port) return;
        team.value = (await port.commitsSince(null, 200)).filter((c) => c.agent);
    }

    return {
        launcher,
        running,
        deciding,
        proposals,
        pending,
        team,
        forTask,
        forWorkspace,
        start,
        trial,
        accept,
        reject,
        restore,
        loadTeam,
    };
});
