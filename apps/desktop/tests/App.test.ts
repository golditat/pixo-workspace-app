import { flushPromises, mount } from '@vue/test-utils';
import { createPinia } from 'pinia';
import { expect, it, vi } from 'vitest';

import App from '../src/App.vue';

it('собирает экран: полоса разделов, дерево workspace-demo со статусом, шапка, документ по клику', async () => {
    const wrapper = mount(App, { global: { plugins: [createPinia()] }, attachTo: document.body });
    await flushPromises();

    expect(wrapper.find('nav[aria-label="Разделы"]').exists()).toBe(true);
    const tree = wrapper.get('[role="tree"]');
    expect(tree.text()).toContain('Выплаты');
    // Вне Tauri статус синхронизации — внизу колонки дерева, две неотправленные правки — на кнопке.
    expect(wrapper.get('.file-tree [role="status"]').text()).toBe('Ещё не синхронизировано');
    expect(wrapper.get('header [aria-label="Изменений к отправке: 2"]').text()).toBe('2');
    expect(wrapper.text()).toContain('Выберите документ');

    const glossary = tree.findAll('button').find((b) => b.text().includes('Словарь терминов'));
    await glossary?.trigger('click');
    await flushPromises();
    expect(wrapper.get('header nav').text()).toContain('Словарь терминов');
    expect(wrapper.get('.document-view').text()).toContain('Теги задач берутся из этого словаря');
    wrapper.unmount();
});

it('правка файлов из дерева запускает коммит по бездействию и пересчёт счётчика', async () => {
    const { useSyncStore } = await import('../src/stores/sync');
    const { useWorkspaceStore } = await import('../src/stores/workspace');
    const pinia = createPinia();
    const wrapper = mount(App, { global: { plugins: [pinia] } });
    await flushPromises();
    const sync = useSyncStore(pinia);
    const noteEdit = vi.spyOn(sync, 'noteEdit');
    const refresh = vi.spyOn(sync, 'refresh');
    await useWorkspaceStore(pinia).create('docs', 'Новый', null);
    expect(noteEdit).toHaveBeenCalled();
    expect(refresh).toHaveBeenCalled();
    wrapper.unmount();
});
