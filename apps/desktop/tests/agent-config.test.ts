/* eslint-disable @typescript-eslint/require-await -- выдуманные асинхронные реализации интерфейсов */
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import { flushPromises } from '@vue/test-utils';
import { createPinia, setActivePinia } from 'pinia';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const tauri = vi.hoisted(() => ({ isTauri: vi.fn(() => false), invoke: vi.fn() }));
vi.mock('@tauri-apps/api/core', () => tauri);

import { AGENT_RECIPES, applyRecipe, draftAgentForm } from '@pixo/core';

import type { DemoLauncher } from '../src/agent/launch';
import { MemoryWorkspace } from '../src/files/workspace-port';
import { useAgentStore } from '../src/stores/agent';
import { useAgentConfigStore } from '../src/stores/agent-config';
import { useLaunchStore } from '../src/stores/launch';
import { usePersonalAgentsStore } from '../src/stores/personal-agents';
import { useWorkspaceStore } from '../src/stores/workspace';

const DEMO = join(__dirname, '../../../fixtures/workspace-demo');

function demoFiles(): Record<string, string> {
    const files: Record<string, string> = {};
    for (const entry of readdirSync(DEMO, { recursive: true, withFileTypes: true })) {
        if (!entry.isFile()) continue;
        const full = join(entry.parentPath, entry.name);
        files[full.slice(DEMO.length + 1).replaceAll('\\', '/')] = readFileSync(full, 'utf8');
    }
    return files;
}

beforeEach(() => {
    window.localStorage.clear();
    window.__pixoProposals = [];
    setActivePinia(createPinia());
});

async function setup() {
    const memory = new MemoryWorkspace(demoFiles());
    await useWorkspaceStore().load(memory);
    useAgentStore().runner = { detect: async () => ['claude'], run: async () => ({}) };
    await flushPromises();
    return { memory, store: useAgentConfigStore(), launch: useLaunchStore() };
}

