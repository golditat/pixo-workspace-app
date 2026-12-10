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
        if (job.purpose === 'agent-draft') return Promise.resolve(demoAgentDraft(job.prompt));
        if (job.purpose === 'artifact') return Promise.resolve(demoArtifact(job.prompt));
        if (job.purpose === 'artifact-edit') return Promise.resolve(demoArtifactEdit(job.prompt));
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

/**
 * Демо-артефакт: график задач по статусам через мост. `?artifact=bad` — первый ответ с внешним
 * скриптом (проверка автоматического повтора).
 */
function demoArtifact(prompt: string): unknown {
    const request = /Запрос человека:\n(.+)/.exec(prompt)?.[1]?.trim() ?? 'Артефакт';
    const title = request.length > 40 ? `${request.slice(0, 39)}…` : request;
    const bad =
        new URLSearchParams(globalThis.location?.search ?? '').get('artifact') === 'bad' &&
        !prompt.includes('Прошлый ответ не прошёл проверку');
    const meta = JSON.stringify({ title, kind: 'chart', data: ['tasks'] });
    const html = `<!doctype html>
<html lang="ru">
<head>
<meta charset="utf-8">
<title>${title}</title>
<script type="application/json" id="artifact-meta">${meta}</script>
${bad ? '<script src="https://cdn.example/chart.js"></script>\n' : ''}<style>
  body { margin: 0; padding: 16px; font-family: Manrope, system-ui, sans-serif; color: rgb(28 34 48); }
  li { display: flex; gap: 8px; align-items: center; margin: 6px 0; }
  .bar { height: 16px; border-radius: 8px; background: rgb(47 91 255); }
</style>
</head>
<body>
<h2>Задачи по статусам</h2>
<ul id="chart"></ul>
<script>
  workspace.tasks({ fields: ['status'] }).then((rows) => {
    const counts = {};
    rows.forEach((r) => { counts[r.status] = (counts[r.status] || 0) + 1; });
    document.getElementById('chart').innerHTML = Object.entries(counts)
      .map(([s, n]) => '<li><span>' + s + '</span><span class="bar" style="width:' + n * 24 + 'px"></span><span>' + n + '</span></li>')
      .join('');
  });
</script>
</body>
</html>
`;
    return { html, summary: `Демо: график «${title}» по статусам задач.` };
}

/** Демо-правка: инструкция добавляется заметкой в конец тела, остальное — как было. */
function demoArtifactEdit(prompt: string): unknown {
    const instruction = /Что поменять:\n(.+)/.exec(prompt)?.[1]?.trim() ?? '';
    const html = /```html\n([\s\S]*?)\n```/.exec(prompt)?.[1] ?? '';
    const note = `<p class="demo-note">Правка: ${instruction.replace(/</g, '&lt;')}</p>`;
    return {
        html: html.replace(/<\/body>/i, `${note}\n</body>`),
        summary: `Демо: добавила заметку «${instruction}».`,
    };
}

function firstSentence(text: string): string {
    const clean = text
        .replace(/^#+\s.*$/gm, '')
        .replace(/\s+/g, ' ')
        .trim();
    const match = /^.*?[.!?](?=\s|$)/.exec(clean);
    return (match ? match[0] : clean).slice(0, 240);
}

/**
 * Демо-черновик агента «словами» (E-01): название — первые слова описания, теги и комментарии —
 * сами, остальное — на ревью. Детерминированно для e2e.
 */
function demoAgentDraft(prompt: string): unknown {
    const text = (/"""\n([\s\S]*?)\n"""/.exec(prompt)?.[1] ?? '').trim();
    const label = `Агент «${text.split(/\s+/).slice(0, 3).join(' ')}»`;
    return {
        label,
        events: ['task.created'],
        schedule: null,
        read: ['tasks/**', 'docs/**'],
        write: ['tasks/**'],
        policy: {
            'task.update.tags': 'auto',
            'comment.create': 'auto',
            'task.update.epic': 'review',
        },
        maxChanges: 10,
        notify: [],
        instructions: `# ${label}\n\nОписание человека:\n\n> ${text}\n`,
    };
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
