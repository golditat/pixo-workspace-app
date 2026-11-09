import {
    appendFileSync,
    mkdirSync,
    readdirSync,
    readFileSync,
    realpathSync,
    writeFileSync,
} from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';

import type { JournalEntry, JournalSink } from './context';
import { normalizePath, ToolError, type WorkspaceFs } from './fs';

/**
 * Рабочая копия на диске. Путь из вызова проверяется дважды: `normalizePath` (без `..` и
 * абсолютных) и `realpath` — ссылка (symlink) не выведет за пределы пространства.
 */
export class NodeFs implements WorkspaceFs {
    readonly root: string;

    constructor(root: string) {
        this.root = realpathSync(resolve(root));
    }

    private inside(path: string): boolean {
        const rel = relative(this.root, path);
        return (
            rel === '' || (!rel.startsWith('..') && !rel.startsWith(sep) && !/^[a-zA-Z]:/.test(rel))
        );
    }

    /** Абсолютный путь файла; для несуществующего проверяется ближайшая существующая папка. */
    private resolve(input: string): string {
        const full = join(this.root, normalizePath(input));
        let probe = full;
        for (;;) {
            try {
                const real = realpathSync(probe);
                if (!this.inside(real))
                    throw new ToolError(`Путь ${input} выходит за пределы пространства`);
                return full;
            } catch (error) {
                if (error instanceof ToolError) throw error;
                const up = dirname(probe);
                if (up === probe) return full;
                probe = up;
            }
        }
    }

    list(): string[] {
        const files: string[] = [];
        const walk = (dir: string) => {
            for (const entry of readdirSync(dir, { withFileTypes: true })) {
                if (entry.name === '.git' || entry.name === 'node_modules') continue;
                const full = join(dir, entry.name);
                if (entry.isDirectory()) walk(full);
                else if (entry.isFile()) files.push(relative(this.root, full).split(sep).join('/'));
            }
        };
        walk(this.root);
        return files.sort();
    }

    read(path: string): string | null {
        try {
            return readFileSync(this.resolve(path), 'utf8');
        } catch (error) {
            if (error instanceof ToolError) throw error;
            return null;
        }
    }

    write(path: string, text: string): void {
        const full = this.resolve(path);
        mkdirSync(dirname(full), { recursive: true });
        writeFileSync(full, text);
    }
}

/** Журнал запуска — JSON Lines; agent-run соберёт из него описание PR (поле `why`). */
export class FileJournal implements JournalSink {
    constructor(private readonly path: string) {
        mkdirSync(dirname(path), { recursive: true });
    }

    append(entry: JournalEntry): void {
        appendFileSync(this.path, `${JSON.stringify(entry)}\n`);
    }
}
