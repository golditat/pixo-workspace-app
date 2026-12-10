import { type Agent, agentSchema, parseYaml } from '@pixo/core';
import { defineStore } from 'pinia';
import { computed, ref, watch } from 'vue';

import { useWorkspaceStore } from './workspace';

/** Файлы личного агента: конфиг и инструкция. Живут только на этом компьютере (E-02). */
export interface PersonalAgentFile {
    label: string;
    yml: string;
    md: string;
}

/**
 * Личные агенты (E-02): конфиги не попадают в репозиторий и не требуют MR — живут в
 * localStorage этого компьютера, запускаются локальным агентом человека от его имени,
 * предложения — в общей очереди «Ждут решения». Только ручной запуск с карточки задачи:
 * расписание и события пространства — у агентов репозитория.
 */
export const usePersonalAgentsStore = defineStore('personal-agents', () => {
    const workspace = useWorkspaceStore();

    const files = ref<Record<string, PersonalAgentFile>>({});

    const storageKey = computed(() => `pixo.personal-agents:${workspace.name}`);
    watch(
        storageKey,
        (key) => {
            try {
                files.value = JSON.parse(window.localStorage.getItem(key) ?? '{}') as Record<
                    string,
                    PersonalAgentFile
                >;
            } catch {
                files.value = {};
            }
        },
        { immediate: true },
    );
    function persist(): void {
        window.localStorage.setItem(storageKey.value, JSON.stringify(files.value));
    }

    /** Занятые имена: личные и агенты пространства — имя файла должно быть уникальным. */
    const taken = computed(
        () =>
            new Set([
                ...Object.keys(files.value),
                ...[...workspace.agentFiles.keys()].map((path) =>
                    path.slice('agents/'.length, -'.yml'.length),
                ),
            ]),
    );

    const names = computed(() => Object.keys(files.value).sort());

    /** Личный агент для запуска: `{ name, label, config }`, как у агентов пространства. */
    function agent(name: string): { name: string; label: string; config: Agent } | null {
        const file = files.value[name];
        if (!file) return null;
        const parsed = parseYaml(file.yml);
        const config = parsed.success ? agentSchema.safeParse(parsed.file.data) : null;
        return config?.success ? { name, label: config.data.name, config: config.data } : null;
    }

    function save(name: string, file: PersonalAgentFile): void {
        files.value = { ...files.value, [name]: file };
        persist();
    }

    function remove(name: string): void {
        const next = { ...files.value };
        delete next[name];
        files.value = next;
        persist();
    }

    return { files, names, taken, agent, save, remove };
});
