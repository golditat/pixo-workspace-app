import { mount } from '@vue/test-utils';
import { describe, expect, it } from 'vitest';
import { nextTick } from 'vue';

import { initials } from '../src/ui/initials';
import PxAvatar from '../src/ui/PxAvatar.vue';
import PxBadge from '../src/ui/PxBadge.vue';
import PxBanner from '../src/ui/PxBanner.vue';
import PxButton from '../src/ui/PxButton.vue';
import PxCard from '../src/ui/PxCard.vue';
import PxChip from '../src/ui/PxChip.vue';
import PxEmptyState from '../src/ui/PxEmptyState.vue';
import PxIconButton from '../src/ui/PxIconButton.vue';
import PxInput from '../src/ui/PxInput.vue';
import PxSegmented from '../src/ui/PxSegmented.vue';

describe('PxButton', () => {
    it('по умолчанию — primary md с type="button"', () => {
        const button = mount(PxButton, { slots: { default: 'Создать' } });

        expect(button.classes()).toEqual(
            expect.arrayContaining(['px-button--primary', 'px-button--md']),
        );
        expect(button.attributes('type')).toBe('button');
        expect(button.text()).toBe('Создать');
    });

    it('в загрузке показывает спиннер вместо иконки и не нажимается', () => {
        const button = mount(PxButton, {
            props: { loading: true },
            slots: { default: 'Сохраняем', icon: '<i class="icon" />' },
        });

        expect(button.find('.px-spinner').exists()).toBe(true);
        expect(button.find('.icon').exists()).toBe(false);
        expect(button.attributes('disabled')).toBeDefined();
        expect(button.attributes('aria-busy')).toBe('true');
    });

    it('показывает иконку из слота', () => {
        const button = mount(PxButton, { slots: { icon: '<i class="icon" />' } });

        expect(button.find('.px-button__icon .icon').exists()).toBe(true);
    });
});

describe('PxIconButton', () => {
    it('подпись — это aria-label и подсказка', () => {
        const button = mount(PxIconButton, { props: { label: 'Создать документ', active: true } });

        expect(button.attributes('aria-label')).toBe('Создать документ');
        expect(button.attributes('title')).toBe('Создать документ');
        expect(button.classes()).toContain('px-icon-button--active');
    });
});

describe('PxInput', () => {
    it('связывает подпись с полем и обновляет v-model', async () => {
        const input = mount(PxInput, {
            props: {
                label: 'Название',
                modelValue: '',
                'onUpdate:modelValue': (value: string) => input.setProps({ modelValue: value }),
            },
        });

        const control = input.get('input');
        expect(input.get('label').attributes('for')).toBe(control.attributes('id'));

        await control.setValue('Выплаты');
        expect(input.props('modelValue')).toBe('Выплаты');
    });

    it('с ошибкой помечает поле и связывает текст ошибки', () => {
        const input = mount(PxInput, { props: { label: 'Путь', error: 'Неверный путь' } });

        const control = input.get('input');
        const note = input.get('.px-input__note');
        expect(control.attributes('aria-invalid')).toBe('true');
        expect(control.attributes('aria-describedby')).toBe(note.attributes('id'));
        expect(note.text()).toBe('Неверный путь');
        expect(input.find('.px-input__field--error').exists()).toBe(true);
    });

    it('без ошибки показывает подсказку', () => {
        const input = mount(PxInput, { props: { hint: 'Станет именем файла' } });

        expect(input.get('.px-input__note').text()).toBe('Станет именем файла');
        expect(input.get('input').attributes('aria-invalid')).toBeUndefined();
    });

    it('скрытая подпись остаётся для скринридеров', () => {
        const input = mount(PxInput, { props: { label: 'Поиск', hideLabel: true } });

        expect(input.get('label').classes()).toContain('visually-hidden');
    });

    it('умеет ставить фокус в поле', () => {
        const input = mount(PxInput, { attachTo: document.body });

        (input.vm as unknown as { focus: () => void }).focus();
        expect(document.activeElement).toBe(input.get('input').element);
        input.unmount();
    });
});

describe('PxSegmented', () => {
    const options = [
        { value: 'view', label: 'Просмотр' },
        { value: 'markdown', label: 'Markdown' },
        { value: 'split', label: 'Рядом' },
    ];

    function mountSegmented(modelValue = 'view') {
        const wrapper = mount(PxSegmented, {
            attachTo: document.body,
            props: {
                label: 'Режим',
                options,
                modelValue,
                'onUpdate:modelValue': (value: string) => wrapper.setProps({ modelValue: value }),
            },
        });
        return wrapper;
    }

    it('отмечает выбранный вариант как радио', () => {
        const wrapper = mountSegmented();
        const [view, markdown] = wrapper.findAll('[role="radio"]');

        expect(wrapper.attributes('role')).toBe('radiogroup');
        expect(view?.attributes('aria-checked')).toBe('true');
        expect(markdown?.attributes('aria-checked')).toBe('false');
        expect(markdown?.attributes('tabindex')).toBe('-1');
        wrapper.unmount();
    });

    it('выбирает вариант кликом', async () => {
        const wrapper = mountSegmented();

        await wrapper.findAll('button')[1]?.trigger('click');
        expect(wrapper.props('modelValue')).toBe('markdown');
        wrapper.unmount();
    });

    it('стрелки двигают выбор по кругу и переносят фокус', async () => {
        const wrapper = mountSegmented();
        const buttons = wrapper.findAll('button');

        await buttons[0]?.trigger('keydown', { key: 'ArrowLeft' });
        expect(wrapper.props('modelValue')).toBe('split');
        expect(document.activeElement).toBe(buttons[2]?.element);

        await buttons[2]?.trigger('keydown', { key: 'ArrowRight' });
        expect(wrapper.props('modelValue')).toBe('view');

        await buttons[0]?.trigger('keydown', { key: 'Enter' });
        expect(wrapper.props('modelValue')).toBe('view');
        wrapper.unmount();
    });
});

