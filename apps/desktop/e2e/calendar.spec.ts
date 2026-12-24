import { expect, test } from '@playwright/test';

// Календарь доступности команды: свои окна редактируешь, чужие — видишь,
// панель «Окно для созвона» показывает общие окна всех участников.
// Данные — fixtures/workspace-demo: ivan-petrov 09:00–12:00, maria-smirnova
// 10:00–14:00 и alexey-k 10:00–11:30 каждый день; margarita-p (вы) — пустая сетка.

test.beforeEach(async ({ page }) => {
    await page.goto('/');
    await page.getByRole('button', { name: 'Календарь' }).click();
    await expect(page.getByRole('heading', { name: 'Свободное время команды' })).toBeVisible();
});

test('сетка недели: зелёные окна участников и пустая своя строка', async ({ page }) => {
    const rows = page.locator('[data-test="member-row"]');
    await expect(rows.filter({ hasText: '(вы)' })).toContainText('margarita-p');
    await expect(rows.filter({ hasText: 'ivan-petrov' })).toContainText('09:00–12:00');
    await expect(rows.filter({ hasText: 'maria-smirnova' })).toContainText('10:00–14:00');
});

test('своя ячейка: клик открывает диалог, окно сохраняется чипом', async ({ page }) => {
    // Своя строка — первая; будущая дата редактируется.
    const row = page.locator('[data-test="member-row"]').filter({ hasText: '(вы)' });
    await row.locator('button[aria-label^="Изменить окна на"]:not([disabled])').nth(1).click();

    const dialog = page.getByRole('dialog', { name: /Свободное время на \d{4}-\d{2}-\d{2}/ });
    await expect(dialog).toBeVisible();
    await expect(dialog.getByText('Свободных окон нет')).toBeVisible();

    await dialog.getByLabel('Начало').fill('09:00');
    await dialog.getByLabel('Конец').fill('11:00');
    await dialog.getByRole('button', { name: 'Добавить окно' }).click();
    await expect(dialog.getByText('09:00–11:00')).toBeVisible();

    await dialog.getByRole('button', { name: 'Сохранить' }).click();
    await expect(dialog).toHaveCount(0);
    await expect(row.getByText('09:00–11:00').first()).toBeVisible();
});

test('окно для созвона: общие окна всех участников', async ({ page }) => {
    // Пока мой график пуст, пересечение всех четырёх участников отсутствует.
    await expect(page.getByText(/Общие зелёные окна всех участников \(4 чел.\)/)).toBeVisible();
    await expect(page.locator('[data-test="common-slots"]')).toHaveCount(0);
    await expect(page.getByText('Общего окна нет').first()).toBeVisible();

    // Заполняю свой график на сегодня: 10:00–11:00 — общий слот у всех четверых.
    const row = page.locator('[data-test="member-row"]').filter({ hasText: '(вы)' });
    await row.locator('button[aria-label^="Изменить окна на"]:not([disabled])').first().click();
    const dialog = page.getByRole('dialog');
    await dialog.getByLabel('Начало').fill('10:00');
    await dialog.getByLabel('Конец').fill('11:00');
    await dialog.getByRole('button', { name: 'Добавить окно' }).click();
    await dialog.getByRole('button', { name: 'Сохранить' }).click();

    await expect(page.locator('[data-test="common-slots"]').getByText('10:00–11:00')).toBeVisible();
});

test('переключение недель и длительность созвона', async ({ page }) => {
    // Слот в 2 часа не влезает в пересечение 10:00–11:30 ∩ 09:00–12:00 ∩ 10:00–14:00
    // (полтора часа) — общих окон и не было: мой график ещё пуст.
    await page.getByRole('button', { name: 'Следующая неделя' }).click();
    await page.getByLabel('Длительность').selectOption('120');
    await expect(page.getByText('Общего окна нет').first()).toBeVisible();
});
