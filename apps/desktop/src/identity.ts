import { isTauri } from '@tauri-apps/api/core';

import { loadWorkspaceConfig } from './sync/workspace-config';

/** Кто работает в приложении: логин на хостинге и подпись коммитов. */
export interface Identity {
    login: string;
    name: string;
    email: string;
}

/**
 * Веб-сборка (dev и e2e) работает с workspace-demo от имени администратора margarita-p —
 * как на макетах. Подпись демо-правок — «Вы» (так их пишет `MemoryWorkspace`).
 */
export const DEMO_IDENTITY: Identity = { login: 'margarita-p', name: 'Вы', email: '' };

export function currentIdentity(): Identity {
    if (!isTauri()) return DEMO_IDENTITY;
    const config = loadWorkspaceConfig();
    return {
        login: config?.login ?? 'guest',
        name: config?.author.name ?? '',
        email: config?.author.email ?? '',
    };
}
