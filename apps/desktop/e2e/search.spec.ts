import { expect, type Page, test } from '@playwright/test';

// Поиск Ctrl K (M5) на fixtures/workspace-demo: названия, содержимое по группам, морфология,
// фильтры, переход по результату, обновление индекса после правки.

function box(page: Page) {
    return page.getByRole('combobox', { name: 'Поиск' });
}

function results(page: Page) {
    return page.getByRole('listbox', { name: 'Результаты поиска' });
}

test.beforeEach(async ({ page }) => {
    await page.goto('/');
    await expect(page.getByRole('tree', { name: 'Файлы пространства' })).toBeVisible();
});

test('Ctrl K: сначала названия, затем содержимое по группам; морфология', async ({ page }) => {
    await page.keyboard.press('ControlOrMeta+k');
    await expect(box(page)).toBeFocused();
    await box(page).fill('выплатами');
    const list = results(page);
    await expect(list).toBeVisible();
    await expect(list.getByRole('group', { name: 'По названию' })).toContainText('Выплаты');
    const docs = list.getByRole('group', { name: 'Документы' });
    await expect(docs).toBeVisible();
    await expect(docs.locator('mark').first()).toHaveText(/^[Вв]ыплат/);
    await expect(list.getByRole('group', { name: 'Задачи' })).toBeVisible();
});

test('номер задачи и переход стрелками и Enter', async ({ page }) => {
    await box(page).click();
    await box(page).fill('TASK-0142');
    await expect(results(page).getByRole('option').first()).toContainText(
        'TASK-0142 · Выплаты исполнителям через СБП',
    );
    await expect(box(page)).toHaveAttribute('aria-activedescendant', /option-0$/);
    await page.keyboard.press('Enter');
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(
        'Выплаты исполнителям через СБП',
    );
    await expect(box(page)).toHaveValue('');
});

test('фильтры как в списке задач и ошибка фильтра', async ({ page }) => {
    await box(page).click();
    await box(page).fill('assignee:@me');
    const titles = results(page).getByRole('group', { name: 'По названию' }).getByRole('option');
    await expect(titles).toHaveCount(3);
    await expect(titles.first()).toContainText('TASK-0131');
    await box(page).fill('statu:todo сбп');
    await expect(results(page)).toContainText('Неизвестное поле «statu»');
    await page.keyboard.press('Escape');
    await expect(box(page)).toHaveValue('');
});

test('индекс обновляется после правки документа', async ({ page }) => {
    const tree = page.getByRole('tree', { name: 'Файлы пространства' });
    await tree.getByText('Словарь терминов', { exact: true }).click();
    const editor = page.getByRole('textbox', { name: 'Текст документа' });
    await editor.click();
    await page.keyboard.press('ControlOrMeta+End');
    await page.keyboard.type('\nКвазичастица — новое слово в словаре.');
    await box(page).click();
    await box(page).fill('квазичастицы');
    const hit = results(page).getByRole('group', { name: 'Документы' }).getByRole('option');
    await expect(hit).toContainText('Словарь терминов');
    await expect(hit.locator('mark')).toHaveText('Квазичастица');
    await box(page).fill('несуществующееслово');
    await expect(results(page)).toContainText('Ничего не нашлось');
});
