import { expect, type Page, test } from '@playwright/test';

// P-15 на fixtures/workspace-demo: ответы, правка и удаление комментариев, упоминания, уведомления.
// Веб-сборка работает от имени margarita-p (администратор в access.yml).

test.use({ timezoneId: 'Europe/Moscow' });

function tree(page: Page) {
    return page.getByRole('tree', { name: 'Файлы пространства' });
}

async function openTask(page: Page, label = 'TASK-0142 · Выплаты исполнителям через СБП') {
    await page.goto('/');
    await tree(page).getByText('tasks', { exact: true }).click();
    await tree(page).getByText(label).click();
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
}

function feed(page: Page) {
    return page.getByRole('list', { name: 'Лента активности' });
}

function event(page: Page, text: string) {
    return feed(page).locator('.task-view__event').filter({ hasText: text });
}

function read(page: Page, path: string) {
    return page.evaluate((file) => window.__pixoWorkspace?.read(file), path);
}

async function commentFiles(page: Page, dir: string): Promise<string[]> {
    return page.evaluate(async (prefix) => {
        const snapshot = (await window.__pixoWorkspace?.snapshot()) ?? [];
        return snapshot.map((e) => e.path).filter((p) => p.startsWith(prefix));
    }, dir);
}

test('@ подсказывает участников, упоминание выделено в ленте', async ({ page }) => {
    await openTask(page);
    const field = page.getByRole('combobox', { name: 'Комментарий' });
    await field.click();
    await field.pressSequentially('Посмотри @iv');
    const options = page.getByRole('listbox', { name: 'Участники' });
    await expect(options.getByRole('option')).toHaveText([/ivan-petrov/]);
    await page.keyboard.press('Enter');
    await expect(field).toHaveValue('Посмотри @ivan-petrov ');
    await field.pressSequentially('и [[комис');
    await page
        .getByRole('listbox', { name: 'Документы и задачи' })
        .getByRole('option', { name: /Расчёт комиссии/ })
        .click();
    await expect(field).toHaveValue('Посмотри @ivan-petrov и [[commission]]');
    await page.keyboard.press('ControlOrMeta+Enter');
    const mine = event(page, 'Посмотри');
    await expect(mine.locator('.rich-text__mention')).toHaveText('@ivan-petrov');
    await expect(mine.locator('.rich-text__link')).toHaveText('Расчёт комиссии');
});

test('ответ — отдельный файл с reply_to и подписью «в ответ»', async ({ page }) => {
    await openTask(page);
    const maria = event(page, 'Для повторов предлагаю').first();
    await maria.getByRole('button', { name: 'Ответить' }).click();
    const field = page.getByRole('combobox', { name: 'Ответ maria-smirnova' });
    await field.fill('Согласна, берём');
    await field.press('ControlOrMeta+Enter');
    const reply = event(page, 'Согласна, берём');
    await expect(reply).toContainText('в ответ maria-smirnova');
    const files = await commentFiles(page, 'comments/TASK-0142/');
    const created = files.find((f) => f.endsWith('-margarita-p.md')) ?? '';
    expect(await read(page, created)).toContain('reply_to: 20261028T134000Z-maria-smirnova');
});

test('правка и удаление: свой комментарий — автор, чужой — администратор', async ({ page }) => {
    await openTask(page);
    // margarita-p — администратор: может править и чужие комментарии, в том числе агента.
    const agent = event(page, 'Агент статусов');
    await expect(agent.getByRole('button', { name: 'Изменить' })).toBeVisible();

    const path = 'comments/TASK-0142/20261029T080500Z-ivan-petrov.md';
    const ivan = event(page, 'беру интервалы оттуда');
    await ivan.getByRole('button', { name: 'Изменить' }).click();
    const edit = page.getByRole('combobox', { name: 'Изменить комментарий' });
    await edit.fill('@maria-smirnova согласен, беру интервалы из ADR.');
    await page.getByRole('button', { name: 'Сохранить' }).click();
    await expect(event(page, 'беру интервалы из ADR')).toContainText('изменён');
    const text = (await read(page, path)) ?? '';
    expect(text).toMatch(
        /^---\nauthor: ivan-petrov\ncreated: 2026-10-29T08:05:00Z\nedited: .+Z\nreply_to: /,
    );

    await event(page, 'беру интервалы из ADR').getByRole('button', { name: 'Удалить' }).click();
    await page
        .getByRole('group', { name: 'Удалить комментарий?' })
        .getByRole('button', { name: 'Удалить' })
        .click();
    await expect(event(page, 'беру интервалы из ADR')).toHaveCount(0);
    expect(await read(page, path)).toBeNull();
});

