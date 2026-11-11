import { join } from 'node:path';

import { expect, type Page, test } from '@playwright/test';

// Импорт из Jira (M8) на fixtures/workspace-demo и выдуманной выгрузке fixtures/import/jira-pixo.csv.

const CSV = join(import.meta.dirname, '..', '..', '..', 'fixtures', 'import', 'jira-pixo.csv');

test.use({ timezoneId: 'Europe/Moscow' });

async function openWizard(page: Page) {
    await page.goto('/');
    await page.getByRole('button', { name: 'Задачи', exact: true }).click();
    await page.getByRole('button', { name: 'Импорт из Jira' }).click();
    const dialog = page.getByRole('dialog', { name: /Импорт из Jira/ });
    await dialog.getByLabel('CSV-выгрузка из Jira').setInputFiles(CSV);
    await expect(dialog).toHaveAccessibleName('Импорт из Jira: сопоставление');
    return dialog;
}

test('мастер: подсказки сопоставления, предпросмотр, один MR', async ({ page }) => {
    const dialog = await openWizard(page);
    await expect(dialog.getByRole('combobox', { name: 'Название' })).toHaveValue('Summary');
    await expect(dialog.getByRole('combobox', { name: 'Ключ (→ external_id)' })).toHaveValue(
        'Issue key',
    );
    await expect(dialog.getByRole('combobox', { name: 'Алексей Кузнецов' })).toHaveValue(
        'alexey-k',
    );
    await expect(dialog.getByRole('combobox', { name: 'In Review' })).toHaveValue('in-review');
    await expect(dialog.getByRole('combobox', { name: 'PIXO Sprint 22' })).toHaveValue('2026-S22');

    await dialog.getByRole('button', { name: 'Предпросмотр' }).click();
    await expect(dialog).toContainText(
        'Будет создано 12 задач (TASK-0165 … TASK-0176) и 3 комментария — одной веткой и MR.',
    );
    await expect(dialog.getByRole('table').locator('tbody tr')).toHaveCount(12);
    await expect(dialog.getByRole('row', { name: /PIXO-102/ })).toContainText('Выплата через СБП');
    await expect(dialog).toContainText('название длиннее 160 символов');

    await dialog.getByRole('button', { name: 'Открыть MR' }).click();
    await expect(dialog).toHaveAccessibleName('Импорт из Jira: готово');
    await expect(dialog.getByRole('link')).toHaveAttribute(
        'href',
        'https://gitlab.example/pixo/workspace/-/merge_requests/1',
    );
    const proposal = await page.evaluate(() => window.__pixoProposals?.[0]);
    expect(proposal?.branch).toMatch(/^import\/margarita-p\/\d{8}-\d{6}$/);
    expect(proposal?.title).toBe('Импорт из Jira: 12 задач');
    expect(proposal?.message).toMatch(/^tasks: import 12 from jira\n\nWorkspace-Client: desktop\//);
    expect(proposal?.files).toHaveLength(15);
    const task = proposal?.files.find(([path]) => path === 'tasks/TASK-0166.md')?.[1] ?? '';
    expect(task).toContain('external_id: PIXO-102');
    expect(task).toContain('created: 2026-10-03T06:14:00Z');
    // В рабочую копию ничего не записано — всё уходит через MR.
    const writes = await page.evaluate(() =>
        Object.fromEntries(window.__pixoWorkspace?.writes ?? []),
    );
    expect(writes).toEqual({});
});

test('сопоставление меняет результат: статус и человек', async ({ page }) => {
    const dialog = await openWizard(page);
    await dialog.getByRole('combobox', { name: 'Backlog' }).selectOption('todo');
    await dialog.getByRole('combobox', { name: 'Иван Петров' }).selectOption('');
    await dialog.getByRole('button', { name: 'Предпросмотр' }).click();
    const row = dialog.getByRole('row', { name: /PIXO-108/ });
    await expect(row).toContainText('К работе');
    await expect(dialog.getByRole('row', { name: /PIXO-102/ })).toContainText('—');
    await expect(dialog).toContainText('исполнитель «Иван Петров» без логина');
    await dialog.getByRole('button', { name: 'Назад' }).click();
    await expect(dialog.getByRole('combobox', { name: 'Backlog' })).toHaveValue('todo');
});

test('пустой файл — понятная ошибка', async ({ page }) => {
    await page.goto('/');
    await page.getByRole('button', { name: 'Задачи', exact: true }).click();
    await page.getByRole('button', { name: 'Импорт из Jira' }).click();
    const dialog = page.getByRole('dialog', { name: /Импорт из Jira/ });
    await dialog.getByLabel('CSV-выгрузка из Jira').setInputFiles({
        name: 'empty.csv',
        mimeType: 'text/csv',
        buffer: Buffer.from('Summary,Issue key\n'),
    });
    await expect(dialog).toContainText('В файле нет строк с задачами');
});
