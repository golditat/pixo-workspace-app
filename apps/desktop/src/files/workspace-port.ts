import type { CommitInfo, TreeEntry } from '@pixo/core';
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
    /** Коммиты после `from` (без него), новые сверху; `null` — последние `limit`. */
    commitsSince(from: string | null, limit: number): Promise<CommitInfo[]>;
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

    commitsSince(from: string | null, limit: number): Promise<CommitInfo[]> {
        return invoke('repo_commits_since', { path: this.path, from, limit });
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
        // Демо-данные — один коммит, как у `createDemoRepo`.
        this.counter += 1;
        for (const [path, text] of this.files)
            this.record(
                path,
                text,
                'Pixo Demo',
                'Пространство Pixo: демо-данные',
                DEMO_TIME,
                false,
            );
    }

    private record(
        path: string,
        text: string | null,
        author: string,
        summary: string,
        time: number,
        next = true,
    ): void {
        if (next) this.counter += 1;
        const commit = this.counter.toString(16).padStart(40, '0');
        const list = this.versions.get(path) ?? [];
        list.unshift({ commit, path, author, email: '', time, summary, agent: null, text });
        this.versions.set(path, list);
    }

    history(path: string, limit = 50): Promise<HistoryEntry[]> {
        const list = (this.versions.get(path) ?? []).slice(0, limit);
        return Promise.resolve(list.map(({ text: _text, ...entry }) => entry));
    }

    /** Файл на «коммите»: последняя его версия не позже этого номера, как в git. */
    readAtCommit(commit: string, path: string): Promise<string | null> {
        const at = parseInt(commit, 16);
        const version = (this.versions.get(path) ?? []).find((v) => parseInt(v.commit, 16) <= at);
        return Promise.resolve(version ? version.text : null);
    }

    /** Версии с одним номером — один «коммит»; родитель — прошлый номер. */
    commitsSince(from: string | null, limit: number): Promise<CommitInfo[]> {
        const after = from === null ? 0 : parseInt(from, 16);
        const byCommit = new Map<string, CommitInfo>();
        for (const list of this.versions.values()) {
            for (const version of list) {
                const number = parseInt(version.commit, 16);
                if (number <= after) continue;
                const known = byCommit.get(version.commit);
                if (known) {
                    known.paths.push(version.path);
                    continue;
                }
                byCommit.set(version.commit, {
                    commit: version.commit,
                    parent: number > 1 ? (number - 1).toString(16).padStart(40, '0') : null,
                    author: version.author,
                    email: version.email,
                    time: version.time,
                    summary: version.summary,
                    agent: version.agent,
                    paths: [version.path],
                });
            }
        }
        const commits = [...byCommit.values()].sort(
            (a, b) => parseInt(b.commit, 16) - parseInt(a.commit, 16),
        );
        return Promise.resolve(commits.slice(0, limit));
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
            '../../../../fixtures/workspace-demo/.gitlab-ci.yml',
            '../../../../fixtures/workspace-demo/.gitlab/*',
            '../../../../fixtures/workspace-demo/.pixo/**/*',
        ],
        { query: '?raw', import: 'default', eager: true },
    );
    const prefix = '../../../../fixtures/workspace-demo/';
    const files = Object.fromEntries(
        Object.entries(modules).map(([path, text]) => [path.slice(prefix.length), text]),
    );
    // `?sandbox-check=1` — тестовый артефакт безопасности песочницы (e2e, P-38).
    if (new URLSearchParams(window.location.search).has('sandbox-check')) {
        const checks = import.meta.glob<string>('../../../../fixtures/artifacts/*', {
            query: '?raw',
            import: 'default',
            eager: true,
        });
        for (const [path, text] of Object.entries(checks))
            files[`docs/${path.slice(path.lastIndexOf('/') + 1)}`] = text;
    }
    // `?tasks=1000` — ещё столько выдуманных задач в активном спринте: замер доски (M3, НФТ).
    const extra = Number(new URLSearchParams(window.location.search).get('tasks') ?? 0);
    Object.assign(files, syntheticTasks(Math.min(Math.max(extra, 0), 5000)));
    return new MemoryWorkspace(files);
}

const SYNTHETIC_STATUSES = ['todo', 'in-progress', 'in-review', 'done'];

/** Задачи для замеров: номера с 5000, чтобы не пересекаться с демо. */
export function syntheticTasks(count: number): Record<string, string> {
    const files: Record<string, string> = {};
    for (let i = 0; i < count; i += 1) {
        const id = `TASK-${5000 + i}`;
        files[`tasks/${id}.md`] = [
            '---',
            `id: ${id}`,
            `title: Задача для замера ${i + 1}`,
            'type: feature',
            `status: ${SYNTHETIC_STATUSES[i % SYNTHETIC_STATUSES.length]}`,
            'assignee: ivan-petrov',
            'sprint: 2026-S22',
            `estimate: ${(i % 5) + 1}`,
            'score:',
            `  reach: ${(i * 37) % 500}`,
            '  impact: 1',
            '  confidence: 0.8',
            '  effort: 2',
            'created: 2026-10-20T09:00:00Z',
            'updated: 2026-10-20T09:00:00Z',
            'created_by: ivan-petrov',
            '---',
            'Описание со ссылкой на [[sbp-spec]].',
            '',
        ].join('\n');
    }
    return files;
}
