import { expect, type Page, test } from '@playwright/test';

// E-05: экспорт из шапки документа. Веб-сборка: файл скачивается браузером.

async function openCommission(page: Page) {
    await page.goto('/');
    const tree = page.getByRole('tree', { name: 'Файлы пространства' });
    await tree.getByText('Выплаты', { exact: true }).click();
    await tree.getByText('Расчёт комиссии').click();
    await expect(page.locator('.cm-content')).toBeVisible();
}

test('меню «Скачать»: три формата', async ({ page }) => {
    await openCommission(page);
    await page.getByRole('button', { name: 'Скачать' }).click();
    const menu = page.locator('.document-view__export-menu');
    await expect(menu.getByText('PDF — печать')).toBeVisible();
    await expect(menu.getByText('Word (.docx)')).toBeVisible();
    await expect(menu.getByText('Excel (.xlsx)')).toBeVisible();
});

test('Word и Excel скачиваются с правильными именами', async ({ page }) => {
    await openCommission(page);
    await page.getByRole('button', { name: 'Скачать' }).click();

    const [docx] = await Promise.all([
        page.waitForEvent('download'),
        page.getByRole('button', { name: 'Word (.docx)' }).click(),
    ]);
    expect(docx.suggestedFilename()).toBe('commission.docx');

    await page.getByRole('button', { name: 'Скачать' }).click();
    const [xlsx] = await Promise.all([
        page.waitForEvent('download'),
        page.getByRole('button', { name: 'Excel (.xlsx)' }).click(),
    ]);
    expect(xlsx.suggestedFilename()).toBe('commission.xlsx');
});

test('PDF вызывает печать движка просмотра', async ({ page }) => {
    await openCommission(page);
    await page.evaluate(() => {
        window.__pixoPrintCalled = false;
        window.print = () => {
            window.__pixoPrintCalled = true;
        };
    });
    await page.getByRole('button', { name: 'Скачать' }).click();
    await page.getByRole('button', { name: 'PDF — печать' }).click();
    expect(await page.evaluate(() => window.__pixoPrintCalled)).toBe(true);
});
