import { expect, type Page, test } from '@playwright/test';

// Экран 1 на fixtures/workspace-demo: документ, правая панель, история, схемы и графики.

function tree(page: Page) {
    return page.getByRole('tree', { name: 'Файлы пространства' });
}

function panel(page: Page) {
    return page.getByRole('complementary', { name: 'Связи документа' });
}

async function openSpec(page: Page): Promise<void> {
    await tree(page).getByText('Выплаты', { exact: true }).click();
    await tree(page).getByText('СБП — спецификация', { exact: true }).click();
    await expect(page.locator('.cm-content')).toBeVisible();
}

test.beforeEach(async ({ page }) => {
    await page.goto('/');
    await expect(tree(page)).toBeVisible();
});

test('экран 1: правая панель как на макете', async ({ page }) => {
    await openSpec(page);
    const side = panel(page);
    await expect(side.getByRole('heading', { name: 'Связанные задачи' })).toBeVisible();
    // Те же задачи и статусы, что на макете.
    for (const [id, status] of [
        ['TASK-0139', 'На ревью'],
        ['TASK-0142', 'В работе'],
        ['TASK-0147', 'К работе'],
    ] as const) {
        const card = side.locator('.doc-panel__task').filter({ hasText: id });
        await expect(card).toContainText(status);
    }
    await expect(side.getByRole('heading', { name: /Обратные ссылки · \d+/ })).toBeVisible();
    for (const label of [
        'Расчёт комиссии',
        'Реквизиты исполнителей',
        'ADR-007 · Провайдер выплат',
        'Спринт 2026-S22',
    ]) {
        await expect(side.getByRole('button', { name: label })).toBeVisible();
    }
    await expect(side.getByRole('heading', { name: 'История' })).toBeVisible();
    await expect(side.getByText('Пространство Pixo: демо-данные')).toBeVisible();

    // Карточка задачи и обратная ссылка открываются.
    await side.locator('.doc-panel__task').filter({ hasText: 'TASK-0147' }).click();
    await expect(page.getByRole('navigation', { name: 'Путь к документу' })).toHaveText(
        /Таймер автоприёмки акта/,
    );
});

test('схема Mermaid отрисована в просмотре, исходник — при курсоре внутри', async ({ page }) => {
    await openSpec(page);
    await expect(page.locator('.cm-mermaid svg')).toBeVisible({ timeout: 15_000 });
    await expect(page.locator('.cm-mermaid')).toContainText('Выплата через СБП');
    await page.getByRole('radio', { name: 'Markdown' }).click();
    await expect(page.locator('.cm-mermaid')).toHaveCount(0);
    await expect(page.getByRole('textbox', { name: 'Текст документа' })).toContainText(
        '```mermaid',
    );
});

test('график из таблицы: столбцы, легенда, подсказка', async ({ page }) => {
    await tree(page).getByText('Выплаты', { exact: true }).click();
    await tree(page).getByText('Расчёт комиссии', { exact: true }).click();
    const chart = page.locator('.cm-chart');
    await expect(chart).toBeVisible();
    await expect(chart.locator('.cm-chart__title')).toHaveText('Выплата исполнителю по ставке');
    await expect(chart.locator('.cm-chart__legend-item')).toHaveText([
        'С подпиской, 13 %',
        'Без подписки, 15 %',
    ]);
    await expect(chart.locator('path')).toHaveCount(6);
    await expect(chart.locator('path').first().locator('title')).toHaveText(
        /50 000 ₽ — С подпиской, 13 %: 43\s500/,
    );
});

test('история: правка → сравнение с прежней версией → вернуть', async ({ page }) => {
    await openSpec(page);
    const editor = page.getByRole('textbox', { name: 'Текст документа' });
    await editor.click();
    await page.keyboard.press('ControlOrMeta+End');
    await page.keyboard.type('\nНовый абзац для проверки истории.');
    const side = panel(page);
    await expect(side.getByText('Правка в приложении')).toBeVisible();

    const original = side
        .locator('.doc-panel__entry')
        .filter({ hasText: 'Пространство Pixo: демо-данные' });
    await original.hover();
    await original.getByRole('button', { name: 'Сравнить' }).click();
    const dialog = page.getByRole('dialog', { name: /Сравнение с версией/ });
    await expect(dialog.locator('.compare__line--add')).toContainText(
        'Новый абзац для проверки истории.',
    );
    await dialog.getByRole('button', { name: 'Вернуть эту версию' }).click();
    await expect(dialog).toBeHidden();
    await expect(editor).not.toContainText('Новый абзац для проверки истории.');
    const text = await page.evaluate(() =>
        window.__pixoWorkspace?.read('docs/payouts/sbp-spec.md'),
    );
    expect(text).not.toContain('Новый абзац');
});
