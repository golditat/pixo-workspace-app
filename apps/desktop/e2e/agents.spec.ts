import { expect, type Page, test } from '@playwright/test';

// P-33: запуск агента пространства на задаче. Веб-сборка проигрывает записанные вызовы через
// настоящие инструменты workspace-mcp поверх workspace-demo; черновик — в окне предложений.

function tree(page: Page) {
    return page.getByRole('tree', { name: 'Файлы пространства' });
}

async function openTask(page: Page, query = '') {
    await page.goto(`/${query}`);
    await tree(page).getByText('tasks', { exact: true }).click();
    await tree(page).getByText('TASK-0147 · Таймер автоприёмки акта').click();
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Таймер автоприёмки акта');
}

function writes(page: Page): Promise<number> {
    return page.evaluate(() =>
        [...(window.__pixoWorkspace?.writes.values() ?? [])].reduce((a, b) => a + b, 0),
    );
}

async function runTriage(page: Page) {
    await page.getByRole('button', { name: 'Агент', exact: true }).click();
    await page.getByRole('button', { name: 'Агент триажа' }).click();
    return page.getByRole('dialog', { name: 'Предложения: Агент триажа' });
}

test('агент триажа: предложения с объяснениями; «Отменить» — без записи', async ({ page }) => {
    await openTask(page);
    const before = await writes(page);
    const dialog = await runTriage(page);
    await expect(dialog).toBeVisible();
    await expect(dialog.getByText(/^Демо-запуск: 3 изменения на TASK-0147/)).toBeVisible();

    const task = dialog.getByRole('region', { name: 'tasks/TASK-0147.md' });
    await expect(task.locator('.proposals__entry')).toHaveCount(2);
    await expect(task.locator('.proposals__entry').first()).toContainText('можно');
    await expect(task.locator('.proposals__entry').first()).toContainText('добавляю тег «акт»');
    await expect(task.locator('.proposals__entry').nth(1)).toContainText('на утверждение');
    await expect(task.locator('.proposals__line--add')).toContainText([
        'epic: EPIC-008',
        'tags: [безопасная-сделка, акт]',
    ]);
    await expect(dialog.getByRole('region', { name: /^comments\/TASK-0147\// })).toContainText(
        'новый файл',
    );

    await dialog.getByRole('button', { name: 'Отменить' }).click();
    await expect(dialog).toBeHidden();
    expect(await writes(page)).toBe(before);
    expect(
        await page.evaluate(() => window.__pixoWorkspace?.read('tasks/TASK-0147.md')),
    ).not.toContain('акт]');
});

test('«Применить» записывает черновик в рабочую копию', async ({ page }) => {
    await openTask(page);
    const dialog = await runTriage(page);
    await dialog.getByRole('button', { name: 'Применить' }).click();
    await expect(dialog).toBeHidden();
    await expect(page.getByText('Агент триажа: изменения применены (2 файла)')).toBeVisible();
    const text = await page.evaluate(() => window.__pixoWorkspace?.read('tasks/TASK-0147.md'));
    expect(text).toContain('tags: [безопасная-сделка, акт]');
    expect(text).toContain('epic: EPIC-008');
    // Комментарий агента — в ленте задачи.
    await expect(page.getByText('Проверил дубли: похожих открытых задач нет.')).toBeVisible();
});

test('ошибка агента — уведомление, окна нет', async ({ page }) => {
    await openTask(page, '?launch=fail');
    await page.getByRole('button', { name: 'Агент', exact: true }).click();
    await page.getByRole('button', { name: 'Агент триажа' }).click();
    await expect(
        page.getByText('Агент триажа (Claude Code): Агент завершился с ошибкой: демо'),
    ).toBeVisible();
    await expect(page.getByRole('dialog')).toHaveCount(0);
});
