#!/usr/bin/env node
import { realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';

import type { Actor } from './context';
import { FileJournal, NodeFs } from './node';
import { createWorkspaceServer } from './server';

/**
 * workspace-mcp по stdio:
 *   pixo-workspace-mcp --root <папка пространства> --agent <имя> [--journal <файл>]
 *   pixo-workspace-mcp --root <папка> --as <логин>        — локальный агент с правами человека
 * Журнал по умолчанию — `<папка>/../.pixo-run/journal.jsonl` (вне рабочей копии).
 */
export function parseArgs(argv: readonly string[]): {
    root: string;
    actor: Actor;
    journal: string;
} {
    const value = (flag: string) => {
        const i = argv.indexOf(flag);
        return i === -1 ? undefined : argv[i + 1];
    };
    const root = value('--root') ?? process.cwd();
    const agent = value('--agent');
    const login = value('--as');
    if (!agent === !login) throw new Error('Укажите ровно одно: --agent <имя> или --as <логин>');
    const actor: Actor = agent
        ? { kind: 'agent', name: agent }
        : { kind: 'person', login: login as string };
    return { root, actor, journal: value('--journal') ?? `${root}/../.pixo-run/journal.jsonl` };
}

async function main(): Promise<void> {
    const args = parseArgs(process.argv.slice(2));
    const { server } = createWorkspaceServer({
        fs: new NodeFs(args.root),
        actor: args.actor,
        journal: new FileJournal(args.journal),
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
