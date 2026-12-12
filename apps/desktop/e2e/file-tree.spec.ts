import { expect, type Page, test } from '@playwright/test';

// Дерево строится по fixtures/workspace-demo (веб-сборка без Tauri).

function tree(page: Page) {
    return page.getByRole('tree', { name: 'Файлы пространства' });
}

function item(page: Page, name: string | RegExp) {
    return tree(page).getByRole('treeitem', { name }).first();
}

test.beforeEach(async ({ page }) => {
    await page.goto('/');
    await expect(tree(page)).toBeVisible();
});

test('экран 1: левая колонка как на макете', async ({ page }) => {
    const column = page.getByRole('complementary', { name: 'Файлы' });
    await expect(column.getByText('PIXO-WORKSPACE')).toBeVisible();
    await expect(column.getByText('main', { exact: true })).toBeVisible();
    await expect(column.getByRole('button', { name: 'Создать документ' })).toBeVisible();

    // Верхний уровень: docs раскрыта, tasks и sprints свёрнуты со счётчиками, templates.
    const roots = tree(page).locator(':scope > li > .tree-item__row');
    await expect(roots).toHaveText([/docs/, /tasks\s*16/, /sprints\s*4/, /templates/]);
    await expect(item(page, /^docs/)).toHaveAttribute('aria-expanded', 'true');
    await expect(item(page, /^tasks/)).toHaveAttribute('aria-expanded', 'false');

    // Папки docs — русскими подписями из index.md, файлы — заголовками.
    for (const label of [
        'Архитектура',
        'Безопасная сделка',
        'Выплаты',
        'Медиация',
        'ADR',
        'Словарь терминов',
    ]) {
        await expect(tree(page).getByText(label, { exact: true })).toBeVisible();
    }
    await tree(page).getByText('Выплаты', { exact: true }).click();
    for (const label of ['СБП — спецификация', 'Реквизиты исполнителей', 'Расчёт комиссии']) {
        await expect(tree(page).getByText(label, { exact: true })).toBeVisible();
    }
    await expect(tree(page).getByText('payout-calculator.artifact.html')).toHaveCount(0);

    // Открытый документ выделен, путь — в шапке; статус синхронизации — внизу колонки.
    await tree(page).getByText('СБП — спецификация', { exact: true }).click();
    await expect(item(page, 'СБП — спецификация')).toHaveAttribute('aria-selected', 'true');
    await expect(page.getByRole('navigation', { name: 'Путь к документу' })).toHaveText(
        /docs.*Выплаты.*СБП — спецификация/,
    );
    await expect(column.getByRole('status')).toHaveText('Ещё не синхронизировано');
    // Заголовок страницы — `#` из текста документа, как на макете.
    await expect(page.locator('.cm-heading-1')).toContainText('Выплаты исполнителям через СБП');
});

test('служебные файлы скрыты, кроме режима «Показать всё»', async ({ page }) => {
    await expect(tree(page).getByText('agents', { exact: true })).toHaveCount(0);
    await page.getByRole('button', { name: 'Показать всё' }).click();
    await expect(tree(page).getByText('agents', { exact: true })).toBeVisible();
    await expect(tree(page).getByText('workspace.yml', { exact: true })).toBeVisible();
    await page.getByRole('button', { name: 'Скрыть служебное' }).click();
    await expect(tree(page).getByText('agents', { exact: true })).toHaveCount(0);
});

test('задачи: «номер · название», черновик — «Новая»', async ({ page }) => {
    await tree(page).getByText('tasks', { exact: true }).click();
    await expect(tree(page).getByText('TASK-0142 · Выплаты исполнителям через СБП')).toBeVisible();
    await tree(page).getByText('Черновики').click();
    await expect(
        tree(page).getByText('Новая · Повторная отправка выплаты при ошибке банка'),
    ).toBeVisible();
});

test('создать документ из шаблона в открытой папке', async ({ page }) => {
    await tree(page).getByText('Выплаты', { exact: true }).click();
    await page.getByRole('button', { name: 'Создать документ' }).click();
    const dialog = page.getByRole('dialog', { name: 'Создать' });
    await expect(dialog.getByText('В папке «Выплаты»')).toBeVisible();
    await dialog.getByLabel('Название').fill('Лимиты выплат');
    await dialog.getByRole('button', { name: 'spec' }).click();
    await dialog.getByRole('button', { name: 'Создать' }).click();
    await expect(dialog).toBeHidden();
    await expect(item(page, 'Лимиты выплат')).toHaveAttribute('aria-selected', 'true');
    await expect(page.getByRole('navigation', { name: 'Путь к документу' })).toHaveText(
        /Выплаты.*Лимиты выплат/,
    );
});

