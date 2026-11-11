import { FORMAT_VERSION } from '@pixo/core';
import { mount } from '@vue/test-utils';
import { expect, it } from 'vitest';

import App from '../src/App.vue';

it('показывает название и версию формата', () => {
    const wrapper = mount(App);

    expect(wrapper.find('h1').text()).toBe('Pixo Workspace');
    expect(wrapper.text()).toContain(`v${FORMAT_VERSION}`);
});
