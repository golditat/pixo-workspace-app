import { expect, type Page, test } from '@playwright/test';
import * as XLSX from 'xlsx';

// E-06: загрузка Word/Excel — конвертация в Markdown при импорте. Веб-сборка, «диск» в памяти.

function read(page: Page, path: string) {
    return page.evaluate((p) => window.__pixoWorkspace?.read(p) ?? null, path);
}

test('Excel импортируется документом с таблицей и открывается', async ({ page }) => {
    const book = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(
        book,
        XLSX.utils.aoa_to_sheet([
            ['Месяц', 'Сумма'],
            ['Октябрь', '100'],
            ['Ноябрь', '200'],
        ]),
        'Выплаты',
    );
    const bytes = XLSX.write(book, { bookType: 'xlsx', type: 'buffer' }) as Buffer;
    await page.goto('/');
    await page.getByRole('button', { name: 'Создать документ' }).click();
    const dialog = page.getByRole('dialog', { name: 'Создать' });
    await dialog.getByText('Загрузить Word или Excel').setInputFiles({
        name: 'vyplaty-2026.xlsx',
        mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        buffer: bytes,
    });
    // Название подставилось из имени файла.
    await expect(dialog.getByLabel('Название')).toHaveValue('vyplaty 2026');
    await dialog.getByRole('button', { name: 'Создать' }).click();
    await expect(dialog).toBeHidden();
    // Документ создан в docs и открыт.
    const text = await read(page, 'docs/vyplaty-2026.md');
    expect(text).toContain('title: vyplaty 2026');
    expect(text).toContain('## Выплаты');
    expect(text).toContain('| Октябрь | 100 |');
    await expect(page.locator('.cm-content')).toContainText('Октябрь');
    await expect(page.getByText('vyplaty-2026.xlsx импортирован')).toBeVisible();
});

test('неизвестный формат — внятное сообщение, файл не создан', async ({ page }) => {
    await page.goto('/');
    await page.getByRole('button', { name: 'Создать документ' }).click();
    const dialog = page.getByRole('dialog', { name: 'Создать' });
    await dialog
        .getByText('Загрузить Word или Excel')
        .setInputFiles({
            name: 'док.pdf',
            mimeType: 'application/pdf',
            buffer: Buffer.from('%PDF'),
        });
    await dialog.getByRole('button', { name: 'Создать' }).click();
    await expect(page.getByText('Поддерживаются файлы Word (.docx) и Excel (.xlsx)')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();
    expect(await read(page, 'docs/doc.md')).toBeNull();
});
