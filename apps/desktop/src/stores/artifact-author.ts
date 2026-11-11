import {
    aiIgnoreDeny,
    ARTIFACT_EDIT_PROMPT_PATH,
    ARTIFACT_PROMPT_PATH,
    ARTIFACT_SCHEMA,
    artifactCommitMessage,
    artifactEditPrompt,
    artifactEmbed,
    type ArtifactMeta,
    artifactPath,
    artifactPrompt,
    checkArtifactHtml,
    describeRevert,
    generateArtifact,
    withArtifactMeta,
} from '@pixo/core';
import { defineStore } from 'pinia';
import { ref } from 'vue';

import type { HistoryEntry } from '../files/types';
import { currentIdentity } from '../identity';
import tokensCss from '../styles/tokens/tokens.css?raw';
import { useAgentStore } from './agent';
import { useWorkspaceStore } from './workspace';

/** Токены дизайн-системы для промпта: объявления `--имя: значение;` светлой темы. */
const TOKENS = [...new Set(tokensCss.match(/--[a-z0-9-]+:\s*[^;]+;/gi) ?? [])].join('\n');

/** Черновик нового артефакта: ещё не записан. */
export interface CreateDraft {
    request: string;
    documentPath: string;
    path: string;
    html: string;
    summary: string;
    attempts: number;
}

/** Черновик правки: было / стало, ещё не записано. */
export interface EditDraft {
    path: string;
    instruction: string;
    before: string;
    html: string;
    summary: string;
    attempts: number;
}

/**
 * Создание и правка артефактов словами (M7, P-39) через локального агента человека. Ответ
 * проверяется схемой (повтор с ошибкой — до двух раз); запись — только после «Вставить» или
 * «Сохранить версию»: коммит `artifact(<имя>): <запрос>`. Версии — история файла в git.
 */
