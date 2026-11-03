import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';

/** Файлы пространства: путь относительно корня (через `/`) → текст. */
export type WorkspaceFiles = Map<string, string>;

/** Папка демо-репозитория в монорепо. */
export const DEMO_DIR = join(import.meta.dirname, '..', 'workspace-demo');

/** Читает все файлы папки, кроме `.git`. */
export function readWorkspace(dir: string): WorkspaceFiles {
    const files: WorkspaceFiles = new Map();
    for (const entry of readdirSync(dir, { recursive: true, withFileTypes: true })) {
        if (!entry.isFile()) continue;
        const path = relative(dir, join(entry.parentPath, entry.name)).split('\\').join('/');
        if (path === '.git' || path.startsWith('.git/')) continue;
        files.set(path, readFileSync(join(dir, path), 'utf8'));
    }
    return new Map([...files].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));
}

/** Пишет файлы в папку, создавая подпапки. */
export function writeWorkspace(dir: string, files: WorkspaceFiles): void {
    for (const [path, text] of files) {
        const target = join(dir, path);
        mkdirSync(dirname(target), { recursive: true });
        writeFileSync(target, text);
    }
}
