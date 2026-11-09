import { expect, type Page, test } from '@playwright/test';

// «Спросить» (M5) на fixtures/workspace-demo: ответ локального агента со сносками (демо-агент
// отвечает первыми предложениями двух лучших фрагментов), сноска открывает файл на нужной строке.

interface Job {
    purpose: string;
    prompt: string;
    tools?: boolean;
    sources?: string[];
    deny: string[];
}

function lastJob(page: Page): Promise<Job | null> {
    return page.evaluate(
        () => (window as unknown as { __pixoAgent: { lastJob: Job | null } }).__pixoAgent.lastJob,
    );
}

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

    // Агенту — без инструментов, только по фрагментам: не больше 8, с путём и строкой.
    const job = (await lastJob(page)) as Job;
    expect(job.purpose).toBe('ask');
    expect(job.tools).toBe(false);
    expect(job.deny).toContain('finance/**');
    expect(job.prompt).toContain('Вопрос: какая комиссия при выплате через СБП');
    const sent = job.sources ?? [];
    expect(sent.length).toBeGreaterThan(0);
    expect(sent.length).toBeLessThanOrEqual(8);
    expect(sent.every((s) => /\.md#L\d+$/.test(s ?? ''))).toBe(true);

    const first = sources.getByRole('button').first();
    const title = (await first.locator('.ask__source-title').innerText()).split('·')[0]!.trim();
    await first.click();
    // Документ открыт, строка фрагмента подсвечена.
    const docSource = sent.find((s) => !s.startsWith('tasks/'));
    if (docSource) {
        await expect(page.locator('.cm-reveal')).toHaveCount(1);
        await expect(page.locator('.cm-reveal')).toBeInViewport();
    }
    expect(title.length).toBeGreaterThan(0);
    await expect(page.locator('.search-box__panel')).toBeHidden();
});

test('ничего не нашлось — честный ответ без запуска агента', async ({ page }) => {
    await page.goto('/');
    await openAsk(page, 'зыхщъ');
    await box(page).press('Enter');
    await expect(page.getByText('В базе знаний нет ответа на этот вопрос')).toBeVisible();
    expect(await lastJob(page)).toBeNull();
});

test('Ctrl Enter спрашивает с вкладки «Найти»; без агента — подсказка', async ({ page }) => {
    await page.goto('/');
    await openAsk(page, 'как платим исполнителям');
    await expect(page.getByText('Отвечает Claude Code на этом компьютере')).toBeVisible();
    await page.getByRole('radio', { name: 'Найти' }).click();
    await box(page).press('ControlOrMeta+Enter');
    await expect(page.getByRole('radio', { name: 'Спросить' })).toBeChecked();
    await expect(page.getByRole('list', { name: 'Источники' })).toBeVisible();

    await page.goto('/?agent=none');
    await openAsk(page, 'как платим исполнителям');
    await expect(page.getByText(/установите Claude Code, Codex CLI или Gemini CLI/)).toBeVisible();
    await box(page).press('Enter');
    expect(await lastJob(page)).toBeNull();
});
