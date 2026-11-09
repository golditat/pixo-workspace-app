import { expect, type Page, test } from '@playwright/test';

// «Спросить» (M5) на fixtures/workspace-demo: ответ со сносками (демо-модель отвечает первыми
// предложениями двух лучших фрагментов), сноска открывает файл на нужной строке, ключ API.

function box(page: Page) {
    return page.getByRole('combobox', { name: 'Поиск' });
}

async function openAsk(page: Page, question: string): Promise<void> {
    await box(page).click();
    await box(page).fill(question);
    await page.getByRole('radio', { name: 'Спросить' }).click();
}

test('вопрос → ответ со сносками; сноска открывает документ на месте', async ({ page }) => {
    await page.goto('/');
    await expect(page.getByRole('tree', { name: 'Файлы пространства' })).toBeVisible();
    await openAsk(page, 'какая комиссия при выплате через СБП');
    await expect(page.getByText('Enter — ответ по 8 лучшим фрагментам')).toBeVisible();
    await box(page).press('Enter');
    const sources = page.getByRole('list', { name: 'Источники' });
    await expect(sources.getByRole('button')).toHaveCount(2);
    await expect(page.getByRole('button', { name: /^Источник 1:/ })).toBeVisible();
    await expect(page.getByText(/Ответ по \d фрагментам базы/)).toBeVisible();

    // В «модель» ушли фрагменты блоками search_result с путём и строкой, не больше 8.
    const sent = await page.evaluate(() => {
        const request = (
            window as unknown as {
                __pixoAsk: {
                    lastRequest: { messages: { content: { type: string; source?: string }[] }[] };
                };
            }
        ).__pixoAsk.lastRequest;
        return request.messages[0]!.content.filter((b) => b.type === 'search_result').map(
            (b) => b.source,
        );
    });
    expect(sent.length).toBeGreaterThan(0);
    expect(sent.length).toBeLessThanOrEqual(8);
    // Модель — `ai.model` из workspace.yml демо.
    const model = await page.evaluate(
        () =>
            (window as unknown as { __pixoAsk: { lastRequest: { model: string } } }).__pixoAsk
                .lastRequest.model,
    );
    expect(model).toBe('claude-sonnet-5-5');
    expect(sent.every((s) => /\.md#L\d+$/.test(s ?? ''))).toBe(true);

    const first = sources.getByRole('button').first();
    const title = (await first.locator('.ask__source-title').innerText()).split('·')[0]!.trim();
    await first.click();
    // Документ открыт, строка фрагмента подсвечена.
    const docSource = sent.find((s) => !s!.startsWith('tasks/'));
    if (docSource) {
        await expect(page.locator('.cm-reveal')).toHaveCount(1);
        await expect(page.locator('.cm-reveal')).toBeInViewport();
    }
    expect(title.length).toBeGreaterThan(0);
    await expect(page.locator('.search-box__panel')).toBeHidden();
});

test('ничего не нашлось — честный ответ без запроса к модели', async ({ page }) => {
    await page.goto('/');
    await openAsk(page, 'зыхщъ');
    await box(page).press('Enter');
    await expect(page.getByText('В базе знаний нет ответа на этот вопрос')).toBeVisible();
    const sent = await page.evaluate(
        () => (window as unknown as { __pixoAsk: { lastRequest: unknown } }).__pixoAsk.lastRequest,
    );
    expect(sent).toBeNull();
});

test('без ключа — форма ключа; неверный ключ — ошибка; Ctrl Enter спрашивает', async ({ page }) => {
    await page.goto('/?ask=nokey');
    await openAsk(page, 'как платим исполнителям');
    const key = page.getByLabel('Ключ Claude API');
    await expect(key).toBeVisible();
    await key.fill('неверный');
    await page.getByRole('button', { name: 'Сохранить ключ' }).click();
    await expect(page.getByText('Ключ Claude API не подошёл')).toBeVisible();
    await key.fill('sk-ant-test-0000');
    await page.getByRole('button', { name: 'Сохранить ключ' }).click();
    await expect(page.getByRole('button', { name: 'Спросить', exact: true })).toBeVisible();

    await page.getByRole('radio', { name: 'Найти' }).click();
    await box(page).press('ControlOrMeta+Enter');
    await expect(page.getByRole('radio', { name: 'Спросить' })).toBeChecked();
    await expect(page.getByRole('list', { name: 'Источники' })).toBeVisible();

    await page.getByRole('button', { name: 'Удалить ключ' }).click();
    await expect(page.getByLabel('Ключ Claude API')).toBeVisible();
});
