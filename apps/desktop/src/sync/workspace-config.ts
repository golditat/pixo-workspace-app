/** Подключённое пространство: где рабочая копия, какой хостинг, от чьего имени коммиты. */
export interface WorkspaceConfig {
    path: string;
    host: { kind: 'gitlab' | 'github'; baseUrl?: string };
    author: { name: string; email: string };
    /** Логин на хостинге — автор задач (`created_by`). */
    login?: string;
}

export const WORKSPACE_KEY = 'pixo.workspace';
export const LAST_SYNC_KEY = 'pixo.lastSyncedAt';

/** Настройки пространства из хранилища интерфейса; `null` — пространство не подключено. */
export function loadWorkspaceConfig(
    storage: Pick<Storage, 'getItem'> = window.localStorage,
): WorkspaceConfig | null {
    const raw = storage.getItem(WORKSPACE_KEY);
    if (!raw) return null;
    try {
        const value = JSON.parse(raw) as Partial<WorkspaceConfig>;
        if (typeof value.path !== 'string' || !value.host || !value.author) return null;
        return value as WorkspaceConfig;
    } catch {
        return null;
    }
}

/** Запомнить подключённое пространство (первый запуск, M1 п. 1). */
export function saveWorkspaceConfig(
    config: WorkspaceConfig,
    storage: Pick<Storage, 'setItem'> = window.localStorage,
): void {
    storage.setItem(WORKSPACE_KEY, JSON.stringify(config));
}
