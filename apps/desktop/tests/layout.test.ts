import { mount } from '@vue/test-utils';
import { describe, expect, it } from 'vitest';

import AppHeader from '../src/layout/AppHeader.vue';
import AppRail from '../src/layout/AppRail.vue';
import AppShell from '../src/layout/AppShell.vue';
import { MAIN_SECTIONS, type SectionId } from '../src/layout/sections';

describe('AppRail', () => {
    function mountRail() {
        const rail = mount(AppRail, {
            props: {
                userName: 'Мария Петрова',
                active: 'docs' as SectionId,
                'onUpdate:active': (value: SectionId) => rail.setProps({ active: value }),
            },
        });
        return rail;
    }

    it('показывает все разделы, настройки и аватар', () => {
        const rail = mountRail();
        const labels = rail.findAll('button').map((button) => button.attributes('aria-label'));

        expect(labels).toEqual([
            ...MAIN_SECTIONS.map((section) => section.label),
            'Настройки пространства',
        ]);
        expect(rail.get('[role="img"]').text()).toBe('МП');
    });

    it('отмечает текущий раздел и переключает по клику', async () => {
        const rail = mountRail();

        expect(rail.get('[aria-label="Документы"]').attributes('aria-current')).toBe('page');
        await rail.get('[aria-label="Задачи"]').trigger('click');
        expect(rail.props('active')).toBe('board');
        expect(rail.get('[aria-label="Задачи"]').attributes('aria-current')).toBe('page');

        await rail.get('[aria-label="Настройки пространства"]').trigger('click');
        expect(rail.props('active')).toBe('settings');
        expect(rail.get('[aria-label="Настройки пространства"]').attributes('aria-current')).toBe(
            'page',
        );
    });
});

describe('AppHeader', () => {
    it('показывает путь, последний элемент — текущий', () => {
        const header = mount(AppHeader, { props: { breadcrumbs: ['docs', 'Выплаты', 'СБП'] } });
        const crumbs = header.findAll('.app-header__crumb');

        expect(crumbs.map((crumb) => crumb.text())).toEqual(['docs', 'Выплаты', 'СБП']);
        expect(crumbs[2]?.attributes('aria-current')).toBe('page');
        expect(crumbs[0]?.attributes('aria-current')).toBeUndefined();
    });

    it('счётчик изменений виден, только когда они есть', () => {
        expect(mount(AppHeader).find('.app-header__pending').exists()).toBe(false);
        expect(
            mount(AppHeader, { props: { pendingChanges: 2 } })
                .get('.app-header__pending')
                .text(),
        ).toBe('2');
    });

    it('кнопка синхронизации отправляет событие', async () => {
        const header = mount(AppHeader);

        await header.get('.px-button').trigger('click');
        expect(header.emitted('sync')).toHaveLength(1);
    });

    it('Ctrl K и ⌘K ставят курсор в поиск, другие клавиши — нет', () => {
        const header = mount(AppHeader, { attachTo: document.body });
        const input = header.get('input').element;

        window.dispatchEvent(new KeyboardEvent('keydown', { key: 'j', ctrlKey: true }));
        expect(document.activeElement).not.toBe(input);

        window.dispatchEvent(new KeyboardEvent('keydown', { key: 'k', ctrlKey: true }));
        expect(document.activeElement).toBe(input);

        input.blur();
        window.dispatchEvent(new KeyboardEvent('keydown', { key: 'K', metaKey: true }));
        expect(document.activeElement).toBe(input);
        header.unmount();
    });
});

describe('AppShell', () => {
    it('колонка раздела появляется, только если передана', () => {
        expect(mount(AppShell).find('aside').exists()).toBe(false);
        expect(
            mount(AppShell, { slots: { sidebar: '<p>Файлы</p>' } })
                .get('aside')
                .text(),
        ).toBe('Файлы');
    });
});
