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

it('после синхронизации файл, пришедший от другого человека, появляется в дереве', async () => {
    const { useSyncStore } = await import('../src/stores/sync');
    const { useWorkspaceStore } = await import('../src/stores/workspace');
    const pinia = createPinia();
    const wrapper = mount(App, { global: { plugins: [pinia] } });
    await flushPromises();
    const workspace = useWorkspaceStore(pinia);
    const sync = useSyncStore(pinia);
    expect(workspace.port).not.toBeNull();

    // Чужой коммит попал в рабочую копию при pull: в порту появился файл, которого не было при старте.
    const port = workspace.port!;
    await port.write(
        'docs/foreign.md',
        '---\ntitle: Чужой документ\n---\nПришёл со слитым MR другого человека.\n',
    );
    // Синхронизация закончилась — lastSyncedAt изменился.
    sync.state = { ...(sync.state ?? {}), lastSyncedAt: Date.now() } as typeof sync.state;
    await flushPromises();

    const tree = wrapper.get('[role="tree"]');
    const row = tree.findAll('button').find((b) => b.text().includes('Чужой документ'));
    expect(row).toBeDefined();
    // Уведомления разобраны после обновлённого пространства, а не до него.
    expect(workspace.texts.get('docs/foreign.md')).toContain('слитым MR');
    wrapper.unmount();
});

it('команды редактора: задача из выделения, артефакт, переход по битой ссылке', async () => {
    const { useSyncStore } = await import('../src/stores/sync');
    const { useWorkspaceStore } = await import('../src/stores/workspace');
    const DocumentView = (await import('../src/files/DocumentView.vue')).default;
    const pinia = createPinia();
    const wrapper = mount(App, { global: { plugins: [pinia] }, attachTo: document.body });
    await flushPromises();
    const workspace = useWorkspaceStore(pinia);
    const sync = useSyncStore(pinia);
    workspace.select('docs/glossary.md');
    await flushPromises();
    const doc = wrapper.findComponent(DocumentView);
    const replace = vi.fn();
    doc.vm.$emit(
        'command',
        { id: 'task-from-selection', label: '', detail: '' },
        'Новая задача из текста',
        replace,
    );
    await flushPromises();
    expect(replace).toHaveBeenCalledWith(expect.stringMatching(/^\[\[draft:/));
    doc.vm.$emit('command', { id: 'task-from-selection', label: '', detail: '' }, 'ок', replace);
    doc.vm.$emit('command', { id: 'artifact', label: '', detail: '' }, '', replace);
    doc.vm.$emit('openLink', 'нет-такого');
    doc.vm.$emit('openLink', 'sbp-spec');
    await flushPromises();
    expect(sync.notices.map((n) => n.text).sort()).toEqual(
        ['Выделите текст будущей задачи — хотя бы три символа', 'Нет файла «нет-такого»'].sort(),
    );
    // «/артефакт» открывает диалог создания (P-39).
    expect(document.body.textContent).toContain('Новый артефакт');
    expect(workspace.selected).toBe('docs/payouts/sbp-spec.md');
    doc.vm.$emit('save', 'docs/payouts/sbp-spec.md', 'x');
    await flushPromises();
    wrapper.unmount();
});
