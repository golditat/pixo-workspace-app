#!/usr/bin/env node
import { mkdirSync, readFileSync, realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import type { CodeEvent } from '@pixo/core';

import type { Actor } from './context';
import { MemoryFs, type WorkspaceFs } from './fs';
import { FileJournal, NodeFs } from './node';
import { OverlayFs } from './overlay';
import { createWorkspaceServer } from './server';

/**
 * workspace-mcp по stdio:
 *   pixo-workspace-mcp --root <папка пространства> --agent <имя> [--journal <файл>]
 *   pixo-workspace-mcp --root <папка> --as <логин>        — локальный агент с правами человека
 *   pixo-workspace-mcp --root <папка> --agent <имя> --as <логин> --draft <папка>
 *       — агент, запущенный человеком из приложения: права — более строгое из двух, записи —
 *         в черновик (рабочая копия не меняется).
 *   … --events <файл> — события кодовых репозиториев (JSON) для `git_events` (P-37).
 *   … --config <файл> — конфиг агента вместо `agents/<имя>.yml` (пробный запуск с экрана настройки,
 *       P-36: правила — из несохранённой формы).
 * Журнал по умолчанию — `<папка>/../.pixo-run/journal.jsonl` (вне рабочей копии).
 */
export function parseArgs(argv: readonly string[]): {
    root: string;
    actor: Actor;
    journal: string;
    draft: string | null;
    config: string | null;
    events: string | null;
} {
    const value = (flag: string) => {
        const i = argv.indexOf(flag);
        return i === -1 ? undefined : argv[i + 1];
    };
    const root = value('--root') ?? process.cwd();
    const agent = value('--agent');
    const login = value('--as');
    if (!agent && !login) throw new Error('Укажите --agent <имя> и/или --as <логин>');
    const actor: Actor = agent
        ? { kind: 'agent', name: agent, ...(login ? { login } : {}) }
        : { kind: 'person', login: login as string };
    return {
        root,
        actor,
        journal: value('--journal') ?? `${root}/../.pixo-run/journal.jsonl`,
        draft: value('--draft') ?? null,
        config: value('--config') ?? null,
        events: value('--events') ?? null,
    };
}

async function main(): Promise<void> {
    const args = parseArgs(process.argv.slice(2));
    const work = new NodeFs(args.root);
    let fs: WorkspaceFs = work;
    if (args.config && args.actor.kind === 'agent') {
        // Конфиг пробного запуска виден только этому запуску, на диск не пишется.
        const name = `agents/${args.actor.name}.yml`;
        fs = new OverlayFs(work, new MemoryFs({ [name]: readFileSync(args.config, 'utf8') }));
    }
    if (args.draft) {
        mkdirSync(args.draft, { recursive: true });
        fs = new OverlayFs(fs, new NodeFs(args.draft));
    }
    const { server } = createWorkspaceServer({
        fs,
        actor: args.actor,
        journal: new FileJournal(args.journal),
        ...(args.events
            ? { events: JSON.parse(readFileSync(args.events, 'utf8')) as CodeEvent[] }
            : {}),
    });
    await server.connect(new StdioServerTransport());
}

/** Запущен ли этот файл напрямую (`node workspace-mcp.mjs …`); пути — настоящие, без ссылок. */
function isMain(): boolean {
    const script = process.argv[1];
    if (!script) return false;
    try {
        return realpathSync(script) === realpathSync(fileURLToPath(import.meta.url));
    } catch {
        return false;
    }
}

if (isMain()) {
    main().catch((error: unknown) => {
        process.stderr.write(
            `workspace-mcp: ${error instanceof Error ? error.message : String(error)}\n`,
        );
        process.exit(1);
    });
}
