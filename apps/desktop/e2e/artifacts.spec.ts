import { expect, type Page, test } from '@playwright/test';

// P-38 (M7): песочница артефактов. Критерий — e2e безопасности: тестовый артефакт пытается
// сделать fetch, прочитать parent.document и запросить незаявленную сущность — отказ во всех трёх.

function tree(page: Page) {
    return page.getByRole('tree', { name: 'Файлы пространства' });
}

async function openCheck(page: Page) {
    await page.goto('/?sandbox-check=1');
    await tree(page).getByText('Проверка песочницы', { exact: true }).click();
    const figure = page.getByRole('figure', { name: 'Артефакт: Проверка песочницы' });
    await expect(figure).toBeVisible();
    return { figure, frame: page.frameLocator('iframe[title="Проверка песочницы"]') };
}

test('безопасность: fetch, parent.document и незаявленная сущность — отказ', async ({ page }) => {
    const requests: string[] = [];
    page.on('request', (request) => requests.push(request.url()));
    const { figure, frame } = await openCheck(page);
    await expect(figure.locator('iframe')).toHaveAttribute('sandbox', 'allow-scripts');

    await expect(frame.locator('#fetch')).toHaveText(/^blocked: /);
    await expect(frame.locator('#parent')).toHaveText(/^blocked: SecurityError/);
    await expect(frame.locator('#top')).toHaveText(/^blocked: SecurityError/);
    await expect(frame.locator('#undeclared')).toHaveText(
        'denied: Сущность sprints не заявлена в artifact-meta.data',
    );
    await expect(frame.locator('#storage')).toHaveText(/^blocked: /);
    await expect(frame.locator('#cookie')).toHaveText(/^blocked: /);
    // Заявленная сущность — только чтение задач: в демо в работе TASK-0142, TASK-0158, TASK-0161.
    await expect(frame.locator('#declared')).toHaveText('rows: TASK-0142,TASK-0158,TASK-0161');
    // Запрос наружу до сети не дошёл.
    expect(requests.some((url) => url.includes('example.com'))).toBe(false);
});

test('сохранение состояния — только после подтверждения человека', async ({ page }) => {
    const { frame } = await openCheck(page);
    await expect(frame.locator('#state')).toHaveText('null');
    const read = () =>
        page.evaluate(() => window.__pixoWorkspace?.read('docs/sandbox-check.artifact.html'));

    await frame.getByRole('button', { name: 'Сохранить состояние' }).click();
    const dialog = page.getByRole('dialog', { name: 'Сохранить состояние «Проверка песочницы»?' });
    await expect(dialog).toContainText('"clicks": 1');
    await dialog.getByRole('button', { name: 'Не сохранять' }).click();
    await expect(frame.locator('#saved')).toHaveText('false');
    expect(await read()).not.toContain('artifact-state');

    await frame.getByRole('button', { name: 'Сохранить состояние' }).click();
    await dialog.getByRole('button', { name: 'Сохранить' }).click();
    await expect(dialog).toBeHidden();
    await expect(async () => expect(await read()).toContain('id="artifact-state"')).toPass();
    // Рамка перезагрузилась с новым файлом — артефакт видит сохранённое состояние.
    await expect(frame.locator('#state')).toHaveText('{"clicks":1}');
});

test('встраивание в документ: калькулятор работает в песочнице, «Исходник» — HTML', async ({
    page,
}) => {
    await page.goto('/');
    await tree(page).getByText('Выплаты', { exact: true }).click();
    await tree(page).getByText('Расчёт комиссии', { exact: true }).click();
    const figure = page.getByRole('figure', { name: 'Артефакт: Калькулятор выплаты' });
    await expect(figure).toContainText('v1');
    await expect(figure).toContainText('без сети · данные только на чтение');
    const frame = page.frameLocator('iframe[title="Калькулятор выплаты"]');
    await frame.locator('#amount').fill('100000');
    await expect(frame.locator('#payout')).toHaveText('87 000 ₽');
    await figure.getByRole('button', { name: 'Открыть на весь экран' }).click();
    await expect(
        page.getByRole('dialog', { name: 'Калькулятор выплаты' }).locator('iframe'),
    ).toBeVisible();
});

test('артефакт не по схеме не запускается', async ({ page }) => {
    await page.goto('/?sandbox-check=1');
    await page.evaluate(() =>
        window.__pixoWorkspace?.write(
            'docs/sandbox-check.artifact.html',
            '<html><head><script src="https://evil.example/x.js"></script></head><body></body></html>',
        ),
    );
    await tree(page).getByText('Проверка песочницы', { exact: true }).click();
    await expect(page.getByRole('alert')).toContainText('Внешние скрипты <script src> запрещены');
    await expect(page.locator('iframe')).toHaveCount(0);
});

test('файл артефакта из «Показать всё»: песочница и «Исходник»', async ({ page }) => {
    await page.goto('/');
    await page.getByRole('button', { name: 'Показать всё' }).click();
    await tree(page).getByText('Выплаты', { exact: true }).click();
    await tree(page).getByText('payout-calculator.artifact.html', { exact: true }).click();
    await expect(page.getByRole('figure', { name: 'Артефакт: Калькулятор выплаты' })).toBeVisible();
    await page.getByRole('button', { name: 'Исходник' }).click();
    await expect(page.getByText('"kind": "calculator"')).toBeVisible();
    await page.getByRole('button', { name: 'Артефакт' }).click();
    await expect(page.getByRole('figure', { name: 'Артефакт: Калькулятор выплаты' })).toBeVisible();
});
