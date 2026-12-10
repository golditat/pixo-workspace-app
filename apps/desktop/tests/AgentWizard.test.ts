 
import { DOMWrapper, flushPromises, mount } from '@vue/test-utils';
import { createPinia, setActivePinia } from 'pinia';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const tauri = vi.hoisted(() => ({ isTauri: vi.fn(() => false), invoke: vi.fn() }));
vi.mock('@tauri-apps/api/core', () => tauri);

import AgentWizard from '../src/agent/AgentWizard.vue';
import { useAgentStore } from '../src/stores/agent';

beforeEach(() => {
    window.localStorage.clear();
    setActivePinia(createPinia());
    document.body.innerHTML = '';
});

const TAKEN = ['digest', 'statuses', 'triage', 'decomposition'];

function button(text: string): DOMWrapper<Element> {
    const el = [...document.body.querySelectorAll('button')].find((b) =>
        b.textContent?.includes(text),
    );
    if (!el) throw new Error(`Нет кнопки «${text}»`);
    return new DOMWrapper(el);
}

function tab(n: number): DOMWrapper<Element> {
    const el = document.body.querySelectorAll('button[role="tab"]')[n - 1];
    if (!el) throw new Error(`Нет вкладки ${n}`);
    return new DOMWrapper(el);
}

async function wizard() {
    const wrapper = mount(AgentWizard, {
        props: { open: false, taken: TAKEN },
        attachTo: document.body,
    });
    await wrapper.setProps({ open: true });
    await flushPromises();
    return wrapper;
}

describe('мастер нового агента (E-01)', () => {
    it('рецепт по умолчанию: «Создать» отдаёт готовую форму', async () => {
        const wrapper = await wizard();
        expect(
            document.body.querySelectorAll('input[name="agent-recipe"]').length,
        ).toBeGreaterThanOrEqual(6);
        await button('Создать').trigger('click');
        const created = wrapper.emitted('create');
        expect(created).toHaveLength(1);
        expect((created![0]![0] as { name: string }).name).toBe('dezhurnyi-po-beklogu');
        expect(wrapper.emitted('update:open')?.at(-1)).toEqual([false]);
        wrapper.unmount();
    });

    it('выбранный рецепт подставляется; «С нуля» отдаёт название', async () => {
        const wrapper = await wizard();
        await new DOMWrapper(
            document.body.querySelector<HTMLInputElement>('input[value="weekly-digest"]'),
        ).setValue();
        await button('Создать').trigger('click');
        const created = wrapper.emitted('create')!;
        expect((created[0]![0] as { schedule: string | null }).schedule).toBe('0 6 * * 1-5');

        await wrapper.setProps({ open: false });
        await wrapper.setProps({ open: true });
        await flushPromises();
        await tab(3).trigger('click');
        expect(button('Создать').attributes('disabled')).toBeDefined();
        await new DOMWrapper(
            document.body.querySelector<HTMLInputElement>('input[placeholder*="Агент релизов"]'),
        ).setValue('Агент релизов');
        await button('Создать').trigger('click');
        expect(wrapper.emitted('create-scratch')).toEqual([['Агент релизов']]);
        wrapper.unmount();
    });

    it('«словами»: локальный агент собирает черновик; пустой ответ — сообщение об ошибке', async () => {
        const agents = useAgentStore();
        agents.runner = {
            detect: () => Promise.resolve(['claude']),
            run: (_kind, job) => {
                expect(job.purpose).toBe('agent-draft');
                expect(job.tools).toBe(false);
                return Promise.resolve({});
            },
        };
        const wrapper = await wizard();
        await tab(2).trigger('click');
        const submit = button('Придумать');
        expect(submit.attributes('disabled')).toBeDefined();
        await new DOMWrapper(document.body.querySelector('#agent-wizard-words')).setValue(
            'Проверяй новые задачи и ставь теги',
        );
        await submit.trigger('click');
        await flushPromises();
        expect(document.body.textContent).toContain('В ответе нет названия агента');

        agents.runner = {
            detect: () => Promise.resolve(['claude']),
            run: () => Promise.resolve({
                label: 'Агент релизов',
                events: ['pr.merged'],
                schedule: null,
                read: ['tasks/**'],
                write: ['tasks/**'],
                policy: { 'task.update.status': 'review' },
                maxChanges: 5,
                notify: [],
                instructions: 'После мёрджа PR переводи задачу в «Готово».',
            }),
        };
        await button('Придумать').trigger('click');
        await flushPromises();
        const created = wrapper.emitted('create')!;
        expect((created[0]![0] as { label: string }).label).toBe('Агент релизов');
        expect(wrapper.emitted('update:open')?.at(-1)).toEqual([false]);
        wrapper.unmount();
    });

    it('без локального агента «словами» объясняет, что установить', async () => {
        const agents = useAgentStore();
        agents.runner = { detect: () => Promise.resolve([]), run: () => Promise.resolve({}) };
        const wrapper = await wizard();
        await tab(2).trigger('click');
        await new DOMWrapper(document.body.querySelector('#agent-wizard-words')).setValue(
            'Проверяй новые задачи и ставь теги',
        );
        await button('Придумать').trigger('click');
        await flushPromises();
        expect(document.body.textContent).toContain('Не найден локальный агент');
        wrapper.unmount();
    });
});