describe('PxChip', () => {
    it('без selectable — просто тег', () => {
        const chip = mount(PxChip, { slots: { default: '#сбп' } });

        expect((chip.element as HTMLElement).tagName).toBe('SPAN');
        expect(chip.text()).toBe('#сбп');
    });

    it('с selectable переключается и сообщает aria-pressed', async () => {
        const chip = mount(PxChip, {
            props: {
                selectable: true,
                selected: false,
                'onUpdate:selected': (value: boolean) => chip.setProps({ selected: value }),
            },
        });

        expect(chip.attributes('aria-pressed')).toBe('false');
        await chip.trigger('click');
        expect(chip.props('selected')).toBe(true);
        expect(chip.attributes('aria-pressed')).toBe('true');
        expect(chip.classes()).toContain('px-chip--selected');
    });
});

describe('PxBadge', () => {
    it('по умолчанию нейтральный, тон задаётся пропсом', () => {
        expect(mount(PxBadge).classes()).toContain('px-badge--neutral');
        expect(mount(PxBadge, { props: { tone: 'violet' } }).classes()).toContain(
            'px-badge--violet',
        );
    });
});

describe('PxAvatar', () => {
    it('у человека — инициалы, имя доступно скринридеру', () => {
        const avatar = mount(PxAvatar, { props: { name: 'Иван Петров' } });

        expect(avatar.text()).toBe('ИП');
        expect(avatar.attributes('aria-label')).toBe('Иван Петров');
    });

    it('у агента — иконка вместо инициалов', () => {
        const avatar = mount(PxAvatar, {
            props: { name: 'Агент сводок', kind: 'agent', size: 'lg' },
        });

        expect(avatar.find('svg').exists()).toBe(true);
        expect(avatar.text()).toBe('');
        expect(avatar.classes()).toContain('px-avatar--lg');
    });

    it('initials берёт первые буквы двух слов', () => {
        expect(initials('мария смирнова-петрова')).toBe('МС');
        expect(initials('  Гость ')).toBe('Г');
        expect(initials('Анна Мария Кузнецова')).toBe('АМ');
        expect(initials('')).toBe('');
    });
});

describe('PxCard', () => {
    it('рендерит заданный тег и вариант', () => {
        const card = mount(PxCard, { props: { as: 'article', variant: 'list' } });

        expect((card.element as HTMLElement).tagName).toBe('ARTICLE');
        expect(card.classes()).toContain('px-card--list');
    });
});

describe('PxBanner', () => {
    it('ошибка объявляется как alert, остальное — как status', () => {
        expect(mount(PxBanner, { props: { tone: 'danger' } }).attributes('role')).toBe('alert');
        expect(mount(PxBanner, { props: { tone: 'success' } }).attributes('role')).toBe('status');
    });

    it('показывает заголовок, действие и закрывается', async () => {
        const banner = mount(PxBanner, {
            props: { title: 'Нет связи', closable: true },
            slots: {
                default: 'Работаем офлайн',
                action: '<button class="retry">Повторить</button>',
            },
        });

        expect(banner.get('.px-banner__title').text()).toBe('Нет связи');
        expect(banner.find('.retry').exists()).toBe(true);
        await banner.get('[aria-label="Закрыть"]').trigger('click');
        expect(banner.emitted('close')).toHaveLength(1);
    });

    it('без closable крестика нет', () => {
        expect(mount(PxBanner).find('[aria-label="Закрыть"]').exists()).toBe(false);
    });
});

describe('PxEmptyState', () => {
    it('показывает заголовок, текст и действие', async () => {
        const empty = mount(PxEmptyState, {
            props: { title: 'Документов нет', text: 'Создайте первый' },
            slots: { action: '<button>Создать</button>', icon: '<i />' },
        });
        await nextTick();

        expect(empty.get('.px-empty__title').text()).toBe('Документов нет');
        expect(empty.get('.px-empty__text').text()).toBe('Создайте первый');
        expect(empty.find('.px-empty__action button').exists()).toBe(true);
        expect(empty.find('.px-empty__icon').exists()).toBe(true);
    });
});
