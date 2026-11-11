import {
    AGENT_LABELS,
    type AgentKind,
    agentsForTask,
    agentsForWorkspace,
    launchPrompt,
    type LaunchTarget,
    type WorkspaceAgent,
} from '@pixo/core';
import { defineStore } from 'pinia';
import { computed, ref, shallowRef } from 'vue';

import { createLauncher, type LaunchJournalEntry } from '../agent/launch';
import { currentIdentity } from '../identity';
import { useAgentStore } from './agent';
import { useWorkspaceStore } from './workspace';

/** Изменение файла в черновике агента и записи журнала по нему. */
export interface ProposedChange {
    path: string;
    before: string | null;
    after: string;
    entries: LaunchJournalEntry[];
}

export interface Proposal {
    agent: WorkspaceAgent;
    target: LaunchTarget;
    summary: string;
    changes: ProposedChange[];
    /** Отказы workspace-mcp: агент пытался, но правила не пустили. */
    denied: LaunchJournalEntry[];
}

/** Конфиги, которые workspace-mcp читает при старте, — для демо в памяти. */
const CONFIG_FILES = ['workspace.yml', 'access.yml', '.aiignore', 'CLAUDE.md'];

/**
 * Запуск агента пространства из приложения (P-33): локальный агент человека, изменения —
 * в черновик; «Применить» — один коммит с трейлером `Agent: <имя>`, «Отменить» — без следа.
 */
export const useLaunchStore = defineStore('launch', () => {
    const launcher = shallowRef(createLauncher());
    const running = ref<WorkspaceAgent | null>(null);
    const proposal = shallowRef<Proposal | null>(null);
    const applying = ref(false);

    const forTask = computed(() => agentsForTask(useWorkspaceStore().agents));
    const forWorkspace = computed(() => agentsForWorkspace(useWorkspaceStore().agents));

    /** Запустить; вернёт текст ошибки или `null`. */
    async function start(agent: WorkspaceAgent, target: LaunchTarget): Promise<string | null> {
        if (running.value) return 'Агент уже работает — дождитесь результата';
        running.value = agent;
        const workspace = useWorkspaceStore();
        const agents = useAgentStore();
        let kind: AgentKind | null = null;
        try {
            if (!agents.detected) await agents.detect();
            kind = agents.kind;
            if (!kind)
                return 'Не найден локальный агент: установите Claude Code или Codex CLI и перезапустите приложение';
            const port = workspace.port;
            if (!port) return 'Пространство не подключено';
            const read = async (path: string) => [path, await port.read(path)] as const;
            const configs = await Promise.all(
                [...CONFIG_FILES, `agents/${agent.name}.yml`].map(read),
            );
            const files = new Map(workspace.texts);
            for (const [path, text] of configs) if (text !== null) files.set(path, text);
            const prompt = launchPrompt({
                agent,
                claudeMd: files.get('CLAUDE.md') ?? null,
                instructions:
                    workspace.texts.get(agent.config.instructions) ??
                    (await port.read(agent.config.instructions)),
                target,
            });
            const result = await launcher.value.launch(kind, {
                agent,
                target,
                login: currentIdentity().login,
                prompt,
                files,
            });
            const changes: ProposedChange[] = [];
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
            proposal.value = {
                agent,
                target,
                summary: result.summary,
                changes,
                denied: result.journal.filter((e) => e.decision === 'deny'),
            };
            return null;
        } catch (error) {
            const message = error instanceof Error ? error.message : String(error);
            return kind ? `${agent.label} (${AGENT_LABELS[kind]}): ${message}` : message;
        } finally {
            running.value = null;
        }
    }

    /** «Применить»: все изменения черновика — одним коммитом; почему — в тексте коммита. */
    async function apply(): Promise<number> {
        const current = proposal.value;
        if (!current || current.changes.length === 0) {
            proposal.value = null;
            return 0;
        }
        applying.value = true;
        try {
            const why = [
                ...new Set(current.changes.flatMap((c) => c.entries.map((e) => `- ${e.why}`))),
            ];
            const where = current.target.kind === 'task' ? current.target.id : 'workspace';
            await useWorkspaceStore().saveGroup(
                new Map(current.changes.map((c) => [c.path, c.after])),
                `agent(${current.agent.name}): ${where}`,
                { body: why.join('\n'), trailers: [['Agent', current.agent.name]] },
            );
            proposal.value = null;
            return current.changes.length;
        } finally {
            applying.value = false;
        }
    }

    /** «Отменить»: черновик забывается, в рабочей копии и git ничего не меняется. */
    function discard(): void {
        proposal.value = null;
    }

    return {
        launcher,
        running,
        proposal,
        applying,
        forTask,
        forWorkspace,
        start,
        apply,
        discard,
    };
});
