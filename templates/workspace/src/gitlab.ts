import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { writeRepository } from './create';
import type { WorkspaceFiles } from './render';

/** Шаг настройки проекта: сделан, пропущен (уже было) или нужен руками (с подсказкой). */
export interface SetupStep {
    step: string;
    status: 'done' | 'skipped' | 'manual';
    note: string;
}

type Fetch = (
    url: string,
    init: { method: string; headers: Record<string, string>; body?: string },
) => Promise<{
    ok: boolean;
    status: number;
    json: () => Promise<unknown>;
    text: () => Promise<string>;
}>;

export interface GitlabSetupOptions {
    /** Адрес GitLab: `https://gitlab.com`. */
    url: string;
    /** Проект: `pixo_pro/knowledge`. */
    project: string;
    /** Токен человека с правами Maintainer (api, write_repository). */
    token: string;
    files: WorkspaceFiles;
    admins: string[];
    /** Создать проект, если его нет. */
    create?: boolean;
    /** Готовый токен бота для `PIXO_BOT_TOKEN`; нет — пробуем выпустить токен проекта. */
    botToken?: string;
    /** Сегодня — срок токена бота считается от него. */
    today: string;
    fetch?: Fetch;
    /** Отправка первого коммита; по умолчанию — git push по HTTPS с токеном. */
    push?: (files: WorkspaceFiles, remote: string) => void;
}

/** Ошибка API: статус и короткий текст ответа. */
class ApiError extends Error {
    constructor(
        readonly status: number,
        readonly body: string,
    ) {
        super(`GitLab ${status}: ${body.slice(0, 200)}`);
    }
}

function defaultPush(files: WorkspaceFiles, remote: string): void {
    const dir = mkdtempSync(join(tmpdir(), 'pixo-workspace-'));
    try {
        writeRepository(dir, files);
        execFileSync('git', ['push', '--quiet', remote, 'main:main'], { cwd: dir, stdio: 'pipe' });
    } finally {
        rmSync(dir, { recursive: true, force: true });
    }
}

function addDays(day: string, days: number): string {
    const date = new Date(`${day}T00:00:00Z`);
    date.setUTCDate(date.getUTCDate() + days);
    return date.toISOString().slice(0, 10);
}

/**
 * Новое пространство в GitLab (P-21, «за 5 минут»): проект, первый коммит из шаблона, защита main
 * (люди пушат напрямую, force push запрещён, утверждение code owners — где есть Premium),
 * «мёрдж только после зелёного пайплайна», метки, токен бота `PIXO_BOT_TOKEN`, админы — Maintainer.
 * Чего нельзя сделать на тарифе или правами — шаг `manual` с подсказкой.
 */
