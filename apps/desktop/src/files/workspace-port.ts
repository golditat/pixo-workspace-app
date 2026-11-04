import type { TreeEntry } from '@pixo/core';
import { invoke } from '@tauri-apps/api/core';

import type { HistoryEntry } from './types';

/** Файлы пространства для дерева и операций. */
export interface WorkspacePort {
    /** Имя рабочей копии для шапки колонки: `pixo-workspace`. */
    readonly name: string;
    snapshot(): Promise<TreeEntry[]>;
    read(path: string): Promise<string | null>;
    /** Полные тексты многих файлов одним вызовом — для графа ссылок. */
    readMany(paths: string[]): Promise<Map<string, string>>;
    write(path: string, text: string | null): Promise<void>;
    /** Перенести файл или папку целиком. */
    move(from: string, to: string): Promise<void>;
    /** Удалить файл или папку целиком. */
    remove(path: string): Promise<void>;
    /** История файла (`git log --follow`), новые сверху. */
    history(path: string, limit?: number): Promise<HistoryEntry[]>;
    /** Файл на коммите; `null` — его там нет. */
    readAtCommit(commit: string, path: string): Promise<string | null>;
}

/** Рабочая копия на диске — через команды Rust. */
export class TauriWorkspace implements WorkspacePort {
    readonly name: string;

    constructor(private readonly path: string) {
        this.name = path.split(/[\\/]/).filter(Boolean).at(-1) ?? path;
    }

    snapshot(): Promise<TreeEntry[]> {
        return invoke('repo_snapshot', { path: this.path });
    }

    read(file: string): Promise<string | null> {
        return invoke('repo_read_work', { path: this.path, file });
    }

    async readMany(files: string[]): Promise<Map<string, string>> {
        const texts = await invoke<Record<string, string | null>>('repo_read_many', {
            path: this.path,
            files,
        });
        return new Map(
            Object.entries(texts).filter((entry): entry is [string, string] => entry[1] !== null),
        );
    }

    write(file: string, text: string | null): Promise<void> {
        return invoke('repo_write_work', { path: this.path, file, text });
    }

    move(from: string, to: string): Promise<void> {
        return invoke('repo_move', { path: this.path, from, to });
    }

    remove(file: string): Promise<void> {
        return invoke('repo_remove', { path: this.path, file });
    }

    history(file: string, limit = 50): Promise<HistoryEntry[]> {
        return invoke('repo_file_history', { path: this.path, file, limit });
    }

    readAtCommit(commit: string, file: string): Promise<string | null> {
        return invoke('repo_read_at_commit', { path: this.path, commit, file });
    }
}

/** Пространство в памяти: веб-сборка без Tauri (dev и e2e) и тесты. */
export class MemoryWorkspace implements WorkspacePort {
    private files: Map<string, string>;
    /** Записи на «диск»: путь → сколько раз. Нужны e2e, чтобы проверить «открыл — файл не изменился». */
    readonly writes = new Map<string, number>();

    /** История в памяти: каждая запись на «диск» — версия, как коммит. */
    private versions = new Map<string, (HistoryEntry & { text: string | null })[]>();
    private counter = 0;

    constructor(
        files: Record<string, string>,
        readonly name = 'pixo-workspace',
        private readonly now: () => number = () => Date.now(),
    ) {
        this.files = new Map(Object.entries(files));
        for (const [path, text] of this.files)
            this.record(path, text, 'Pixo Demo', 'Пространство Pixo: демо-данные', DEMO_TIME);
    }

    private record(
        path: string,
        text: string | null,
        author: string,
        summary: string,
        time: number,
    ): void {
        this.counter += 1;
        const commit = this.counter.toString(16).padStart(40, '0');
        const list = this.versions.get(path) ?? [];
        list.unshift({ commit, path, author, email: '', time, summary, agent: null, text });
        this.versions.set(path, list);
    }

    history(path: string, limit = 50): Promise<HistoryEntry[]> {
        const list = (this.versions.get(path) ?? []).slice(0, limit);
        return Promise.resolve(list.map(({ text: _text, ...entry }) => entry));
    }

    readAtCommit(commit: string, _path: string): Promise<string | null> {
        // Номер версии уникален во всём хранилище — путь не нужен.
        for (const list of this.versions.values()) {
            const version = list.find((v) => v.commit === commit);
            if (version) return Promise.resolve(version.text);
        }
        return Promise.resolve(null);
    }

    snapshot(): Promise<TreeEntry[]> {
        const entries = [...this.files.keys()].sort().map((path) => ({
            path,
            head: path.endsWith('.md') ? (this.files.get(path) ?? '') : null,
        }));
        return Promise.resolve(entries);
    }

    read(path: string): Promise<string | null> {
        return Promise.resolve(this.files.get(path) ?? null);
    }

    readMany(paths: string[]): Promise<Map<string, string>> {
        const texts = new Map<string, string>();
        for (const path of paths) {
            const text = this.files.get(path);
            if (text !== undefined) texts.set(path, text);
        }
        return Promise.resolve(texts);
    }

    write(path: string, text: string | null): Promise<void> {
        this.writes.set(path, (this.writes.get(path) ?? 0) + 1);
        this.record(path, text, 'Вы', 'Правка в приложении', Math.floor(this.now() / 1000));
        if (text === null) this.files.delete(path);
        else this.files.set(path, text);
        return Promise.resolve();
    }

    move(from: string, to: string): Promise<void> {
        if ([...this.files.keys()].some((p) => p === to || p.startsWith(`${to}/`))) {
            return Promise.reject(new Error(`${to} уже существует`));
        }
        for (const [path, text] of [...this.files]) {
            if (path === from || path.startsWith(`${from}/`)) {
                const next = to + path.slice(from.length);
                this.files.delete(path);
                this.files.set(next, text);
                // История идёт за файлом, как git log --follow.
                this.versions.set(next, this.versions.get(path) ?? []);
                this.versions.delete(path);
            }
        }
        return Promise.resolve();
    }

    remove(path: string): Promise<void> {
        for (const key of [...this.files.keys()]) {
            if (key === path || key.startsWith(`${path}/`)) this.files.delete(key);
        }
        return Promise.resolve();
    }
}

/** Время коммита демо-данных — как у `createDemoRepo` в fixtures. */
const DEMO_TIME = Date.UTC(2026, 10, 2, 9) / 1000;

/** workspace-demo из fixtures: в веб-сборке дерево строится по тестовому репозиторию. */
export function demoWorkspace(): MemoryWorkspace {
    const modules = import.meta.glob<string>(
        [
            '../../../../fixtures/workspace-demo/**/*',
            '../../../../fixtures/workspace-demo/.aiignore',
        ],
        { query: '?raw', import: 'default', eager: true },
    );
    const prefix = '../../../../fixtures/workspace-demo/';
    const files = Object.fromEntries(
        Object.entries(modules).map(([path, text]) => [path.slice(prefix.length), text]),
    );
    return new MemoryWorkspace(files);
}