test('создать документ из формы шаблона (E-03): протокол встречи', async ({ page }) => {
    // Дата создания — сегодняшняя (зависит от машины, как в спринтах).
    const today = new Date().toISOString().slice(0, 10);
    await tree(page).getByText('Выплаты', { exact: true }).click();
    await page.getByRole('button', { name: 'Создать документ' }).click();
    const dialog = page.getByRole('dialog', { name: 'Создать' });
    await dialog.getByRole('button', { name: 'Протокол встречи' }).click();
    await expect(dialog.getByText('Участники, решения и договорённости — с датой.')).toBeVisible();
    await dialog.getByLabel('Название').fill('Синк по выплатам 10 декабря');
    await dialog.getByLabel('Тема').fill('синк по выплатам');
    await dialog.getByLabel('Участники').fill('- Мария Смирнова\nИван Петров');
    await dialog.getByRole('button', { name: 'Создать' }).click();
    await expect(dialog).toBeHidden();
    await expect(item(page, 'Синк по выплатам 10 декабря')).toHaveAttribute(
        'aria-selected',
        'true',
    );
    const text = await page.evaluate(() =>
        window.__pixoWorkspace?.read('docs/payouts/sink-po-vyplatam-10-dekabrya.md'),
    );
    expect(text).toContain('type: minutes');
    expect(text).toContain(`created: ${today}`);
    expect(text).toContain('- Мария Смирнова\n- Иван Петров');
    expect(text).toContain('## Решили');
});

test('создать папку', async ({ page }) => {
    await page.getByRole('button', { name: 'Создать документ' }).click();
    const dialog = page.getByRole('dialog', { name: 'Создать' });
    await dialog.getByRole('radio', { name: 'Папка' }).click();
    await dialog.getByLabel('Название папки').fill('Возвраты');
    await dialog.getByRole('button', { name: 'Создать' }).click();
    await expect(tree(page).getByText('Возвраты', { exact: true })).toBeVisible();
});

test('переименовать с клавиатуры (F2)', async ({ page }) => {
    await tree(page).getByText('Словарь терминов').click();
    await page.keyboard.press('F2');
    const dialog = page.getByRole('dialog', { name: 'Переименовать документ' });
    await expect(dialog.getByLabel('Название')).toHaveValue('Словарь терминов');
    await dialog.getByLabel('Название').fill('Глоссарий');
    await dialog.getByRole('button', { name: 'Переименовать' }).click();
    await expect(item(page, 'Глоссарий')).toHaveAttribute('aria-selected', 'true');
    await expect(tree(page).getByText('Словарь терминов')).toHaveCount(0);
});

test('удалить: предупреждение о битых ссылках', async ({ page }) => {
    await tree(page).getByText('Выплаты', { exact: true }).click();
    await item(page, 'СБП — спецификация').hover();
    await page.getByRole('button', { name: 'Удалить «СБП — спецификация»' }).click();
    const dialog = page.getByRole('dialog', { name: 'Удалить документ?' });
    await expect(dialog).toContainText(/\d+ ссыл\S+ стан\S+ бит\S+/);
    await dialog.getByRole('button', { name: 'Удалить' }).click();
    await expect(tree(page).getByText('СБП — спецификация')).toHaveCount(0);
});

test('перенести перетаскиванием в другую папку', async ({ page }) => {
    await tree(page)
        .getByText('Словарь терминов')
        .dragTo(tree(page).getByText('ADR', { exact: true }));
    await expect(item(page, /^ADR/)).toHaveAttribute('aria-expanded', 'true');
    await expect(item(page, /^ADR/).getByText('Словарь терминов')).toBeVisible();
});

test('дерево сворачивается в узкую полосу и разворачивается обратно', async ({ page }) => {
    const column = page.getByRole('complementary', { name: 'Файлы' });
    await page
        .getByRole('button', { name: 'Свернуть дерево файлов' })
        .click();
    await expect(tree(page)).toHaveCount(0);
    await expect(column).toBeVisible();

    await page.getByRole('button', { name: 'Развернуть дерево файлов' }).click();
    await expect(tree(page)).toBeVisible();
});
