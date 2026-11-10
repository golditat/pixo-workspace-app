import { expect, type Page, test } from '@playwright/test';

// P-37: кодовые репозитории в карточке задачи. Веб-сборка — DemoCode: ветка и MR !318 у TASK-0142;
// `?code=mine` — смёржен MR !77 у TASK-0144 (исполнитель — я): правило статусов.

function tree(page: Page) {
    return page.getByRole('tree', { name: 'Файлы пространства' });
}

async function openTask(page: Page, name: string, query = '') {
    await page.goto(`/${query}`);
    await tree(page).getByText('tasks', { exact: true }).click();
    await tree(page).getByText(name).click();
}

test('карточка: плашка MR, событие кода в ленте, «Создать ветку»', async ({ page, context }) => {
    await context.grantPermissions(['clipboard-read', 'clipboard-write']);
    await openTask(page, 'TASK-0142 · Выплаты исполнителям через СБП');
    const chip = page.getByRole('link', { name: 'MR !318 · открыт' });
    await expect(chip).toHaveAttribute(
        'href',
        'https://gitlab.example/pixo/pixo-backend/-/merge_requests/318',
    );
    const feed = page.getByRole('list', { name: 'Лента активности' });
    await expect(
        feed.getByRole('link', {
            name: 'открыл MR !318 в pixo-backend: «TASK-0142: выплаты через СБП»',
        }),
    ).toBeVisible();
    await expect(
        feed.getByText('создал ветку feature/TASK-0142-sbp-payouts в pixo-backend'),
    ).toBeVisible();
    await page.getByRole('button', { name: 'Создать ветку' }).click();
    const command = 'git checkout -b feature/TASK-0142-vyplaty-ispolnitelyam-cherez-sbp';
    await expect(page.getByText(`Скопировано: ${command}`)).toBeVisible();
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(command);
});

test('доска: значок MR на карточке задачи', async ({ page }) => {
    await page.goto('/');
    await page.getByRole('button', { name: 'Задачи', exact: true }).click();
    await expect(page.getByTitle('MR !318 · открыт')).toContainText('!318');
});

test('правило статусов: мой MR смёржен — задача в «Готово» коммитом правила', async ({ page }) => {
    await page.goto('/?code=mine');
    await expect(
        page.getByText('TASK-0144: статус «Готово» — MR !77 в pixo-frontend смёржен (правило git)'),
    ).toBeVisible();
    expect(await page.evaluate(() => window.__pixoWorkspace?.read('tasks/TASK-0144.md'))).toContain(
        'status: done',
    );
    // Задачи других (TASK-0142 с открытым MR) правило не трогает.
    expect(await page.evaluate(() => window.__pixoWorkspace?.read('tasks/TASK-0142.md'))).toContain(
        'status: in-progress',
    );
});

test('?code=off — кода нет, кнопка ветки остаётся', async ({ page }) => {
    await openTask(page, 'TASK-0142 · Выплаты исполнителям через СБП', '?code=off');
    await expect(page.getByRole('link', { name: /^MR !/ })).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Создать ветку' })).toBeVisible();
});
