import { expect, type Page, test } from '@playwright/test';

// Редактор на fixtures/workspace-demo (веб-сборка: «диск» — демо-хранилище в памяти).

function tree(page: Page) {
    return page.getByRole('tree', { name: 'Файлы пространства' });
}

async function open(page: Page, ...labels: string[]): Promise<void> {
    for (const label of labels) await tree(page).getByText(label, { exact: true }).click();
    await expect(page.locator('.cm-content')).toBeVisible();
}

function editor(page: Page) {
    return page.getByRole('textbox', { name: 'Текст документа' });
}

/** Сколько раз приложение записало файлы на «диск». */
function writes(page: Page): Promise<Record<string, number>> {
    return page.evaluate(() => Object.fromEntries(window.__pixoWorkspace?.writes ?? []));
}

async function read(page: Page, path: string): Promise<string | null> {
    return page.evaluate((p) => window.__pixoWorkspace?.read(p) ?? null, path);
}

test.beforeEach(async ({ page }) => {
    await page.goto('/');
    await expect(tree(page)).toBeVisible();
});

test('критерий: файл, не тронутый человеком, не меняется при открытии', async ({ page }) => {
    await open(page, 'Выплаты', 'СБП — спецификация');
    const radio = page.getByRole('radiogroup', { name: 'Режим документа' });
    await radio.getByRole('radio', { name: 'Markdown' }).click();
    await radio.getByRole('radio', { name: 'Просмотр' }).click();
    await open(page, 'Расчёт комиссии', 'Словарь терминов');
    await tree(page).getByText('tasks', { exact: true }).click();
    await tree(page).getByText('TASK-0142 · Выплаты исполнителям через СБП').click();
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    // Карточка задачи и её исходник тоже ничего не пишут.
    await page.getByRole('button', { name: 'Markdown' }).click();
    await expect(page.locator('.cm-content')).toBeVisible();
    // Дольше автосохранения (500 мс).
    await page.waitForTimeout(800);
    expect(await writes(page)).toEqual({});
});

test('«Просмотр»: свойства свёрнуты, ссылки без скобок, битая ссылка подсвечена, таблица', async ({
    page,
}) => {
    await open(page, 'Выплаты', 'СБП — спецификация');
    await expect(page.locator('.cm-frontmatter')).toHaveText('Свойства документа · 5');
    await expect(page.locator('.cm-wikilink').filter({ hasText: 'TASK-0142' })).toBeVisible();
    await expect(page.locator('.cm-table')).toContainText('142 000 ₽');
    await expect(page.locator('.cm-task-checkbox')).toHaveCount(3);
    await expect(page.getByText('СПЕЦИФИКАЦИЯ', { exact: true })).toBeVisible();
    await page.getByRole('radio', { name: 'Markdown' }).click();
    await expect(editor(page)).toContainText('[[TASK-0142]]');
    await expect(page.locator('.cm-frontmatter')).toHaveCount(0);
});

test('правка сохраняется через 500 мс, один раз', async ({ page }) => {
    await open(page, 'Словарь терминов');
    await editor(page).click();
    await page.keyboard.press('ControlOrMeta+End');
    await page.keyboard.type('\nДобавлено вручную.');
    await expect.poll(() => writes(page)).toEqual({ 'docs/glossary.md': 1 });
    expect(await read(page, 'docs/glossary.md')).toContain('Добавлено вручную.');
});

test('галочка в просмотре — правка файла', async ({ page }) => {
    await open(page, 'Выплаты', 'СБП — спецификация');
    await page.locator('.cm-task-checkbox').nth(1).click();
    await expect
        .poll(() => read(page, 'docs/payouts/sbp-spec.md'))
        .toContain('- [x] Лимит одной выплаты');
});

test('клик по ссылке открывает документ', async ({ page }) => {
    await open(page, 'Выплаты', 'Расчёт комиссии');
    await page.locator('.cm-wikilink').filter({ hasText: 'sbp-spec' }).first().click();
    await expect(page.getByRole('navigation', { name: 'Путь к документу' })).toHaveText(
        /СБП — спецификация/,
    );
});