export const useArtifactAuthorStore = defineStore('artifact-author', () => {
    const workspace = useWorkspaceStore();
    const agents = useAgentStore();

    /** Артефакт, открытый в панели «Изменить артефакт» (из шапки рамки). */
    const editing = ref<string | null>(null);
    const running = ref(false);
    const error = ref<string | null>(null);
    /** Итог последней сохранённой правки — строкой в панели. */
    const lastSummary = ref<string | null>(null);
    const history = ref<HistoryEntry[]>([]);

    async function template(path: string): Promise<string | null> {
        return workspace.port ? workspace.port.read(path) : null;
    }

    /** Запустить агента: JSON-ответ по схеме артефакта. */
    async function run(purpose: string, sources: string[]) {
        if (!agents.detected) await agents.detect();
        const kind = agents.kind;
        if (!kind)
            throw new Error(
                'Не найден локальный агент: установите Claude Code или Codex CLI и перезапустите приложение',
            );
        return (prompt: string) =>
            agents.runner.run(kind, {
                purpose,
                prompt,
                schema: ARTIFACT_SCHEMA,
                deny: aiIgnoreDeny(workspace.aiIgnore),
                sources,
                // Ответ — по промпту: документ и файл уже в нём.
                tools: false,
                timeout: 300,
            });
    }

    async function guarded<T>(job: () => Promise<T>): Promise<T | null> {
        running.value = true;
        error.value = null;
        try {
            return await job();
        } catch (e) {
            error.value = e instanceof Error ? e.message : String(e);
            return null;
        } finally {
            running.value = false;
        }
    }

    /** Новый артефакт по запросу рядом с документом — черновик для превью. */
    function create(request: string, documentPath: string): Promise<CreateDraft | null> {
        return guarded(async () => {
            const document = workspace.texts.get(documentPath) ?? '';
            const prompt = artifactPrompt({
                request,
                path: documentPath,
                document,
                tokens: TOKENS,
                template: await template(ARTIFACT_PROMPT_PATH),
            });
            const result = await generateArtifact(
                await run('artifact', [documentPath]),
                prompt,
                (html) =>
                    withArtifactMeta(html, {
                        prompt: request,
                        author: currentIdentity().login,
                        previous: null,
                    }),
            );
            if (!result.ok)
                throw new Error(
                    `Агент трижды прислал артефакт не по схеме: ${result.error}. Попробуйте переформулировать запрос.`,
                );
            const existing = new Set(workspace.entries.map((e) => e.path));
            return {
                request: request.trim(),
                documentPath,
                path: artifactPath(documentPath, result.meta.title, existing),
                html: result.html,
                summary: result.summary,
                attempts: result.attempts,
            };
        });
    }

    /** «Вставить»: файл артефакта — коммитом; вернёт строку встраивания для редактора. */
    async function insert(draft: CreateDraft): Promise<string> {
        await workspace.saveGroup(
            new Map([[draft.path, draft.html]]),
            artifactCommitMessage(draft.path, draft.request),
        );
        return artifactEmbed(draft.path);
    }

    /** Правка словами: черновик новой версии. */
    function edit(path: string, instruction: string): Promise<EditDraft | null> {
        return guarded(async () => {
            const port = workspace.port;
            const before = port ? await port.read(path) : null;
            if (before === null) throw new Error(`Нет файла ${path}`);
            const check = checkArtifactHtml(before);
            const previous: ArtifactMeta | null = check.success ? check.meta : null;
            // Документ, где встроен артефакт: открытый или любой, что на него ссылается.
            const docPath =
                workspace.selected && workspace.selected.endsWith('.md')
                    ? workspace.selected
                    : (workspace.graph.backlinks(path)[0]?.source ?? null);
            const prompt = artifactEditPrompt({
                instruction,
                path,
                html: before,
                document: docPath ? (workspace.texts.get(docPath) ?? '') : '',
                tokens: TOKENS,
                template: await template(ARTIFACT_EDIT_PROMPT_PATH),
            });
            const result = await generateArtifact(
                await run('artifact-edit', [path]),
                prompt,
                (html) =>
                    withArtifactMeta(html, {
                        prompt: instruction,
                        author: currentIdentity().login,
                        previous,
                    }),
            );
            if (!result.ok)
                throw new Error(
                    `Агент трижды прислал версию не по схеме: ${result.error}. Файл не изменён.`,
                );
            return {
                path,
                instruction: instruction.trim(),
                before,
                html: result.html,
                summary: result.summary,
                attempts: result.attempts,
            };
        });
    }

    /** «Сохранить версию»: коммит `artifact(<имя>): <инструкция>`. */
    async function apply(draft: EditDraft): Promise<void> {
        await workspace.saveGroup(
            new Map([[draft.path, draft.html]]),
            artifactCommitMessage(draft.path, draft.instruction),
        );
        lastSummary.value = draft.summary || null;
        await loadHistory(draft.path);
    }

    /** Версии артефакта — история файла, новые сверху. */
    async function loadHistory(path: string): Promise<void> {
        history.value = workspace.port ? await workspace.port.history(path, 50) : [];
    }

    /** «Вернуть» версию: текст файла на том коммите — новым коммитом. */
    async function revert(path: string, entry: HistoryEntry): Promise<void> {
        const port = workspace.port;
        if (!port) return;
        const text = await port.readAtCommit(entry.commit, entry.path);
        if (text === null) return;
        await workspace.saveGroup(new Map([[path, text]]), describeRevert(path, entry.commit));
        await loadHistory(path);
    }

    async function open(path: string): Promise<void> {
        editing.value = path;
        lastSummary.value = null;
        error.value = null;
        await loadHistory(path);
    }

    function close(): void {
        editing.value = null;
    }

    return {
        editing,
        running,
        error,
        lastSummary,
        history,
        create,
        insert,
        edit,
        apply,
        loadHistory,
        revert,
        open,
        close,
    };
});
