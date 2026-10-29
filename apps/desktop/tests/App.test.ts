import { mount } from '@vue/test-utils';
import { expect, it } from 'vitest';

import App from '../src/App.vue';

it('собирает каркас: полоса разделов, шапка и пустое состояние', () => {
    const wrapper = mount(App);

    expect(wrapper.find('nav[aria-label="Разделы"]').exists()).toBe(true);
    expect(wrapper.find('header').text()).toContain('Pixo Workspace');
    expect(wrapper.text()).toContain('Пространство не подключено');
});