describe('настройка агента (экран 8)', () => {
    it('список со всеми агентами; форма из конфига и инструкции; без правок — сохранять нечего', async () => {
        const { store } = await setup();
        expect(store.list.map((a) => [a.name, a.enabled])).toEqual([
            ['decomposition', true],
            ['digest', true],
            ['statuses', true],
            ['triage', true],
        ]);
        await store.select('triage');
        expect(store.form?.label).toBe('Агент триажа');
        expect(store.form?.instructions).toContain('# Агент триажа');
        expect(store.dirty).toBe(false);
        expect(store.problems).toEqual([]);
        expect(store.canPropose).toBe(true);
        expect(await store.save()).toBeNull();
        expect(window.__pixoProposals).toEqual([]);
    });

    it('правка — YAML на лету; «Сохранить» — MR в agents/, рабочая копия не меняется', async () => {
        const { store, memory } = await setup();
        await store.select('triage');
        store.form = {
            ...store.form!,
            enabled: false,
            policy: { ...store.form!.policy, 'task.update.status': 'review' },
            instructions: 'Новая инструкция.',
        };
        expect(store.dirty).toBe(true);
        expect(store.yaml).toContain('enabled: false');
        expect(store.yaml).toContain('task.update.status: review');
        expect(await store.save()).toBeNull();
        expect(store.saved).toMatchObject({ number: 1 });
        const mr = window.__pixoProposals?.[0];
        expect(mr?.branch).toMatch(/^agents\/margarita-p\/\d{8}-\d{6}$/);
        expect(mr?.title).toBe('agents: triage — настройка');
        expect(mr?.files.map(([path]) => path)).toEqual(['agents/triage.yml', 'agents/triage.md']);
        expect(memory.writes.size).toBe(0);
    });

    it('новый агент (E-01): без пробного запуска MR нет, после — оба файла в MR', async () => {
        const { store } = await setup();
        store.create('Агент релизов');
        expect(store.isNew).toBe(true);
        expect(store.form?.name).toBe('agent-relizov');
        expect(await store.save()).toBe(
            'Сначала пробный запуск — посмотрите, что агент предложит на пяти последних задачах',
        );
        expect(window.__pixoProposals).toEqual([]);

        await store.trial();
        expect(store.trialError).toBeNull();
        expect(await store.save()).toBeNull();
        expect(window.__pixoProposals?.[0]?.files.map(([p]) => p)).toEqual([
            'agents/agent-relizov.yml',
            'agents/agent-relizov.md',
        ]);
        expect(window.__pixoProposals?.[0]?.title).toBe('agents: agent-relizov — новый агент');

        // Пробный запуск пропускается для существующего агента (правка настроек).
        await store.select('triage');
        store.form = { ...store.form!, label: 'Агент триажа — правка' };
        expect(await store.save()).toBeNull();
        expect(window.__pixoProposals?.length).toBe(2);
    });

    it('мастер: агент из рецепта и «словами» проходит схему', async () => {
        const { store } = await setup();
        const taken = new Set(store.list.map((a) => a.name));
        const recipe = AGENT_RECIPES.find((r) => r.id === 'weekly-digest')!;
        store.createFromForm(applyRecipe(recipe, taken));
        expect(store.isNew).toBe(true);
        expect(store.form?.schedule).toBe('0 6 * * 1-5');
        expect(store.problems).toEqual([]);

        const good = {
            label: 'Агент релизов',
            events: ['pr.merged'],
            schedule: null,
            read: ['tasks/**'],
            write: ['tasks/**'],
            policy: { 'task.update.status': 'review' },
            maxChanges: 5,
            notify: [],
            instructions: 'После мёрджа PR переводи задачу в «Готово».',
        };
        const draft = draftAgentForm(good, taken);
        expect(draft.ok).toBe(true);
        if (!draft.ok) return;
        store.createFromForm(draft.form);
        expect(store.problems).toEqual([]);
        expect(store.form?.manual).toBe(false);
    });

    it('пробный запуск: на несохранённой форме, без очереди и записи', async () => {
        const { store, launch, memory } = await setup();
        await store.select('triage');
        // Эпик агенту теперь запрещён — в пробном запуске его правка «закрыта».
        store.form = {
            ...store.form!,
            enabled: false,
            policy: { ...store.form!.policy, 'task.update.epic': 'deny' },
        };
        await store.trial();
        expect(store.trialError).toBeNull();
        const result = store.trialResult;
        expect(result?.target).toMatchObject({ kind: 'trial' });
        expect(result?.denied.map((e) => e.action)).toEqual(['task.update.epic']);
        expect(result?.changes.flatMap((c) => c.entries.map((e) => e.decision))).toContain('auto');
        const job = (launch.launcher as DemoLauncher).lastJob;
        expect(job?.config).toContain('task.update.epic: deny');
        expect(job?.config).toContain('enabled: true');
        expect(job?.prompt).toContain('Это пробный запуск');
        expect(job?.prompt).toContain('TASK-0163 «Поиск по чату проекта»');
        expect(launch.proposals).toEqual([]);
        expect(memory.writes.size).toBe(0);
    });

    it('личный агент (E-02): сохранение на компьютере без MR; пробный запуск не обязателен', async () => {
        const { store } = await setup();
        store.createPersonalLabel('Мой помощник');
        expect(store.personalMode).toBe(true);
        expect(store.isNew).toBe(true);
        store.form = { ...store.form!, instructions: 'Оставь короткий комментарий к задаче.' };
        store.savePersonal();
        expect(window.__pixoProposals).toEqual([]);

        store.savePersonal();
        expect(usePersonalAgentsStore().names).toEqual(['moi-pomoschnik']);
        const saved = usePersonalAgentsStore().files['moi-pomoschnik'];
        assert(saved);
        expect(saved.yml).toContain('instructions: agents/moi-pomoschnik.md');
        expect(saved.md).toContain('Оставь короткий комментарий');

        // Открыть, поправить, сохранить — файл локальный; MR нет и у правки.
        store.selectPersonal('moi-pomoschnik');
        expect(store.personalMode).toBe(true);
        assert(store.form);
        store.form = { ...store.form, label: 'Мой помощник 2' };
        store.savePersonal();
        const updated = usePersonalAgentsStore().files['moi-pomoschnik'];
        assert(updated);
        expect(updated.label).toBe('Мой помощник 2');

        store.removePersonal();
        expect(usePersonalAgentsStore().names).toEqual([]);
        expect(store.form).toBeNull();
        expect(store.personalMode).toBe(false);
    });

    it('битый конфиг — сообщение вместо формы', async () => {
        const files = demoFiles();
        files['agents/broken.yml'] = 'name: [\n';
        await useWorkspaceStore().load(new MemoryWorkspace(files));
        const store = useAgentConfigStore();
        expect(store.list.find((a) => a.name === 'broken')).toMatchObject({ broken: true });
        await store.select('broken');
        expect(store.form).toBeNull();
        expect(store.loadError).toContain('agents/broken.yml не проходит схему');
    });
});