test('автодополнение: [[ — документы и задачи, @ — участники, / — команды', async ({ page }) => {
    await open(page, 'Словарь терминов');
    await editor(page).click();
    await page.keyboard.press('ControlOrMeta+End');

    await page.keyboard.type('\nСм. [[сбп');
    const list = page.getByRole('listbox');
    await list.getByText('СБП — спецификация').click();
    await page.getByRole('radio', { name: 'Markdown' }).click();
    await expect(editor(page)).toContainText('См. [[sbp-spec]]');

    await page.keyboard.type(' спросить @iva');
    await list.getByText('@ivan-petrov').click();
    await expect(editor(page)).toContainText('спросить @ivan-petrov');

    await page.keyboard.press('Enter');
    await page.keyboard.type('/чек');
    await list.getByText('Чек-лист').click();
    await page.keyboard.type('Новый пункт');
    await expect(editor(page)).toContainText('- [ ] Новый пункт');
});

test('задача из выделения: черновик и ссылка вместо текста', async ({ page }) => {
    await open(page, 'Словарь терминов');
    await page.getByRole('radio', { name: 'Markdown' }).click();
    await editor(page).click();
    await page.keyboard.press('ControlOrMeta+End');
    await page.keyboard.type('\nПовторять выплату при ошибке банка');
    await page.keyboard.press('Shift+Home');
    await page.keyboard.type('/задач');
    await page.getByRole('listbox').getByText('Создать задачу из выделения').click();
    await expect(editor(page)).toContainText(/\[\[draft:[0-9A-Z]{26}\]\]/);
    await tree(page).getByText('tasks', { exact: true }).click();
    await tree(page).getByText('Черновики').click();
    await expect(tree(page).getByText('Новая · Повторять выплату при ошибке банка')).toBeVisible();
});

test('переименование документа переписывает ссылки на него', async ({ page }) => {
    await open(page, 'Выплаты', 'СБП — спецификация');
    await tree(page).getByText('СБП — спецификация').click();
    await tree(page).getByText('СБП — спецификация').press('F2');
    const dialog = page.getByRole('dialog', { name: 'Переименовать документ' });
    await dialog.getByLabel('Название').fill('Выплаты по СБП');
    await dialog.getByRole('button', { name: 'Переименовать' }).click();
    await expect(page.getByText(/Ссылки обновлены: \d+ в \d+ файл/)).toBeVisible();

    await open(page, 'Расчёт комиссии');
    const link = page.locator('.cm-wikilink').filter({ hasText: 'vyplaty-po-sbp' }).first();
    await expect(link).not.toHaveClass(/cm-wikilink--broken/);
    await link.click();
    await expect(page.getByRole('navigation', { name: 'Путь к документу' })).toHaveText(
        /Выплаты по СБП/,
    );
    expect(await read(page, 'docs/payouts/commission.md')).toContain('[[vyplaty-po-sbp]]');
    expect(await read(page, 'tasks/TASK-0142.md')).toContain('[[vyplaty-po-sbp]]');
});

test('табличный редактор (E-04): правка ячейки и строка — автосохранение на «диск»', async ({
    page,
}) => {
    await tree(page).getByText('Выплаты', { exact: true }).click();
    await tree(page).getByText('Расчёт комиссии').click();
    await expect(page.locator('.cm-table')).toBeVisible();
    const before = await read(page, 'docs/payouts/commission.md');
    expect(before).toContain('| 142 000 ₽ | 123 540 ₽ | 120 700 ₽ |');

    // Клик по ячейке → ввод → Enter → автосохранение.
    await page.locator('.cm-table td').nth(3).dblclick();
    const input = page.locator('.cm-table__input');
    await input.fill('130 000 ₽');
    await input.press('Enter');
    await expect(page.locator('.cm-table td').nth(3)).toHaveText('130 000 ₽');
    await expect
        .poll(() => read(page, 'docs/payouts/commission.md'), { timeout: 5_000 })
        .toContain('| 130 000 ₽ | 123 540 ₽ | 120 700 ₽ |');

    // «+ строка» и удаление строки.
    await page.locator('.cm-table__add').first().click();
    await expect
        .poll(() => read(page, 'docs/payouts/commission.md'), { timeout: 5_000 })
        .toContain('|  |  |  |');
    await page.locator('.cm-table__remove').last().click();
    await expect
        .poll(() => read(page, 'docs/payouts/commission.md'), { timeout: 5_000 })
        .not.toContain('|  |  |  |');
    // Пайпы соседних строк не пострадали.
    expect(await read(page, 'docs/payouts/commission.md')).toContain(
        '| 300 000 ₽ | 261 000 ₽ | 255 000 ₽ |',
    );
});