test('без прав администратора чужой комментарий не изменить', async ({ page }) => {
    await openTask(page);
    // Роль margarita-p понижена до разработчика; любая правка перечитывает access.yml.
    await page.evaluate(async () => {
        const port = window.__pixoWorkspace;
        const access = (await port?.read('access.yml')) ?? '';
        await port?.write(
            'access.yml',
            access.replace(
                'margarita-p:    { role: admin }',
                'margarita-p:    { role: developer }',
            ),
        );
    });
    await page.getByRole('checkbox', { name: 'Исполнитель получает уведомление и чек' }).check();
    const ivan = event(page, 'беру интервалы оттуда');
    await expect(ivan.getByRole('button', { name: 'Ответить' })).toBeVisible();
    await expect(ivan.getByRole('button', { name: 'Изменить' })).toHaveCount(0);
    await expect(
        event(page, 'Агент статусов').getByRole('button', { name: 'Удалить' }),
    ).toHaveCount(0);
    // Свой — можно.
    await page.getByRole('combobox', { name: 'Комментарий' }).fill('Мой комментарий');
    await page.getByRole('button', { name: 'Отправить комментарий' }).click();
    await expect(
        event(page, 'Мой комментарий').getByRole('button', { name: 'Изменить' }),
    ).toBeVisible();
});

test('уведомления: назначение и упоминание, переход и «прочитано»', async ({ page }) => {
    await page.goto('/');
    const bell = page.getByRole('button', { name: /^Уведомления, непрочитанных: 4$/ });
    await expect(bell).toBeVisible();
    await bell.click();
    const panel = page.getByRole('region', { name: 'Уведомления' });
    const mention = panel.getByRole('button', { name: /ivan-petrov упомянул вас в комментарии/ });
    await expect(mention).toContainText('TASK-0144 · Шаблон ADR в templates');
    await expect(panel.getByRole('button', { name: /назначил вас исполнителем/ })).toHaveCount(3);
    await mention.click();
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Шаблон ADR в templates');
    await expect(event(page, 'посмотри, пожалуйста').locator('.rich-text__mention')).toHaveText(
        '@margarita-p',
    );
    await expect(page.getByRole('button', { name: 'Уведомления, непрочитанных: 3' })).toBeVisible();

    // «Прочитано» хранится локально и переживает перезапуск.
    await page.reload();
    await page.getByRole('button', { name: 'Уведомления, непрочитанных: 3' }).click();
    await page.getByRole('button', { name: 'Прочитать все' }).click();
    await expect(page.getByRole('button', { name: 'Уведомления', exact: true })).toBeVisible();
    await page.reload();
    await expect(page.getByRole('button', { name: 'Уведомления', exact: true })).toBeVisible();
});

test('свой комментарий с упоминанием себя уведомления не даёт', async ({ page }) => {
    await openTask(page);
    await page.getByRole('combobox', { name: 'Комментарий' }).fill('@margarita-p напоминание себе');
    await page.getByRole('button', { name: 'Отправить комментарий' }).click();
    await expect(event(page, 'напоминание себе')).toBeVisible();
    // Синхронизация разбирает новые коммиты — своё не считается.
    await page.getByRole('button', { name: /Синхронизировать/ }).click();
    await expect(page.getByText(/Синхронизировано/)).toBeVisible();
    await expect(page.getByRole('button', { name: 'Уведомления, непрочитанных: 4' })).toBeVisible();
});

test('панель документа сворачивается и разворачивается', async ({ page }) => {
    await page.goto('/');
    const tree = page.getByRole('tree', { name: 'Файлы пространства' });
    await tree.getByText('Выплаты', { exact: true }).click();
    await tree.getByText('СБП — спецификация').click();
    await expect(page.getByRole('complementary', { name: 'Связи документа' })).toBeVisible();

    await page.getByRole('button', { name: 'Свернуть панель' }).click();
    await expect(page.getByRole('complementary', { name: 'Связи документа' })).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Развернуть историю и связи' })).toBeVisible();

    await page.getByRole('button', { name: 'Развернуть историю и связи' }).click();
    await expect(page.getByRole('complementary', { name: 'Связи документа' })).toBeVisible();
});
