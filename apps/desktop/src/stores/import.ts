import {
    checkFileData,
    commitMessage,
    type CsvTable,
    describeImport,
    type ImportMapping,
    type ImportPlan,
    nextTaskNumber,
    parseCsv,
    parseYaml,
    planImport,
    readFrontmatter,
    suggestMapping,
    taskPrefixOf,
    type Workspace,
} from '@pixo/core';
import { defineStore } from 'pinia';
import { computed, ref, shallowRef } from 'vue';

import { currentIdentity } from '../identity';
import { type MergeRequest, proposalBranch, propose } from '../import/propose';
import { useWorkspaceStore } from './workspace';

/** Сколько задач показывает предпросмотр (M8). */
export const PREVIEW_SIZE = 20;

export type ImportStep = 'file' | 'mapping' | 'preview' | 'done';

/**
 * Мастер импорта из выгрузки Jira (M8): файл → сопоставление полей и значений → предпросмотр
 * 20 задач → одна ветка с файлами и MR. Ключ Jira сохраняется в `external_id`.
 */
export const useImportStore = defineStore('import', () => {
    const workspace = useWorkspaceStore();
    const step = ref<ImportStep>('file');
    const fileName = ref('');
    const table = shallowRef<CsvTable | null>(null);
    const mapping = ref<ImportMapping | null>(null);
    const workspaceYml = shallowRef<string | null>(null);
    const busy = ref(false);
    const error = ref<string | null>(null);
    const result = ref<MergeRequest | null>(null);

    const parsedWorkspace = computed<Workspace | null>(() => {
        const parsed = workspaceYml.value ? parseYaml(workspaceYml.value) : null;
        const check = parsed?.success ? checkFileData('workspace.yml', parsed.file.data) : null;
        return check?.success ? (check.data as Workspace) : null;
    });
    const sprints = computed(() =>
        [...workspace.texts.keys()]
            .filter((p) => /^sprints\/[^/]+\.md$/.test(p))
            .map((p) => p.slice('sprints/'.length, -3)),
    );
    /** Уже перенесённые задачи: `external_id` → путь. */
    const existing = computed(() => {
        const map = new Map<string, string>();
        for (const [path, text] of workspace.texts) {
            if (!path.startsWith('tasks/')) continue;
            const id = readFrontmatter(text)?.data.external_id;
            if (typeof id === 'string') map.set(id, path);
        }
        return map;
    });

    const plan = computed<ImportPlan | null>(() => {
        if (!table.value || !mapping.value) return null;
        const prefix = taskPrefixOf(workspaceYml.value);
        return planImport(table.value, mapping.value, {
            workspace: parsedWorkspace.value,
            prefix,
            // Черновики получат номера при синхронизации — импорт начинает после них.
            firstNumber:
                nextTaskNumber(
                    workspace.entries.map((e) => e.path),
                    prefix,
                ) + workspace.entries.filter((e) => e.path.startsWith('tasks/_drafts/')).length,
            importer: currentIdentity().login,
            existing: existing.value,
        });
    });

    async function open(): Promise<void> {
        step.value = 'file';
        fileName.value = '';
        table.value = null;
        mapping.value = null;
        result.value = null;
        error.value = null;
        workspaceYml.value = workspace.port ? await workspace.port.read('workspace.yml') : null;
    }

    function loadFile(name: string, text: string): void {
        error.value = null;
        const parsed = parseCsv(text);
        if (parsed.headers.length === 0 || parsed.rows.length === 0) {
            error.value = 'В файле нет строк с задачами';
            return;
        }
        fileName.value = name;
        table.value = parsed;
        mapping.value = suggestMapping(parsed, {
            statuses: workspace.statuses,
            types: parsedWorkspace.value?.types ?? ['feature', 'bug', 'chore'],
            members: workspace.members,
            sprints: sprints.value,
            // Jira пишет местное время выгрузившего — берём часовой пояс этого компьютера.
            offsetMinutes: -new Date().getTimezoneOffset(),
        });
        if (!mapping.value.columns.title || !mapping.value.columns.key) {
            error.value = 'Не нашлись колонки «Summary» и «Issue key» — сопоставьте их вручную';
        }
        step.value = 'mapping';
    }

    /** Одна ветка с задачами и комментариями и MR в `main`. */
    async function submit(): Promise<void> {
        const current = plan.value;
        if (!current || current.tasks.length === 0) return;
        busy.value = true;
        error.value = null;
        try {
            const me = currentIdentity();
            const summary = describeImport(current);
            const lines = [
                `Импорт из ${fileName.value || 'выгрузки Jira'}: ${current.tasks.length} задач, ${current.comments.length} комментариев.`,
                'Старый ключ каждой задачи — в `external_id`.',
                ...(current.warnings.length > 0
                    ? [
                          '',
                          'Предупреждения:',
                          ...current.warnings.map((w) => `- ${w.key}: ${w.message}`),
                      ]
                    : []),
            ];
            result.value = await propose({
                branch: proposalBranch('import', me.login),
                files: [...current.tasks, ...current.comments].map((f) => [f.path, f.text]),
                message: commitMessage(summary, __APP_VERSION__),
                title: `Импорт из Jira: ${current.tasks.length} задач`,
                description: lines.join('\n'),
            });
            step.value = 'done';
        } catch (e) {
            error.value = e instanceof Error ? e.message : String(e);
        } finally {
            busy.value = false;
        }
    }

    return {
        step,
        fileName,
        table,
        mapping,
        plan,
        busy,
        error,
        result,
        sprints,
        types: computed(() => parsedWorkspace.value?.types ?? ['feature', 'bug', 'chore']),
        open,
        loadFile,
        submit,
    };
});
