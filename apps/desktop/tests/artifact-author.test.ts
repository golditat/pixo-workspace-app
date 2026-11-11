/* eslint-disable @typescript-eslint/require-await -- выдуманные асинхронные реализации интерфейсов */
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import { checkArtifactHtml, type CommitGroup } from '@pixo/core';
import { flushPromises } from '@vue/test-utils';
import { createPinia, setActivePinia } from 'pinia';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const tauri = vi.hoisted(() => ({ isTauri: vi.fn(() => false), invoke: vi.fn() }));
vi.mock('@tauri-apps/api/core', () => tauri);

import type { AgentJob } from '../src/agent/agent';
import { MemoryWorkspace } from '../src/files/workspace-port';
import { useAgentStore } from '../src/stores/agent';
import { useArtifactAuthorStore } from '../src/stores/artifact-author';
import { useWorkspaceStore } from '../src/stores/workspace';

const DEMO = join(__dirname, '../../../fixtures/workspace-demo');
const CALC = 'docs/payouts/payout-calculator.artifact.html';

function demoFiles(): Record<string, string> {
    const files: Record<string, string> = {};
    for (const entry of readdirSync(DEMO, { recursive: true, withFileTypes: true })) {
        if (!entry.isFile()) continue;
        const full = join(entry.parentPath, entry.name);
        files[full.slice(DEMO.length + 1).replaceAll('\\', '/')] = readFileSync(full, 'utf8');
    }
    return files;
}

const html = (title: string, body = 'ok') =>
    `<!doctype html><html><head><script type="application/json" id="artifact-meta">{"title":"${title}","kind":"chart","data":["tasks"]}</script></head><body>${body}</body></html>`;

beforeEach(() => {
    window.localStorage.clear();
    setActivePinia(createPinia());
});

async function setup(answers: unknown[]) {
    const memory = new MemoryWorkspace(demoFiles());
    const workspace = useWorkspaceStore();
    await workspace.load(memory);
    const groups: CommitGroup[] = [];
    workspace.onGroup = (group) => groups.push(group);
    const jobs: AgentJob[] = [];
    useAgentStore().runner = {
        detect: async () => ['claude'],
        run: async (_kind, job) => {
            jobs.push(job);
            return answers.shift();
        },
    };
    await flushPromises();
    return { memory, workspace, groups, jobs, author: useArtifactAuthorStore() };
}

describe('артефакты словами (P-39)', () => {
    it('создание: промпт с документом и токенами, повтор после ошибки, путь рядом с документом', async () => {
        const { author, jobs, groups, memory } = await setup([
            { html: '<p>нет meta</p>', summary: '' },
            { html: html('График статусов'), summary: 'Сделал график.' },
        ]);
        const draft = await author.create('График задач по статусам', 'docs/payouts/commission.md');
        expect(author.error).toBeNull();
        expect(draft).toMatchObject({
            path: 'docs/payouts/grafik-statusov.artifact.html',
            summary: 'Сделал график.',
            attempts: 2,
        });
        expect(jobs).toHaveLength(2);
        expect(jobs[0]).toMatchObject({
            purpose: 'artifact',
            tools: false,
            sources: ['docs/payouts/commission.md'],
        });
        expect(jobs[0]?.prompt).toContain('Комиссия берётся с выплаты исполнителю');
        // Токены дизайн-системы (tokens.css?raw) в Vitest пустые — проверяются в e2e.
        expect(jobs[1]?.prompt).toContain('Прошлый ответ не прошёл проверку');
        expect(checkArtifactHtml(draft!.html)).toMatchObject({
            success: true,
            meta: { prompt: ['График задач по статусам'], created_by: 'margarita-p' },
        });
        // До «Вставить» ничего не записано.
        expect(memory.writes.size).toBe(0);
        expect(await author.insert(draft!)).toBe('![[grafik-statusov.artifact]]');
        expect(groups[0]).toMatchObject({
            paths: ['docs/payouts/grafik-statusov.artifact.html'],
            summary: 'artifact(grafik-statusov): График задач по статусам',
        });
    });

    it('три ответа не по схеме — ошибка, ничего не записано; нет агента — понятный текст', async () => {
        const { author, memory } = await setup([{ html: '' }, { html: '' }, { html: '' }]);
        expect(await author.create('x', 'docs/payouts/commission.md')).toBeNull();
        expect(author.error).toContain('Агент трижды прислал артефакт не по схеме');
        expect(memory.writes.size).toBe(0);
        useAgentStore().installed = [];
        useAgentStore().detected = true;
        expect(await author.create('x', 'docs/payouts/commission.md')).toBeNull();
        expect(author.error).toMatch(/Не найден локальный агент/);
    });

    it('правка: было / стало, история запросов, коммит artifact(): инструкция; версии и «Вернуть»', async () => {
        const { author, groups, memory, workspace } = await setup([
            { html: html('Калькулятор выплаты', 'v2'), summary: 'Добавил налог.' },
        ]);
        await author.open(CALC);
        expect(author.editing).toBe(CALC);
        expect(author.history).toHaveLength(1);
        workspace.select('docs/payouts/commission.md');
        const before = await memory.read(CALC);
        const draft = await author.edit(CALC, 'Добавь строку с налогом');
        expect(draft).toMatchObject({ before, summary: 'Добавил налог.', attempts: 1 });
        const meta = checkArtifactHtml(draft!.html);
        expect(meta.success && meta.meta.prompt?.at(-1)).toBe('Добавь строку с налогом');
        expect(meta.success && meta.meta.created_by).toBe('ivan-petrov');
        await author.apply(draft!);
        expect(groups.at(-1)?.summary).toBe('artifact(payout-calculator): Добавь строку с налогом');
        expect(await memory.read(CALC)).toContain('v2');
        expect(author.lastSummary).toBe('Добавил налог.');
        expect(author.history.length).toBeGreaterThan(1);

        const first = author.history.at(-1)!;
        await author.revert(CALC, first);
        expect(await memory.read(CALC)).toBe(before);
        author.close();
        expect(author.editing).toBeNull();
    });
});
