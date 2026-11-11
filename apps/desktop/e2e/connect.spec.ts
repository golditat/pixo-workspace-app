import { expect, type Page, test } from '@playwright/test';

// Первый запуск (M1, п. 1) в оболочке Tauri: мост Tauri подменён в браузере — проверяем экран
// подключения: вход токеном, выбор проекта, папка, клон, запоминание пространства.

async function fakeTauri(page: Page): Promise<void> {
    await page.addInitScript(() => {
        type Call = { cmd: string; args: Record<string, unknown> };
        const calls: Call[] = JSON.parse(sessionStorage.getItem('calls') ?? '[]') as Call[];
        const respond = (cmd: string, args: Record<string, unknown>): unknown => {
            switch (cmd) {
                case 'auth_oauth_available':
                    return false;
                case 'auth_token':
                    if (args.token !== 'glpat-test')
                        // Tauri отдаёт ошибку команды объектом { kind, message }, не Error.
                        // eslint-disable-next-line @typescript-eslint/only-throw-error
                        throw { kind: 'http', message: 'Хостинг ответил ошибкой: 401 /user' };
                    return { login: 'margarita-p', name: 'Маргарита П.', email: 'm@pixo.example' };
                case 'hosting_projects':
                    return [
                        {
                            path: 'pixo_pro/knowledge',
                            name: 'knowledge',
                            url: 'https://gitlab.com/pixo_pro/knowledge.git',
                        },
                        {
                            path: 'pixo_pro/backend',
                            name: 'backend',
                            url: 'https://gitlab.com/pixo_pro/backend.git',
                        },
                    ].filter((p) =>
                        p.path.includes(typeof args.search === 'string' ? args.search : ''),
                    );
                case 'plugin:path|resolve_directory':
                    return '/Users/test/Library/Application Support/pro.pixo.workspace';
                case 'plugin:path|join':
                    return (args.paths as string[]).join('/');
                case 'repo_clone':
                case 'repo_status':
                    return { changed: 0, ahead: 0, behind: 0 };
                case 'repo_snapshot':
                    return [{ path: 'docs/index.md', head: '---\ntitle: Документы\n---\n' }];
                case 'repo_read_many':
                case 'repo_commits_since':
                case 'repo_changes':
                    return cmd === 'repo_read_many' ? {} : [];
                default:
                    return null;
            }
        };
        const w = window as unknown as Record<string, unknown>;
        w.isTauri = true;
        w.__TAURI_INTERNALS__ = {
            transformCallback: () => 0,
            invoke: (cmd: string, args: Record<string, unknown> = {}) => {
                calls.push({ cmd, args });
                sessionStorage.setItem('calls', JSON.stringify(calls));
                try {
                    return Promise.resolve(respond(cmd, args));
                } catch (error) {
                    // eslint-disable-next-line @typescript-eslint/prefer-promise-reject-errors
                    return Promise.reject(error);
                }
            },
        };
    });
}

function calls(page: Page) {
    return page.evaluate(
        () =>
            JSON.parse(sessionStorage.getItem('calls') ?? '[]') as {
                cmd: string;
                args: Record<string, unknown>;
            }[],
    );
}

test('первый запуск: вход токеном → проект → клон → пространство подключено', async ({ page }) => {
    await fakeTauri(page);
    await page.goto('/');
    await expect(page.getByRole('heading', { name: 'Подключите пространство' })).toBeVisible();
    // OAuth-приложения нет — только токен; ссылка ведёт на выпуск токена с нужными правами.
    await expect(page.getByRole('button', { name: 'Войти через GitLab' })).toHaveCount(0);
    await expect(page.getByRole('link', { name: 'Выпустить токен в GitLab' })).toHaveAttribute(
        'href',
        'https://gitlab.com/-/user_settings/personal_access_tokens?name=Pixo%20Workspace&scopes=api,write_repository',
    );

    const token = page.getByLabel('Токен доступа');
    await token.fill('неверный');
    await page.getByRole('button', { name: 'Войти токеном' }).click();
    await expect(page.getByText('Хостинг ответил ошибкой: 401 /user')).toBeVisible();
    await token.fill('glpat-test');
    await page.getByRole('button', { name: 'Войти токеном' }).click();

    await expect(page.getByText('Вы вошли как Маргарита П. (@margarita-p).')).toBeVisible();
    await page.getByLabel('Найти проект').fill('know');
    await expect(page.getByRole('radio')).toHaveCount(1);
    await page.getByRole('radio', { name: 'pixo_pro/knowledge' }).check();
    await expect(page.getByLabel('Папка на этом компьютере')).toHaveValue(
        '/Users/test/Library/Application Support/pro.pixo.workspace/workspaces/knowledge',
    );
    await page.getByRole('button', { name: 'Подключить' }).click();

    // После клона приложение перезапускается уже с пространством.
    await expect(page.getByRole('tree', { name: 'Файлы пространства' })).toBeVisible();
    const config = await page.evaluate(
        () => JSON.parse(localStorage.getItem('pixo.workspace') ?? 'null') as unknown,
    );
    expect(config).toEqual({
        path: '/Users/test/Library/Application Support/pro.pixo.workspace/workspaces/knowledge',
        host: { kind: 'gitlab' },
        author: { name: 'Маргарита П.', email: 'm@pixo.example' },
        login: 'margarita-p',
    });
    const all = await calls(page);
    expect(all.find((c) => c.cmd === 'repo_clone')?.args).toMatchObject({
        url: 'https://gitlab.com/pixo_pro/knowledge.git',
        host: { kind: 'gitlab' },
    });
    // Токен уходит только в команду входа и больше нигде не появляется.
    expect(
        all.filter((c) => JSON.stringify(c.args).includes('glpat-test')).map((c) => c.cmd),
    ).toEqual(['auth_token']);
    expect(JSON.stringify(await page.evaluate(() => ({ ...localStorage })))).not.toContain(
        'glpat-test',
    );
});

test('свой GitLab: адрес уходит в команды', async ({ page }) => {
    await fakeTauri(page);
    await page.goto('/');
    await page.getByLabel('Адрес GitLab').fill('https://gitlab.pixo.example/');
    await page.getByLabel('Токен доступа').fill('glpat-test');
    await page.getByRole('button', { name: 'Войти токеном' }).click();
    await expect(page.getByText('Вы вошли как')).toBeVisible();
    const login = (await calls(page)).find((c) => c.cmd === 'auth_token');
    expect(login?.args.host).toEqual({ kind: 'gitlab', baseUrl: 'https://gitlab.pixo.example' });
});
