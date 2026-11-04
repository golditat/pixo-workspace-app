import { appDataDir, join } from '@tauri-apps/api/path';

import { call } from '../sync/tauri-git';

/** Хостинг для подключения: GitLab по адресу (по умолчанию gitlab.com). */
export interface ConnectHost {
    kind: 'gitlab';
    baseUrl?: string;
}

export interface HostingUser {
    login: string;
    name: string;
    email: string;
}

export interface HostingProject {
    path: string;
    name: string;
    url: string;
}

export interface DeviceCode {
    userCode: string;
    verificationUri: string;
    verificationUriComplete: string | null;
}

/** Команды Rust для первого запуска. Токен уходит в Rust и дальше — только в keychain. */
export const connectApi = {
    oauthAvailable: (host: ConnectHost) => call<boolean>('auth_oauth_available', { host }),
    signInWithToken: (host: ConnectHost, token: string) =>
        call<HostingUser>('auth_token', { host, token }),
    startDeviceFlow: (host: ConnectHost) => call<DeviceCode>('auth_start', { host }),
    waitDeviceFlow: (userCode: string) => call<string>('auth_wait', { userCode }),
    user: (host: ConnectHost) => call<HostingUser>('auth_user', { host }),
    projects: (host: ConnectHost, search: string) =>
        call<HostingProject[]>('hosting_projects', { host, search }),
    clone: (host: ConnectHost, url: string, path: string) =>
        call<unknown>('repo_clone', { host, url, path }),
    /** Папка по умолчанию: данные приложения / workspaces / имя проекта. */
    defaultFolder: async (name: string) => join(await appDataDir(), 'workspaces', name),
};

export type ConnectApi = typeof connectApi;
