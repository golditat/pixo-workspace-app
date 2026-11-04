import { expect, test } from '@playwright/test';

test.describe('витрина компонентов', () => {
    test.beforeEach(async ({ page }) => {
        await page.goto('/showcase.html');
    });

    test('показывает все компоненты и каркас', async ({ page }) => {
        await expect(page.getByRole('heading', { level: 1 })).toHaveText('Витрина компонентов');
        for (const name of [
            'PxButton',
            'PxIconButton',
            'PxInput',
            'PxSegmented',
            'PxChip',
            'PxBadge',
            'PxAvatar',
            'PxCard',
            'PxBanner',
            'PxModal',
            'PxEmptyState и PxKbd',
            'Каркас: левая полоса и шапка',
        ]) {
            await expect(page.getByRole('heading', { level: 2, name, exact: true })).toBeVisible();
        }
    });

    test('текст набран Manrope из своих файлов', async ({ page }) => {
        const fontFamily = await page
            .locator('body')
            .evaluate((element) => getComputedStyle(element).fontFamily);
        expect(fontFamily).toContain('Manrope');

        await page.evaluate(() => document.fonts.ready);
        const loaded = await page.evaluate(() =>
            document.fonts.check('500 15px Manrope', 'Пример'),
        );
        expect(loaded).toBe(true);
    });

    test('модалка ловит фокус, закрывается по Esc и возвращает фокус', async ({ page }) => {
        const opener = page.getByRole('button', { name: 'Открыть модалку' });
        await opener.click();

        const dialog = page.getByRole('dialog', { name: 'Удалить документ?' });
        await expect(dialog).toBeVisible();
        await expect(dialog.getByRole('button', { name: 'Закрыть' })).toBeFocused();

        for (let i = 0; i < 4; i++) {
            await page.keyboard.press('Tab');
            const inside = await dialog.evaluate((element) =>
                element.contains(document.activeElement),
            );
            expect(inside).toBe(true);
        }

        await page.keyboard.press('Escape');
        await expect(dialog).toBeHidden();
        await expect(opener).toBeFocused();
    });

    test('сегмент-контрол переключается стрелками', async ({ page }) => {
        const group = page.getByRole('radiogroup', { name: 'Режим документа' });
        await group.getByRole('radio', { name: 'Просмотр' }).focus();
        await page.keyboard.press('ArrowRight');

        await expect(group.getByRole('radio', { name: 'Markdown' })).toBeChecked();
        await expect(group.getByRole('radio', { name: 'Markdown' })).toBeFocused();
    });

    test('Ctrl K ставит курсор в поиск', async ({ page }) => {
        await page.keyboard.press('Control+k');
        await expect(page.getByRole('searchbox', { name: 'Поиск' })).toBeFocused();
    });
});

test.describe('приложение', () => {
    test('открывает каркас с полосой разделов и шапкой', async ({ page }) => {
        await page.goto('/');

        const rail = page.getByRole('navigation', { name: 'Разделы' });
        await expect(rail.getByRole('button', { name: 'Документы' })).toHaveAttribute(
            'aria-current',
            'page',
        );
        await rail.getByRole('button', { name: 'Задачи' }).click();
        await expect(rail.getByRole('button', { name: 'Задачи' })).toHaveAttribute(
            'aria-current',
            'page',
        );
        // «Задачи» — доска, без дерева файлов.
        await expect(page.getByRole('heading', { level: 1, name: 'Задачи' })).toBeVisible();
        await expect(page.getByRole('tree', { name: 'Файлы пространства' })).toHaveCount(0);
        await rail.getByRole('button', { name: 'Документы' }).click();
        await expect(page.getByText('Выберите документ')).toBeVisible();
    });

    for (const width of [1440, 1024]) {
        test(`без горизонтальной прокрутки на ${width}px`, async ({ page }) => {
            await page.setViewportSize({ width, height: 800 });
            await page.goto('/');

            const overflow = await page.evaluate(
                () => document.documentElement.scrollWidth > window.innerWidth,
            );
            expect(overflow).toBe(false);
        });
    }
});

test.describe('синхронизация (демо-git в браузере)', () => {
    test('две правки ждут отправки → синхронизация → «только что»', async ({ page }) => {
        await page.goto('/');
        const header = page.getByRole('banner');
        await expect(
            page.getByRole('complementary', { name: 'Файлы' }).getByRole('status'),
        ).toHaveText('Ещё не синхронизировано');
        await expect(header.getByLabel('Изменений к отправке: 2')).toBeVisible();

        await header.getByRole('button', { name: /Синхронизировать/ }).click();
        await expect(
            page.getByRole('complementary', { name: 'Файлы' }).getByRole('status'),
        ).toHaveText('Синхронизировано только что');
        await expect(header.getByLabel(/Изменений к отправке/)).toHaveCount(0);
    });

    test('без сети — «работаем локально», правки остаются', async ({ page }) => {
        await page.goto('/?sync=offline');
        const header = page.getByRole('banner');
        await header.getByRole('button', { name: /Синхронизировать/ }).click();
        await expect(
            page.getByRole('complementary', { name: 'Файлы' }).getByRole('status'),
        ).toHaveText('Нет сети — работаем локально');
        await expect(header.getByLabel('Изменений к отправке: 2')).toBeVisible();
    });
});

test('конфликт: диалог «ваше / их», решение и синхронизация', async ({ page }) => {
    await page.goto('/?sync=conflict');
    const header = page.getByRole('banner');
    await header.getByRole('button', { name: /Синхронизировать/ }).click();

    const dialog = page.getByRole('dialog', { name: 'Конфликт синхронизации' });
    await expect(dialog).toBeVisible();
    await expect(page.getByRole('complementary', { name: 'Файлы' }).getByRole('status')).toHaveText(
        'Конфликт в 1 файле — нужно решение',
    );
    await expect(dialog.getByRole('button', { name: 'Осталось решить: 2' })).toBeDisabled();

    await dialog.getByRole('group', { name: 'Статус' }).getByLabel(/Их/).check();
    await dialog.getByRole('group', { name: 'Фрагмент текста 1' }).getByLabel(/Ваше/).check();
    await dialog.getByRole('button', { name: 'Применить и синхронизировать' }).click();

    await expect(dialog).toBeHidden();
    await expect(page.getByRole('complementary', { name: 'Файлы' }).getByRole('status')).toHaveText(
        'Синхронизировано только что',
    );
    await expect(header.getByRole('button', { name: 'Решить' })).toHaveCount(0);
});

test('конфликт можно отложить и вернуться к нему', async ({ page }) => {
    await page.goto('/?sync=conflict');
    const header = page.getByRole('banner');
    await header.getByRole('button', { name: /Синхронизировать/ }).click();
    const dialog = page.getByRole('dialog', { name: 'Конфликт синхронизации' });
    await dialog.getByRole('button', { name: 'Отложить' }).click();
    await expect(dialog).toBeHidden();
    await header.getByRole('button', { name: 'Решить' }).click();
    await expect(dialog).toBeVisible();
});
