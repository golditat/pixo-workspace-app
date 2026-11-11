import type {
    ChangedFile,
    GitPort,
    PushResult,
    RebaseResult,
    RepoStatus,
    Resolutions,
    Revision,
} from '@pixo/core';
import { OfflineError } from '@pixo/core';
import { invoke } from '@tauri-apps/api/core';

import type { WorkspaceConfig } from './workspace-config';

interface CommandError {
    kind: string;
    message: string;
}

function isCommandError(error: unknown): error is CommandError {
    return typeof error === 'object' && error !== null && 'kind' in error && 'message' in error;
}

/** Вызов команды Rust: «нет сети» превращается в {@link OfflineError}, остальное — в Error. */
export async function call<T>(command: string, args: Record<string, unknown>): Promise<T> {
    try {
        return await invoke<T>(command, args);
    } catch (error) {
        if (isCommandError(error)) {
            if (error.kind === 'offline') throw new OfflineError(error.message);
            throw new Error(error.message);
        }
        throw error instanceof Error ? error : new Error(String(error));
    }
}

/** Git через команды Tauri (`src-tauri/src/commands.rs`). */
export class TauriGit implements GitPort {
    constructor(private readonly config: WorkspaceConfig) {}

    private get repo() {
        return { path: this.config.path };
    }

    private get author() {
        return { authorName: this.config.author.name, authorEmail: this.config.author.email };
    }

    changes(): Promise<ChangedFile[]> {
        return call('repo_changes', this.repo);
    }

    readHead(file: string): Promise<string | null> {
        return call('repo_read_head', { ...this.repo, file });
    }

    readWork(file: string): Promise<string | null> {
        return call('repo_read_work', { ...this.repo, file });
    }

    async commit(files: string[], message: string): Promise<void> {
        await call('repo_commit_paths', { ...this.repo, files, message, ...this.author });
    }

    status(): Promise<RepoStatus> {
        return call('repo_status', this.repo);
    }

    async fetch(): Promise<void> {
        await call('repo_fetch', { ...this.repo, host: this.config.host });
    }

    head(): Promise<string | null> {
        return call('repo_head', this.repo);
    }

    async resetHard(commit: string): Promise<void> {
        await call('repo_reset_hard', { ...this.repo, commit });
    }

    list(dir: string): Promise<string[]> {
        return call('repo_list', { ...this.repo, dir });
    }

    outgoing(): Promise<string[]> {
        return call('repo_outgoing', this.repo);
    }

    async writeWork(file: string, text: string | null): Promise<void> {
        await call('repo_write_work', { ...this.repo, file, text });
    }

    readAt(revision: Revision, file: string): Promise<string | null> {
        return call('repo_read_at', { ...this.repo, revision, file });
    }

    rebase(resolutions?: Resolutions): Promise<RebaseResult> {
        return call('repo_rebase', {
            ...this.repo,
            ...this.author,
            resolutions: resolutions ?? null,
        });
    }

    push(): Promise<PushResult> {
        return call('repo_push', { ...this.repo, host: this.config.host });
    }
}
