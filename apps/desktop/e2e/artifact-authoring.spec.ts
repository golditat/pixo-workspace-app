import { expect, type Page, test } from '@playwright/test';

// P-39 (M7, экран 4): артефакты словами через локального агента (веб-сборка — DemoAgent).

function tree(page: Page) {
    return page.getByRole('tree', { name: 'Файлы пространства' });
}

function read(page: Page, path: string) {
    return page.evaluate((p) => window.__pixoWorkspace?.read(p), path);
}

async function openCommission(page: Page, query = '') {
    await page.goto(`/${query}`);
    await tree(page).getByText('Выплаты', { exact: true }).click();
    await tree(page).getByText('Расчёт комиссии', { exact: true }).click();
}

async function slashArtifact(page: Page) {
    await page.getByRole('radio', { name: 'Markdown' }).click();
    await page.locator('.cm-content').click();
    await page.keyboard.press('ControlOrMeta+End');
    await page.keyboard.type('\n/артеф');
    await page.getByRole('listbox').getByText('Создать артефакт').click();
    return page.getByRole('dialog', { name: 'Новый артефакт' });
}

test('/артефакт: запрос → превью в песочнице → «Вставить» — файл и встраивание', async ({
    page,
}) => {
    await openCommission(page);
    const dialog = await slashArtifact(page);
    await dialog.getByLabel('Что сделать').fill('График задач по статусам');
    await dialog.getByRole('button', { name: 'Создать' }).click();
    await expect(dialog.getByRole('status')).toContainText(
        'Демо: график «График задач по статусам»',
    );
    const preview = dialog.getByRole('figure', { name: 'Артефакт: График задач по статусам' });
    await expect(preview).toContainText('черновик');
    // Превью — тоже песочница с мостом: задачи пришли.
    await expect(
        page.frameLocator('iframe[title="График задач по статусам"]').locator('#chart li').first(),
    ).toBeVisible();
    const job = await page.evaluate(
        () =>
            (globalThis as { __pixoAgent?: { lastJob: { purpose: string; prompt: string } } })
                .__pixoAgent?.lastJob,
    );
    expect(job?.purpose).toBe('artifact');
    expect(job?.prompt).toMatch(/--primary: [^;]+;/);
    expect(await read(page, 'docs/payouts/grafik-zadach-po-statusam.artifact.html')).toBeNull();

    await dialog.getByRole('button', { name: 'Вставить' }).click();
    await expect(dialog).toBeHidden();
    await expect(
        page.getByText('Артефакт вставлен: docs/payouts/grafik-zadach-po-statusam.artifact.html'),
    ).toBeVisible();
    expect(await read(page, 'docs/payouts/grafik-zadach-po-statusam.artifact.html')).toContain(
        '"prompt": [\n    "График задач по статусам"\n  ]',
    );
    await expect(async () =>
        expect(await read(page, 'docs/payouts/commission.md')).toContain(
            '![[grafik-zadach-po-statusam.artifact]]',
        ),
    ).toPass();
    await page.getByRole('radio', { name: 'Просмотр' }).click();
    await page.locator('.cm-content').press('ControlOrMeta+Home');
    await expect(
        page.getByRole('figure', { name: 'Артефакт: График задач по статусам' }),
    ).toBeVisible();
});

test('ответ не по схеме — автоматический повтор с текстом ошибки', async ({ page }) => {
    await openCommission(page, '?artifact=bad');
    const dialog = await slashArtifact(page);
    await dialog.getByLabel('Что сделать').fill('График');
    await dialog.getByRole('button', { name: 'Создать' }).click();
    await expect(dialog.getByRole('status')).toContainText(
        'Агент исправил ответ после проверки (попыток: 2).',
    );
    const job = await page.evaluate(
        () =>
            (globalThis as { __pixoAgent?: { lastJob: { prompt: string } } }).__pixoAgent?.lastJob,
    );
    expect(job?.prompt).toContain(
        'Прошлый ответ не прошёл проверку: Внешние скрипты <script src> запрещены',
    );
});

test('правка словами: было / стало, версия коммитом, «Вернуть»', async ({ page }) => {
    await openCommission(page);
    const before = await read(page, 'docs/payouts/payout-calculator.artifact.html');
    const figure = page.getByRole('figure', { name: 'Артефакт: Калькулятор выплаты' });
    await figure.getByRole('button', { name: 'Изменить словами' }).click();
    const panel = page.getByRole('complementary', { name: 'Панель артефакта' });
    await expect(panel).toContainText('Калькулятор выплаты · v1');
    await expect(panel.getByRole('list', { name: 'Запросы к артефакту' })).toContainText(
        'Добавь переключатель «с подпиской / без подписки»',
    );
    await panel.getByLabel('Что поменять').fill('Добавь строку с налогом 6 %');
    await panel.getByRole('button', { name: 'Применить изменение' }).click();

    const compare = page.getByRole('dialog', { name: 'Было / стало · Калькулятор выплаты' });
    await expect(compare.getByRole('region', { name: 'Было' }).getByRole('figure')).toBeVisible();
    await expect(compare.getByRole('region', { name: 'Стало' }).getByRole('figure')).toBeVisible();
    // Пока не сохранили — файл прежний.
    expect(await read(page, 'docs/payouts/payout-calculator.artifact.html')).toBe(before);
    await compare.getByRole('button', { name: 'Сохранить версию' }).click();
    await expect(page.getByText('Версия v2 сохранена: Добавь строку с налогом 6 %')).toBeVisible();
    const after = await read(page, 'docs/payouts/payout-calculator.artifact.html');
    expect(after).toContain('Правка: Добавь строку с налогом 6 %');
    expect(after).toContain('"Добавь строку с налогом 6 %"');
    await expect(panel).toContainText('Калькулятор выплаты · v2');
    await expect(panel.getByRole('status')).toContainText('Демо: добавила заметку');

    const versions = panel.getByRole('list', { name: 'Версии артефакта' });
    await expect(versions.getByRole('listitem')).toHaveCount(2);
    await expect(versions.getByRole('listitem').first()).toContainText('текущая');
    await versions.getByRole('button', { name: 'Вернуть' }).click();
    await expect(async () =>
        expect(await read(page, 'docs/payouts/payout-calculator.artifact.html')).toBe(before),
    ).toPass();
    await panel.getByRole('button', { name: 'Закрыть панель артефакта' }).click();
    await expect(page.getByRole('heading', { name: 'Связанные задачи' })).toBeVisible();
});