export async function setupGitlab(options: GitlabSetupOptions): Promise<SetupStep[]> {
    const doFetch = options.fetch ?? fetch;
    const base = options.url.replace(/\/+$/, '');
    const api = async (method: string, path: string, body?: unknown): Promise<unknown> => {
        const response = await doFetch(`${base}/api/v4${path}`, {
            method,
            headers: { 'PRIVATE-TOKEN': options.token, 'Content-Type': 'application/json' },
            body: body === undefined ? undefined : JSON.stringify(body),
        });
        if (!response.ok) throw new ApiError(response.status, await response.text());
        return response.status === 204 ? null : response.json();
    };
    const steps: SetupStep[] = [];
    const encoded = encodeURIComponent(options.project);

    // 1. Проект.
    let project: { id: number; http_url_to_repo: string; default_branch?: string | null };
    try {
        project = (await api('GET', `/projects/${encoded}`)) as typeof project;
        steps.push({ step: 'Проект', status: 'skipped', note: `${options.project} уже есть` });
    } catch (error) {
        if (!(error instanceof ApiError) || error.status !== 404 || !options.create) throw error;
        const parts = options.project.split('/');
        const name = parts.pop() ?? options.project;
        const namespace = (await api(
            'GET',
            `/namespaces/${encodeURIComponent(parts.join('/'))}`,
        )) as { id: number };
        project = (await api('POST', '/projects', {
            name,
            path: name,
            namespace_id: namespace.id,
            visibility: 'private',
            initialize_with_readme: false,
        })) as typeof project;
        steps.push({ step: 'Проект', status: 'done', note: `создан ${options.project}` });
    }
    const id = project.id;

    // 2. Первый коммит — только в пустой репозиторий: чужие данные не трогаем.
    let empty = true;
    try {
        const tree = (await api('GET', `/projects/${id}/repository/tree?per_page=1`)) as unknown[];
        empty = tree.length === 0;
    } catch (error) {
        if (!(error instanceof ApiError) || error.status !== 404) throw error;
    }
    if (!empty)
        throw new Error(
            `В ${options.project} уже есть файлы — шаблон ставится только в пустой проект`,
        );
    const remote = project.http_url_to_repo.replace('://', `://oauth2:${options.token}@`);
    (options.push ?? defaultPush)(options.files, remote);
    steps.push({
        step: 'Файлы пространства',
        status: 'done',
        note: `${options.files.size} файлов в main`,
    });

    // 3. Защита main.
    try {
        await api('DELETE', `/projects/${id}/protected_branches/main`);
    } catch (error) {
        if (!(error instanceof ApiError) || error.status !== 404) throw error;
    }
    const protection = {
        name: 'main',
        push_access_level: 30,
        merge_access_level: 40,
        allow_force_push: false,
    };
    try {
        await api('POST', `/projects/${id}/protected_branches`, {
            ...protection,
            code_owner_approval_required: true,
        });
        steps.push({
            step: 'Ветка main',
            status: 'done',
            note: 'push — Developer и выше, мёрдж — Maintainer, утверждение code owners',
        });
    } catch (error) {
        if (!(error instanceof ApiError)) throw error;
        await api('POST', `/projects/${id}/protected_branches`, protection);
        steps.push({
            step: 'Ветка main',
            status: 'manual',
            note: 'защищена без утверждения code owners — это GitLab Premium; нарушения ловит policy-check:main',
        });
    }

    // 4. Настройки MR.
    await api('PUT', `/projects/${id}`, {
        only_allow_merge_if_pipeline_succeeds: true,
        remove_source_branch_after_merge: true,
        default_branch: 'main',
    });
    steps.push({
        step: 'Настройки MR',
        status: 'done',
        note: 'мёрдж только после зелёного пайплайна, ветка удаляется',
    });

    // 5. Метки policy-check.
    for (const [name, color] of [['needs-review', '#e08a0b']] as const) {
        try {
            await api('POST', `/projects/${id}/labels`, {
                name,
                color,
                description: 'policy-check: нужно утверждение',
            });
            steps.push({ step: `Метка ${name}`, status: 'done', note: 'создана' });
        } catch (error) {
            if (!(error instanceof ApiError) || error.status !== 409) throw error;
            steps.push({ step: `Метка ${name}`, status: 'skipped', note: 'уже есть' });
        }
    }

    // 6. Токен бота для policy-check.
    let bot = options.botToken ?? null;
    if (!bot) {
        try {
            const created = (await api('POST', `/projects/${id}/access_tokens`, {
                name: 'pixo-policy-bot',
                scopes: ['api', 'write_repository'],
                access_level: 40,
                expires_at: addDays(options.today, 364),
            })) as { token: string };
            bot = created.token;
            steps.push({
                step: 'Токен бота',
                status: 'done',
                note: 'токен проекта pixo-policy-bot на год',
            });
        } catch (error) {
            if (!(error instanceof ApiError)) throw error;
            steps.push({
                step: 'Токен бота',
                status: 'manual',
                note: 'токены проекта недоступны на тарифе — создайте токен бота (api, write_repository) и запустите с --bot-token',
            });
        }
    } else steps.push({ step: 'Токен бота', status: 'done', note: 'передан в --bot-token' });
    if (bot) {
        const variable = { key: 'PIXO_BOT_TOKEN', value: bot, masked: true, protected: true };
        try {
            await api('POST', `/projects/${id}/variables`, variable);
        } catch (error) {
            if (!(error instanceof ApiError) || (error.status !== 400 && error.status !== 409))
                throw error;
            await api('PUT', `/projects/${id}/variables/PIXO_BOT_TOKEN`, variable);
        }
        steps.push({
            step: 'Переменная PIXO_BOT_TOKEN',
            status: 'done',
            note: 'masked, protected',
        });
    }

    // 7. Админы — Maintainer в проекте (права на хостинге по таблице ролей).
    for (const login of options.admins) {
        const users = (await api('GET', `/users?username=${encodeURIComponent(login)}`)) as {
            id: number;
        }[];
        const user = users[0];
        if (!user) {
            steps.push({
                step: `Участник ${login}`,
                status: 'manual',
                note: 'нет такого пользователя в GitLab',
            });
            continue;
        }
        try {
            await api('POST', `/projects/${id}/members`, { user_id: user.id, access_level: 40 });
            steps.push({ step: `Участник ${login}`, status: 'done', note: 'Maintainer' });
        } catch (error) {
            if (!(error instanceof ApiError) || error.status !== 409) throw error;
            steps.push({ step: `Участник ${login}`, status: 'skipped', note: 'уже в проекте' });
        }
    }
    return steps;
}
