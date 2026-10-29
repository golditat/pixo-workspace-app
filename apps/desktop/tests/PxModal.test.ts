import { mount } from '@vue/test-utils';
import { afterEach, describe, expect, it } from 'vitest';
import { defineComponent, nextTick, ref } from 'vue';

import PxModal from '../src/ui/PxModal.vue';

// Модалка с кнопкой-открывашкой: проверяем фокус до и после.
const Host = defineComponent({
    components: { PxModal },
    setup() {
        return { open: ref(false) };
    },
    template: `
        <div>
            <button class="opener" @click="open = true">Открыть</button>
            <PxModal v-model:open="open" title="Удалить документ?">
                Текст
                <template #footer>
                    <button class="cancel" @click="open = false">Отмена</button>
                    <button class="confirm">Удалить</button>
                </template>
            </PxModal>
        </div>
    `,
});

async function flush(): Promise<void> {
    await nextTick();
    await nextTick();
}

function dialog(): HTMLElement {
    const element = document.querySelector<HTMLElement>('[role="dialog"]');
    if (!element) {
        throw new Error('Модалка не открыта');
    }
    return element;
}

describe('PxModal', () => {
    afterEach(() => {
        document.body.innerHTML = '';
    });

    it('открывается в body с заголовком и ставит фокус внутрь', async () => {
        const host = mount(Host, { attachTo: document.body });
        await host.get('.opener').trigger('click');
        await flush();

        const element = dialog();
        expect(element.getAttribute('aria-modal')).toBe('true');
        const titleId = element.getAttribute('aria-labelledby') ?? '';
        expect(document.getElementById(titleId)?.textContent).toContain('Удалить документ?');
        expect(element.contains(document.activeElement)).toBe(true);
        host.unmount();
    });

    it('закрывается по Esc и возвращает фокус на открывшую кнопку', async () => {
        const host = mount(Host, { attachTo: document.body });
        const opener = host.get('.opener');
        (opener.element as HTMLElement).focus();
        await opener.trigger('click');
        await flush();

        dialog().dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
        await flush();

        expect(document.querySelector('[role="dialog"]')).toBeNull();
        expect(document.activeElement).toBe(opener.element);
        host.unmount();
    });

    it('Tab и Shift+Tab ходят по кругу внутри модалки', async () => {
        const host = mount(Host, { attachTo: document.body });
        await host.get('.opener').trigger('click');
        await flush();

        const element = dialog();
        const close = element.querySelector<HTMLElement>('[aria-label="Закрыть"]');
        const confirm = element.querySelector<HTMLElement>('.confirm');

        confirm?.focus();
        element.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true }));
        expect(document.activeElement).toBe(close);

        element.dispatchEvent(
            new KeyboardEvent('keydown', { key: 'Tab', shiftKey: true, bubbles: true }),
        );
        expect(document.activeElement).toBe(confirm);

        // Другие клавиши модалка не трогает.
        element.dispatchEvent(new KeyboardEvent('keydown', { key: 'a', bubbles: true }));
        expect(document.activeElement).toBe(confirm);
        host.unmount();
    });

    it('закрывается крестиком и кликом по затемнению', async () => {
        const host = mount(Host, { attachTo: document.body });
        await host.get('.opener').trigger('click');
        await flush();

        dialog().querySelector<HTMLElement>('[aria-label="Закрыть"]')?.click();
        await flush();
        expect(document.querySelector('[role="dialog"]')).toBeNull();

        await host.get('.opener').trigger('click');
        await flush();
        document
            .querySelector('.px-modal')
            ?.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
        await flush();
        expect(document.querySelector('[role="dialog"]')).toBeNull();
        host.unmount();
    });
});
