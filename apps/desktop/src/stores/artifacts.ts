import { aiIgnoreDeny, artifactData, setArtifactState } from '@pixo/core';
import { matchesAny } from '@pixo/policy';
import { defineStore } from 'pinia';
import { computed } from 'vue';

import { useWorkspaceStore } from './workspace';

/**
 * Артефакты в документах (M7, P-38): путь по ссылке `![[x.artifact]]`, данные моста (задачи и
 * спринты без `.aiignore`, только чтение), версия по истории файла и запись состояния (AR-10).
 */
export const useArtifactStore = defineStore('artifacts', () => {
    const workspace = useWorkspaceStore();

    const data = computed(() => {
        const deny = aiIgnoreDeny(workspace.aiIgnore);
        return artifactData(workspace.texts, (path) => matchesAny(path, deny));
    });

    /** Файл артефакта по цели встраивания; не артефакт или нет файла — `null`. */
    function pathOf(target: string): string | null {
        const path = workspace.graph.resolver.resolve(target.trim());
        return path?.endsWith('.artifact.html') ? path : null;
    }

    async function read(path: string): Promise<string | null> {
        return workspace.port ? workspace.port.read(path) : null;
    }

    /** Номер версии — сколько раз файл менялся в истории (v1 — как создан). */
    async function version(path: string): Promise<number> {
        const port = workspace.port;
        if (!port) return 1;
        return Math.max((await port.history(path, 200)).length, 1);
    }

    /** Записать состояние в файл; вернёт новый текст или текст ошибки. */
    async function saveState(
        path: string,
        state: unknown,
    ): Promise<{ html: string } | { error: string }> {
        const html = await read(path);
        if (html === null) return { error: `Нет файла ${path}` };
        const next = setArtifactState(html, state);
        if (next === null)
            return { error: 'Состояние не сохранено: это не JSON или файл больше 512 КБ' };
        await workspace.save(path, next);
        return { html: next };
    }

    return { data, pathOf, read, version, saveState };
});
