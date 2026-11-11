import { flushPromises, mount } from '@vue/test-utils';
import { createPinia } from 'pinia';
import { expect, it } from 'vitest';

import App from '../src/App.vue';

it('собирает каркас: полоса разделов, шапка со статусом синхронизации и пустое состояние', async () => {
    const wrapper = mount(App, { global: { plugins: [createPinia()] } });
    await flushPromises();

    expect(wrapper.find('nav[aria-label="Разделы"]').exists()).toBe(true);
    const header = wrapper.find('header');
    expect(header.text()).toContain('Pixo Workspace');
    // Вне Tauri работает демо-git: две неотправленные правки, как на макете.
    expect(header.get('[role="status"]').text()).toBe('Ещё не синхронизировано');
    expect(header.get('[aria-label="Изменений к отправке: 2"]').text()).toBe('2');
    expect(wrapper.text()).toContain('Пространство не подключено');
});
