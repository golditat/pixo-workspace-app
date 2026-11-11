import { expect, type Page, test } from '@playwright/test';

// Экран 7 «Участники и доступ» на fixtures/workspace-demo и демо-хостинге (участники как на макете).
// Веб-сборка работает от имени margarita-p (админ).

async function open(page: Page): Promise<void> {
    await page.goto('/');
    await page.getByRole('button', { name: 'Настройки пространства' }).click();
    await expect(page.getByRole('heading', { level: 1, name: 'Участники и доступ' })).toBeVisible();
}

function row(page: Page, login: string) {
    return page.getByRole('row').filter({ hasText: `@${login}` });
}

function read(page: Page, path: string) {
    return page.evaluate((file) => window.__pixoWorkspace?.read(file), path);
}

test('экран 7 как на макете: защита, участники, роли, утверждение, разделы', async ({ page }) => {
    await open(page);
    await expect(
        page
            .getByRole('navigation', { name: 'Разделы настроек' })
            .getByRole('button', { name: 'Участники и доступ' }),
    ).toHaveAttribute('aria-current', 'page');
    const cards = page.getByRole('list', { name: 'Защита пространства' }).getByRole('listitem');
    await expect(cards).toHaveText([
        /Ветка main защищена/,
        /policy-check обязателен.*на каждый MR и push/,
        /CODEOWNERS настроен.*служебные файлы — через админа/,
        /1 участник без роли.*есть в GitLab, нет в access.yml/,
    ]);
    await expect(page.getByRole('heading', { name: 'Участники · 6' })).toBeVisible();
    const logins = page.locator('.access__table tbody tr').locator('.access__who');
    await expect(logins).toHaveText([
        /margarita-p/,
        /ivan-petrov/,
        /maria-smirnova/,
        /alexey-k/,
        /olga-design/,
        /dmitry-ops/,
    ]);
    await expect(row(page, 'margarita-p')).toContainText('Админ');
    await expect(row(page, 'margarita-p')).toContainText('finance');
    await expect(row(page, 'margarita-p')).toContainText('owner');
    await expect(row(page, 'margarita-p')).toContainText('сейчас');
    await expect(row(page, 'ivan-petrov')).toContainText('10 минут назад');
    await expect(row(page, 'olga-design')).toContainText('Приглашена · ждёт утверждения MR !330');
    await expect(row(page, 'olga-design')).toContainText('Наблюдатель');
    await expect(row(page, 'dmitry-ops')).toContainText(
        'Пока роли нет, policy-check отклоняет все его изменения',
    );

    const matrix = page.locator('.access__matrix');
    await expect(matrix.getByRole('row', { name: /Править документы/ })).toContainText('кроме ADR');
    await expect(matrix.getByRole('row', { name: /Назначать исполнителя/ })).toContainText('себя');
    await expect(matrix.getByRole('row', { name: /Роли и агенты/ })).toContainText(
        /утверждает\s*предлагает/,
    );

    const aside = page.getByRole('complementary', { name: 'Утверждения и разделы' });
    await expect(aside).toContainText('Ждёт вашего утверждения');
    await expect(aside).toContainText('MR !330 · Ольга → «Наблюдатель»');
    await expect(aside).toContainText('Предложил ivan-petrov · access.yml');
    await expect(aside).toContainText('pixo-workspace-finance · 2 участника · скрыт от ИИ');

    await page.getByRole('radio', { name: 'Без роли · 1' }).click();
    await expect(page.locator('.access__table tbody tr')).toHaveCount(1);
    await page.getByRole('radio', { name: 'Админы и лиды' }).click();
    await expect(page.locator('.access__table tbody tr')).toHaveCount(2);
});

