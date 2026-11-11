import { AGENT_KINDS, type AgentKind, isAgentKind, parseAgentOutput } from '@pixo/core';
import { invoke, isTauri } from '@tauri-apps/api/core';

import { loadWorkspaceConfig } from '../sync/workspace-config';

/** Задание агенту: промпт, JSON Schema ответа, пути, которые читать нельзя. */
export interface AgentJob {
    /** Назначение для журнала: `ask`, `estimate`. */
    purpose: string;
    prompt: string;
    schema: Record<string, unknown>;
    deny: string[];
    /** Пути источников — в журнал (без текста). */
    sources?: string[];
    /** `false` — без инструментов: ответ только по промпту. */
    tools?: boolean;
    /** Секунды; Rust ограничивает 10…600. */
    timeout?: number;
}

/** Локальный агент человека: какие установлены и запуск задания (P-29). */
export interface AgentRunner {
    detect(): Promise<AgentKind[]>;
    /** JSON ответа или исключение с понятным текстом. */
    run(kind: AgentKind, job: AgentJob): Promise<unknown>;
}

/** Ошибка вызова Rust: `{ kind, message }`. */
function rustMessage(error: unknown): string {
    if (error && typeof error === 'object' && 'message' in error) return String(error.message);
    return String(error);
}

export class TauriAgent implements AgentRunner {
    async detect(): Promise<AgentKind[]> {
        const found = await invoke<{ kind: string; path: string }[]>('agent_detect');
        return found.map((f) => f.kind).filter(isAgentKind);
    }

    async run(kind: AgentKind, job: AgentJob): Promise<unknown> {
        const path = loadWorkspaceConfig()?.path;
        if (!path) throw new Error('Пространство не подключено');
        let output: { stdout: string; stderr: string; code: number | null };
        try {
            output = await invoke('agent_run', {
                path,
                kind,
                purpose: job.purpose,
                prompt: job.prompt,
                schema: JSON.stringify(job.schema),
                deny: job.deny,
                sources: job.sources ?? [],
                tools: job.tools ?? true,
                timeoutSecs: job.timeout ?? 300,
            });
        } catch (error) {
            throw new Error(rustMessage(error));
        }
        const parsed = parseAgentOutput(kind, output.stdout);
        if (parsed.ok) return parsed.value;
        const detail = output.stderr.trim().split('\n').at(-1);
        throw new Error(detail && output.code !== 0 ? `${parsed.error}: ${detail}` : parsed.error);
    }
}

interface SchemaNode {
    properties?: Record<string, { enum?: number[] }>;
}

/**
 * Демо без агента (веб-сборка, e2e). Оценки: на каждую задачу из промпта («### TASK-… / Оценить: …»)
 * — среднее допустимое значение критерия, иначе 1. «Спросить»: первые предложения двух первых
 * фрагментов («[N] … \n текст») со ссылками на них. `?agent=none` — агентов нет.
 */
export class DemoAgent implements AgentRunner {
    /** Последнее задание — для проверок в e2e. */
    lastJob: AgentJob | null = null;

    detect(): Promise<AgentKind[]> {
        const none = new URLSearchParams(globalThis.location?.search ?? '').get('agent') === 'none';
        return Promise.resolve(none ? [] : ['claude']);
    }

    run(_kind: AgentKind, job: AgentJob): Promise<unknown> {
        this.lastJob = job;
        if (job.purpose === 'ask') return Promise.resolve(demoAnswer(job.prompt));
        const values = (
            ((job.schema.properties as Record<string, unknown> | undefined)?.estimates as {
                items?: { properties?: { values?: SchemaNode } };
            }) ?? {}
        ).items?.properties?.values?.properties;
        const estimates = [
            ...job.prompt.matchAll(/^### (\S+) — .*\nФайл: .*\nОценить: (.+)$/gm),
        ].map(([, task, fields]) => ({
            task,
            values: Object.fromEntries(
                (fields ?? '').split(', ').map((field) => {
                    const list = values?.[field]?.enum;
                    return [field, list ? (list[Math.floor(list.length / 2)] ?? 1) : 1];
                }),
            ),
            reason: `Демо-оценка для ${task}.`,
            similar: [],
        }));
        return Promise.resolve({ estimates });
    }
}

function firstSentence(text: string): string {
    const clean = text
        .replace(/^#+\s.*$/gm, '')
        .replace(/\s+/g, ' ')
        .trim();
    const match = /^.*?[.!?](?=\s|$)/.exec(clean);
    return (match ? match[0] : clean).slice(0, 240);
}

function demoAnswer(prompt: string): unknown {
    const fragments = [
        ...prompt.matchAll(/^\[(\d+)\] .*\n([\s\S]*?)(?=\n\n\[\d+\] |\n\nВопрос:)/gm),
    ];
    return {
        parts: fragments.slice(0, 2).flatMap(([, number, text], index) => [
            { text: index === 0 ? 'По базе знаний: ' : ' ', sources: [] },
            { text: firstSentence(text ?? ''), sources: [Number(number)] },
        ]),
    };
}

export function createAgent(): AgentRunner {
    if (isTauri()) return new TauriAgent();
    const demo = new DemoAgent();
    (globalThis as { __pixoAgent?: DemoAgent }).__pixoAgent = demo;
    return demo;
}

/** Выбор агента — личный, на этом компьютере. */
export const AGENT_KEY = 'pixo.agent';

export function loadAgentChoice(
    storage: Pick<Storage, 'getItem'> = window.localStorage,
): AgentKind | null {
    const value = storage.getItem(AGENT_KEY);
    return isAgentKind(value) ? value : null;
}

export function saveAgentChoice(
    kind: AgentKind | null,
    storage: Pick<Storage, 'setItem' | 'removeItem'> = window.localStorage,
): void {
    if (kind) storage.setItem(AGENT_KEY, kind);
    else storage.removeItem(AGENT_KEY);
}

/** Какой агент запускать: выбранный, если установлен; иначе первый установленный. */
export function pickAgent(
    choice: AgentKind | null,
    installed: readonly AgentKind[],
): AgentKind | null {
    if (choice && installed.includes(choice)) return choice;
    return AGENT_KINDS.find((k) => installed.includes(k)) ?? null;
}
