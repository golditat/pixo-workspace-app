import {
    type AgentForm,
    agentForm,
    agentProblems,
    agentSchema,
    agentYaml,
    latestTasks,
    moscowDate,
    newAgentForm,
    parseYaml,
    type ProposalRecord,
    type WorkspaceAgent,
} from '@pixo/core';
import { defineStore } from 'pinia';
import { computed, ref, shallowRef } from 'vue';

import { currentIdentity } from '../identity';
import { type MergeRequest, proposalBranch, propose } from '../import/propose';
import { useLaunchStore } from './launch';
import { usePersonalAgentsStore } from './personal-agents';
import { useWorkspaceStore } from './workspace';

/** Агент в списке экрана: имя файла, название, включён ли, читается ли конфиг. */
export interface AgentListItem {
    name: string;
    label: string;
    enabled: boolean;
    broken: boolean;
}

/**
 * Экран 8 «Настройка агента» (P-36, M10): форма поверх `agents/<имя>.yml` и `agents/<имя>.md`.
 * Сохранение — всегда MR (файлы агентов защищены CODEOWNERS); пробный запуск — на несохранённой
 * форме, без записи и без MR.
 */
export const useAgentConfigStore = defineStore('agent-config', () => {
    const workspace = useWorkspaceStore();
    const launch = useLaunchStore();
    const personal = usePersonalAgentsStore();

    const selected = ref<string | null>(null);
    const form = ref<AgentForm | null>(null);
    /** Тексты файлов на момент открытия; у нового агента — `null`. */
    const originalYaml = ref<string | null>(null);
    const originalMd = ref<string | null>(null);
    const loadError = ref<string | null>(null);
    const saving = ref(false);
    const saved = ref<MergeRequest | null>(null);
    const trialRunning = ref(false);
    const trialResult = shallowRef<ProposalRecord | null>(null);
    const trialError = ref<string | null>(null);
    /** Режим личного агента (E-02): сохранение пишет на этот компьютер, без MR. */
    const personalMode = ref(false);

    const list = computed<AgentListItem[]>(() =>
        [...workspace.agentFiles]
            .map(([path, text]) => {
                const name = path.slice('agents/'.length, -'.yml'.length);
                const parsed = parseYaml(text);
                const config = parsed.success ? agentSchema.safeParse(parsed.file.data) : null;
                return config?.success
                    ? {
                          name,
                          label: config.data.name,
                          enabled: config.data.enabled !== false,
                          broken: false,
                      }
                    : { name, label: name, enabled: false, broken: true };
            })
            .sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0)),
    );

    /** Личные агенты — второй список экрана, помечены «личный». */
    const personalList = computed<AgentListItem[]>(() =>
        personal.names
            .map((name) => {
                const file = personal.files[name]!;
                const parsed = parseYaml(file.yml);
                const config = parsed.success ? agentSchema.safeParse(parsed.file.data) : null;
                return config?.success
                    ? {
                          name,
                          label: config.data.name,
                          enabled: config.data.enabled !== false,
                          broken: false,
                      }
                    : { name, label: file.label, enabled: false, broken: true };
            })
            .sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0)),
    );

    const isNew = computed(() => form.value !== null && originalYaml.value === null);
    const yaml = computed(() => (form.value ? agentYaml(form.value, originalYaml.value) : ''));
    const problems = computed(() => (form.value ? agentProblems(form.value, yaml.value) : []));
    const dirty = computed(
        () =>
            form.value !== null &&
            (yaml.value !== originalYaml.value ||
                form.value.instructions !== (originalMd.value ?? '')),
    );
    const canPropose = computed(() => {
        const role = workspace.roleOf(currentIdentity().login);
        return role !== null && role !== 'observer';
    });

    function reset(): void {
        personalMode.value = false;
        saved.value = null;
        trialResult.value = null;
        trialError.value = null;
        loadError.value = null;
    }

    /** Открыть агента; без имени — первого в списке. */
    async function select(name: string | null = list.value[0]?.name ?? null): Promise<void> {
        reset();
        selected.value = name;
        form.value = null;
        if (!name || !workspace.port) return;
        const text = workspace.agentFiles.get(`agents/${name}.yml`) ?? null;
        const parsed = text ? parseYaml(text) : null;
        const config = parsed?.success ? agentSchema.safeParse(parsed.file.data) : null;
        if (!text || !config?.success) {
            originalYaml.value = text;
            loadError.value = `agents/${name}.yml не проходит схему — поправьте файл в редакторе`;
            return;
        }
        const md = await workspace.port.read(config.data.instructions);
        originalYaml.value = text;
        originalMd.value = md;
        form.value = agentForm(name, config.data, md ?? '');
    }

    /** Новый агент: только форма; файлы появятся с MR. */
    function create(label: string): void {
        reset();
        const taken = new Set(list.value.map((a) => a.name));
        const next = newAgentForm(label, taken);
        selected.value = next.name;
        originalYaml.value = null;
        originalMd.value = null;
        form.value = next;
    }

    /** Агент из мастера (рецепт или черновик «словами») — форма уже собрана. */
    function createFromForm(next: AgentForm): void {
        reset();
        selected.value = next.name;
        originalYaml.value = null;
        originalMd.value = null;
        form.value = next;
    }

    /** Открыть личного агента. */
    function selectPersonal(name: string): void {
        reset();
        personalMode.value = true;
        selected.value = name;
        const file = personal.files[name];
        if (!file) return;
        const parsed = parseYaml(file.yml);
        const config = parsed.success ? agentSchema.safeParse(parsed.file.data) : null;
        if (!config?.success) {
            loadError.value = `${name}.yml не проходит схему — пересоздайте агента`;
            return;
        }
        originalYaml.value = file.yml;
        originalMd.value = file.md;
        form.value = agentForm(name, config.data, file.md);
    }

    /** Новый личный агент: из формы мастера или «с нуля» по названию. */
    function createPersonal(next: AgentForm): void {
        createFromForm(next);
        personalMode.value = true;
    }

    function createPersonalLabel(label: string): void {
        const taken = new Set([...personal.names, ...list.value.map((a) => a.name)]);
        createPersonal(newAgentForm(label, taken));
    }

    /** Сохранить личного агента на этом компьютере: без MR и без утверждения. */
    function savePersonal(): void {
        const current = form.value;
        if (!current || !personalMode.value || problems.value.length > 0) return;
        personal.save(current.name, {
            label: current.label.trim(),
            yml: yaml.value,
            md: current.instructions,
        });
        originalYaml.value = yaml.value;
        originalMd.value = current.instructions;
    }

    /** Удалить личного агента с этого компьютера. */
    function removePersonal(): void {
        const name = selected.value;
        if (personalMode.value && name) {
            personal.remove(name);
            reset();
            form.value = null;
            selected.value = list.value[0]?.name ?? null;
        }
    }

    /** Агент из несохранённой формы — для пробного запуска (включён, даже если выключен в форме). */
    function draftAgent(): { agent: WorkspaceAgent; config: string } | null {
        if (!form.value || problems.value.length > 0) return null;
        const config = agentYaml({ ...form.value, enabled: true }, originalYaml.value);
        const parsed = parseYaml(config);
        const data = parsed.success ? agentSchema.safeParse(parsed.file.data) : null;
        if (!data?.success) return null;
        return {
            agent: { name: form.value.name, label: data.data.name, config: data.data },
            config,
        };
    }

    /** Пробный запуск на пяти последних задачах: что агент сделал бы — без записи и без MR. */
    async function trial(): Promise<void> {
        const draft = draftAgent();
        if (!draft || !form.value) {
            trialError.value = 'Сначала исправьте ошибки формы';
            return;
        }
        trialRunning.value = true;
        trialError.value = null;
        trialResult.value = null;
        try {
            const tasks = latestTasks(workspace.texts, 5).map(({ id, title }) => ({ id, title }));
            const outcome = await launch.trial(
                draft.agent,
                { kind: 'trial', tasks, date: moscowDate() },
                draft.config,
                form.value.instructions,
            );
            trialError.value = outcome.error;
            trialResult.value = outcome.record;
        } finally {
            trialRunning.value = false;
        }
    }

    /** «Сохранить» — MR в `agents/` на утверждение админа; рабочая копия не меняется. */
    async function save(): Promise<string | null> {
        const current = form.value;
        if (!current || !dirty.value) return null;
        if (problems.value.length > 0) return problems.value[0] ?? null;
        // Новый агент — сначала пробный запуск (E-01): видно, что он предложит, до MR.
        // Личному агенту (E-02) MR не нужен — пробный запуск по желанию.
        if (isNew.value && !personalMode.value && !trialResult.value && !trialError.value)
            return 'Сначала пробный запуск — посмотрите, что агент предложит на пяти последних задачах';
        saving.value = true;
        try {
            const me = currentIdentity().login;
            const files: [string, string | null][] = [];
            if (yaml.value !== originalYaml.value)
                files.push([`agents/${current.name}.yml`, yaml.value]);
            if (isNew.value || current.instructions !== (originalMd.value ?? ''))
                files.push([`agents/${current.name}.md`, current.instructions]);
            const verb = isNew.value ? 'новый агент' : 'настройка';
            const title = `agents: ${current.name} — ${verb}`;
            saved.value = await propose({
                branch: proposalBranch('agents', me),
                files,
                message: title,
                title,
                description: [
                    `${isNew.value ? 'Новый агент' : 'Изменение агента'} «${current.label.trim()}»: ${files
                        .map(([path]) => path)
                        .join(', ')}.`,
                    `Предложил ${me} с экрана «Настройка агента». Утверждает админ.`,
                ].join('\n\n'),
            });
            return null;
        } catch (error) {
            return error instanceof Error ? error.message : String(error);
        } finally {
            saving.value = false;
        }
    }

    return {
        list,
        selected,
        form,
        originalYaml,
        loadError,
        isNew,
        yaml,
        problems,
        dirty,
        canPropose,
        saving,
        saved,
        trialRunning,
        trialResult,
        trialError,
        personalMode,
        personalList,
        select,
        create,
        createFromForm,
        selectPersonal,
        createPersonal,
        createPersonalLabel,
        savePersonal,
        removePersonal,
        trial,
        save,
    };
});