test('критерий: смена роли открывает MR в access.yml', async ({ page }) => {
    await open(page);
    await row(page, 'alexey-k').getByRole('button', { name: 'Разработчик' }).click();
    await row(page, 'alexey-k').getByRole('button', { name: 'Лид' }).click();
    await expect(
        page.getByText(/Смена роли отправлена на утверждение: https:\/\/gitlab\.example\//),
    ).toBeVisible();
    const proposal = await page.evaluate(() => window.__pixoProposals?.[0]);
    expect(proposal?.branch).toMatch(/^access\/margarita-p\/\d{8}-\d{6}$/);
    expect(proposal?.title).toBe('access: alexey-k → lead');
    expect(proposal?.files.map(([path]) => path)).toEqual(['access.yml']);
    const before = ((await read(page, 'access.yml')) ?? '').split('\n');
    const after = (proposal?.files[0]?.[1] ?? '').split('\n');
    expect(before.filter((line, i) => line !== after[i])).toEqual([
        '  alexey-k:       { role: developer }',
    ]);
    expect(after).toContain('  alexey-k:       { role: lead }');
    // В рабочей копии — как было: роль меняется только после утверждения MR.
    expect(await read(page, 'access.yml')).toContain('alexey-k:       { role: developer }');
    await expect(row(page, 'alexey-k')).toContainText('Роль → «Лид» · ждёт утверждения MR !1');
});

test('утвердить MR смены роли — access.yml обновлён, утверждение ушло', async ({ page }) => {
    await open(page);
    await page.getByRole('button', { name: 'Утвердить' }).click();
    await expect(page.getByText('Ждёт вашего утверждения')).toHaveCount(0);
    expect(await read(page, 'access.yml')).toContain('  olga-design:    { role: observer }\n');
    await expect(row(page, 'olga-design')).not.toContainText('ждёт утверждения');
});

test('назначить роль участнику без роли и пригласить нового', async ({ page }) => {
    await open(page);
    await row(page, 'dmitry-ops').getByRole('button', { name: 'Назначить роль' }).click();
    await row(page, 'dmitry-ops').getByRole('button', { name: 'Разработчик' }).click();
    await expect(row(page, 'dmitry-ops')).toContainText('Приглашена · ждёт утверждения MR !1');
    expect(await page.evaluate(() => window.__pixoProposals?.[0]?.title)).toBe(
        'access: dmitry-ops → developer',
    );

    await page.getByRole('button', { name: 'Пригласить участника' }).click();
    const dialog = page.getByRole('dialog', { name: 'Пригласить участника' });
    await dialog.getByRole('textbox', { name: 'Логин в GitLab' }).fill('@sveta-qa');
    await dialog.getByRole('radio', { name: 'Наблюдатель' }).check();
    await dialog.getByRole('button', { name: 'Пригласить' }).click();
    await expect(page.getByText(/sveta-qa приглашён, роль — на утверждении/)).toBeVisible();
    await expect(row(page, 'sveta-qa')).toContainText('Приглашена · ждёт утверждения MR !2');
    expect(await page.evaluate(() => window.__pixoProposals?.[1]?.title)).toBe(
        'access: sveta-qa → observer',
    );
});

test('«Изменить» правила ролей открывает access.yml', async ({ page }) => {
    await open(page);
    await page.getByRole('button', { name: 'Изменить' }).click();
    await expect(page.getByRole('navigation', { name: 'Путь к документу' })).toContainText(
        'access.yml',
    );
    await expect(page.locator('.cm-content')).toContainText('members:');
});

test('наблюдатель не предлагает изменения доступа', async ({ page }) => {
    await page.goto('/');
    await expect(page.getByRole('tree', { name: 'Файлы пространства' })).toBeVisible();
    await page.evaluate(async () => {
        const port = window.__pixoWorkspace;
        const text = (await port?.read('access.yml')) ?? '';
        await port?.write(
            'access.yml',
            text.replace('margarita-p:    { role: admin }', 'margarita-p:    { role: observer }'),
        );
    });
    await page.getByRole('button', { name: 'Настройки пространства' }).click();
    await expect(page.getByRole('button', { name: 'Пригласить участника' })).toBeDisabled();
    await row(page, 'alexey-k').getByRole('button', { name: 'Разработчик' }).click();
    await expect(row(page, 'alexey-k').getByRole('button', { name: 'Лид' })).toBeDisabled();
    await expect(page.getByText('Ждёт утверждения админа')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Утвердить' })).toHaveCount(0);
});
