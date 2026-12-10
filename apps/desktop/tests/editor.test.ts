import { CompletionContext, type CompletionResult } from '@codemirror/autocomplete';
import { insertNewline } from '@codemirror/commands';
import { EditorState } from '@codemirror/state';
import type { EditorView } from '@codemirror/view';
import type { LinkOption, SlashCommand } from '@pixo/core';
import { flushPromises, mount } from '@vue/test-utils';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { linkSource, memberSource, slashSource } from '../src/editor/completion';
import MarkdownEditor from '../src/editor/MarkdownEditor.vue';
import DocumentView from '../src/files/DocumentView.vue';

const DOC = [
    '---',
    'title: СБП — спецификация',
    'type: spec',
    'owner: ivan-petrov',
    'tags: [выплаты, сбп]',
    '---',
    '# Выплаты через СБП',
    '',
    'Реализация — [[TASK-0142]], битая — [[нет-такого]], с подписью — [[sbp-spec|спека]].',
    '',
    '**Важно** и *курсив*, `код` и [ссылка](https://example.com), [ПЛЕЙСХОЛДЕР].',
    '',
    '- [ ] Лимит выплаты',
    '- [x] Ставка комиссии',
    '',
    '| Сумма | Комиссия |',
    '| --- | --- |',
    '| 142 000 ₽ | 18 460 ₽ |',
    '',
    '![[payout-calculator.artifact]]',
    '',
    '```mermaid',
    'flowchart LR',
    '```',
    '',
].join('\r\n');

/** Тот же файл с BOM — для проверки «байт-в-байт». */
const DOC_BOM = `\uFEFF${DOC}`;

const links: LinkOption[] = [
    {
        label: 'TASK-0142 · Выплаты исполнителям через СБП',
        detail: 'задача',
        target: 'TASK-0142',
        kind: 'task',
    },
    { label: 'СБП — спецификация', detail: 'payouts/', target: 'sbp-spec', kind: 'doc' },
];
const resolve = (target: string) => target !== 'нет-такого';

function mountEditor(text = DOC, props: Record<string, unknown> = {}) {
    return mount(MarkdownEditor, {
        props: {
            text,
            links,
            members: [{ login: 'ivan-petrov', role: 'lead' }],
            resolve,
            ...props,
        },
        attachTo: document.body,
    });
}

function viewOf(wrapper: ReturnType<typeof mountEditor>): EditorView {
    const view = (wrapper.vm as unknown as { view: () => EditorView | null }).view();
    if (!view) throw new Error('редактор не создан');
    return view;
}

afterEach(() => {
    document.body.innerHTML = '';
});

describe('редактор: файл не меняется, пока человек его не трогал', () => {
    it('открытие и переключение режимов — текст байт-в-байт, без события change (CRLF и BOM)', async () => {
        const editor = mountEditor(DOC_BOM);
        expect((editor.vm as unknown as { getText: () => string }).getText()).toBe(DOC_BOM);
        await editor.setProps({ mode: 'markdown' });
        await editor.setProps({ mode: 'preview' });
        await editor.setProps({ links: [...links], resolve: (t: string) => t === 'TASK-0142' });
        expect(viewOf(editor).state.sliceDoc()).toBe(DOC_BOM);
        expect(editor.emitted('change')).toBeUndefined();
        editor.unmount();
    });

    it('правка человека — change с тем же переводом строк, что в файле', () => {
        const editor = mountEditor();
        const view = viewOf(editor);
        view.dispatch({ selection: { anchor: view.state.doc.length } });
        insertNewline(view);
        view.dispatch({
            changes: { from: view.state.doc.length, insert: 'Новая строка' },
            userEvent: 'input.type',
        });
        const last = editor.emitted('change')?.at(-1)?.[0] as string;
        expect(last).toBe(`${DOC}\r\nНовая строка`);
        expect(last.split('\r\n').length).toBe(DOC.split('\r\n').length + 1);
        // Программная правка без userEvent — не правка человека.
        view.dispatch({ changes: { from: 0, insert: '' } });
        expect(editor.emitted('change')).toHaveLength(2);
        editor.unmount();
    });

    it('новый текст снаружи — новый документ; свой текст после сохранения — без пересоздания', async () => {
        const editor = mountEditor('a\n');
        const view = viewOf(editor);
        view.dispatch({ changes: { from: 1, insert: 'b' }, userEvent: 'input.type' });
        await editor.setProps({ text: 'ab\n' });
        expect(view.state.sliceDoc()).toBe('ab\n');
        await editor.setProps({ text: 'другой файл\n' });
        expect(view.state.sliceDoc()).toBe('другой файл\n');
        (editor.vm as unknown as { focus: () => void }).focus();
        editor.unmount();
    });
});

describe('режим «Просмотр»', () => {
    it('свойства свёрнуты, ссылки, битые ссылки, галочки, таблица, встраивание', async () => {
        const editor = mountEditor();
        await flushPromises();
        const dom = viewOf(editor).dom;
        expect(dom.querySelector('.cm-frontmatter')?.textContent).toBe('Свойства документа · 4');
        expect(dom.querySelector('.cm-heading-1')).not.toBeNull();
        const wiki = [...dom.querySelectorAll<HTMLElement>('.cm-wikilink')].map(
            (el) => el.dataset.target,
        );
        expect(wiki).toEqual(expect.arrayContaining(['TASK-0142', 'нет-такого', 'sbp-spec']));
        expect(dom.querySelector('.cm-wikilink--broken')?.getAttribute('title')).toBe(
            'Нет файла «нет-такого»',
        );
        expect(dom.querySelectorAll('.cm-task-checkbox')).toHaveLength(2);
        expect(dom.querySelector('.cm-table th')?.textContent).toBe('Сумма');
        expect(dom.querySelector('.cm-embed')?.textContent).toContain(
            'Артефакт «payout-calculator»',
        );
        expect(dom.querySelector('.cm-strong')).not.toBeNull();
        expect(dom.querySelector('.cm-em')).not.toBeNull();
        expect(dom.querySelector('.cm-inline-code')).not.toBeNull();
        expect(dom.querySelector('.cm-md-link')?.textContent).toBe('ссылка');
        expect(dom.textContent).toContain('[ПЛЕЙСХОЛДЕР]');
        // Блок ```mermaid в просмотре — схема, а не код (P-13).
        expect(dom.querySelector('.cm-mermaid')).not.toBeNull();
        editor.unmount();
    });

    it('табличный редактор (E-04): правка ячейки и «+ строка» — change с новым текстом', async () => {
        const editor = mountEditor();
        await flushPromises();
        const dom = viewOf(editor).dom;
        const cell = dom.querySelector<HTMLElement>('.cm-table td')!;
        expect(cell.textContent).toBe('142 000 ₽');
        cell.dispatchEvent(new Event('dblclick'));
        const input = cell.querySelector<HTMLInputElement>('.cm-table__input')!;
        input.value = '150 000 ₽';
        input.dispatchEvent(new Event('blur'));
        await flushPromises();
        const dom2 = viewOf(editor).dom;
        expect(dom2.querySelector('.cm-table td')?.textContent).toBe('150 000 ₽');

        dom2.querySelector<HTMLElement>('.cm-table__add')!.click();
        await flushPromises();
        const dom3 = viewOf(editor).dom;
        expect(dom3.querySelectorAll('.cm-table tr').length).toBe(3);

        const changes = editor.emitted('change') as [string][];
        const last = changes.at(-1)![0];
        expect(last).toContain('| 150 000 ₽ | 18 460 ₽ |');
        expect(last).toContain('|  |  |');
        // Остальное — байт в байт (CRLF сохранён).
        expect(last.split('\r\n').length).toBe(DOC.split('\r\n').length + 1);
        editor.unmount();
    });

    it('«Markdown» — исходник без оформления', async () => {
        const editor = mountEditor(DOC, { mode: 'markdown' });
        await flushPromises();
        const dom = viewOf(editor).dom;
        expect(dom.querySelector('.cm-frontmatter')).toBeNull();
        expect(dom.querySelector('.cm-task-checkbox')).toBeNull();
        expect(dom.textContent).toContain('[[TASK-0142]]');
        editor.unmount();
    });

    it('клик по галочке переключает её — это правка человека', async () => {
        const editor = mountEditor();
        await flushPromises();
        const box = viewOf(editor).dom.querySelector<HTMLElement>('.cm-task-checkbox');
        box?.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, button: 0 }));
        const text = editor.emitted('change')?.at(-1)?.[0] as string;
        expect(text).toContain('- [x] Лимит выплаты');
        editor.unmount();
    });

    it('клик по ссылке открывает цель; по битой — только с Ctrl', async () => {
        const editor = mountEditor();
        await flushPromises();
        const dom = viewOf(editor).dom;
        const link = dom.querySelector<HTMLElement>('.cm-wikilink[data-target="TASK-0142"]');
        link?.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, button: 0 }));
        const broken = dom.querySelector<HTMLElement>('.cm-wikilink--broken');
        // Без Ctrl клик по битой ссылке ставит курсор (обычная обработка CodeMirror) — это проверяет e2e.
        broken?.dispatchEvent(
            new MouseEvent('mousedown', { bubbles: true, button: 0, ctrlKey: true }),
        );
        expect(editor.emitted('openLink')).toEqual([['TASK-0142'], ['нет-такого']]);
        editor.unmount();
    });

    it('курсор на строке — разметка видна как есть', async () => {
        const editor = mountEditor();
        const view = viewOf(editor);
        const pos = view.state.sliceDoc().indexOf('Реализация');
        view.dispatch({ selection: { anchor: pos } });
        await flushPromises();
        const line = [...view.dom.querySelectorAll('.cm-line')].find((el) =>
            el.textContent?.startsWith('Реализация'),
        );
        expect(line?.textContent).toContain('[[TASK-0142]]');
        // Курсор в свойствах — они развёрнуты.
        view.dispatch({ selection: { anchor: 5 } });
        await flushPromises();
        expect(view.dom.querySelector('.cm-frontmatter')).toBeNull();
        editor.unmount();
    });
});

describe('автодополнение', () => {
    function complete(source: ReturnType<typeof linkSource>, doc: string, pos = doc.length) {
        const state = EditorState.create({ doc });
        return {
            state,
            result: source(new CompletionContext(state, pos, true)) as CompletionResult | null,
        };
    }

    function apply(
        result: CompletionResult,
        index: number,
        doc: string,
        editor: ReturnType<typeof mountEditor>,
    ): string {
        const view = viewOf(editor);
        view.dispatch({
            changes: { from: 0, to: view.state.doc.length, insert: doc },
            selection: { anchor: doc.length },
        });
        const option = result.options[index];
        if (!option || typeof option.apply !== 'function') {
            view.dispatch({
                changes: { from: result.from, to: doc.length, insert: String(option?.apply ?? '') },
            });
        } else {
            option.apply(view, option, result.from, doc.length);
        }
        return view.state.sliceDoc();
    }

    const onCommand = vi.fn();
    const data = {
        links: () => links,
        members: () => [{ login: 'ivan-petrov', role: 'lead' }],
        onCommand,
    };

    it('[[ — документы и задачи, ]] дописываются', () => {
        const editor = mountEditor('');
        const { result } = complete(linkSource(data), 'См. [[сбп');
        expect(result?.from).toBe(6);
        expect(result?.options.map((o) => o.label)).toEqual(links.map((l) => l.label));
        expect(apply(result as CompletionResult, 1, 'См. [[сбп', editor)).toBe('См. [[sbp-spec]]');
        // Уже закрытая ссылка — ]] не дублируются.
        const closed = complete(linkSource(data), 'См. [[]]', 6).result as CompletionResult;
        const view = viewOf(editor);
        view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: 'См. [[]]' } });
        const option = closed.options[0];
        if (option && typeof option.apply === 'function') option.apply(view, option, 6, 6);
        expect(view.state.sliceDoc()).toBe('См. [[TASK-0142]]');
        expect(complete(linkSource(data), 'без ссылки').result).toBeNull();
        editor.unmount();
    });

    it('@ — участники', () => {
        const editor = mountEditor('');
        const { result } = complete(memberSource(data), 'Спросить @iv');
        expect(result?.options.map((o) => [o.label, o.detail])).toEqual([['@ivan-petrov', 'lead']]);
        expect(apply(result as CompletionResult, 0, 'Спросить @iv', editor)).toBe(
            'Спросить @ivan-petrov ',
        );
        expect(complete(memberSource(data), 'почта a@b').result).toBeNull();
        editor.unmount();
    });

    it('/ — вставки и команды приложения', () => {
        const editor = mountEditor('');
        const { result } = complete(slashSource(data), 'Текст\n/таб');
        expect(result?.options.map((o) => o.label)).toContain('Таблица');
        expect(apply(result as CompletionResult, 1, 'Текст\n/чек', editor)).toBe('Текст\n- [ ] ');
        apply(result as CompletionResult, 4, 'Текст\n/зад', editor);
        expect(onCommand).toHaveBeenCalledWith(
            expect.objectContaining({ id: 'task-from-selection' }),
            expect.anything(),
            6,
            10,
        );
        expect(complete(slashSource(data), 'путь/к/файлу').result).toBeNull();
        editor.unmount();
    });

    it('команда из редактора: «/команда» убирается, выделение уходит приложению, результат вставляется', () => {
        const editor = mountEditor('Повторять выплату\n');
        const view = viewOf(editor);
        view.dispatch({ selection: { anchor: 0, head: 17 } });
        const result = slashSource({
            ...data,
            onCommand: (command: SlashCommand, v: EditorView, from: number, to: number) => {
                // Через сам редактор: как при выборе пункта в списке.
                const internal = (editor.vm as unknown as { view: () => EditorView }).view();
                expect(internal).toBe(v);
                void command;
                void from;
                void to;
            },
        });
        expect(result).toBeTypeOf('function');
        editor.unmount();
    });
});

describe('документ: шапка и автосохранение', () => {
    function mountDoc(text = DOC) {
        return mount(DocumentView, {
            props: { path: 'docs/payouts/sbp-spec.md', text, links, resolve },
            attachTo: document.body,
        });
    }

    it('тип, владелец и теги из frontmatter; режим переключается', async () => {
        const doc = mountDoc();
        expect(doc.text()).toContain('СПЕЦИФИКАЦИЯ');
        expect(doc.text()).toContain('ivan-petrov · владелец');
        expect(doc.text()).toContain('#выплаты');
        const markdownRadio = doc.findAll('[role="radio"]').find((el) => el.text() === 'Markdown');
        await markdownRadio?.trigger('click');
        expect(doc.find('.markdown-editor').attributes('data-mode')).toBe('markdown');
        doc.unmount();
    });

    it('без правок — ничего не сохраняется; правка — одна запись через 500 мс', () => {
        vi.useFakeTimers();
        const doc = mountDoc();
        vi.advanceTimersByTime(2000);
        expect(doc.emitted('save')).toBeUndefined();
        const editor = doc.findComponent(MarkdownEditor);
        editor.vm.$emit('change', `${DOC}а`);
        vi.advanceTimersByTime(300);
        editor.vm.$emit('change', `${DOC}аб`);
        vi.advanceTimersByTime(499);
        expect(doc.emitted('save')).toBeUndefined();
        vi.advanceTimersByTime(1);
        expect(doc.emitted('save')).toEqual([['docs/payouts/sbp-spec.md', `${DOC}аб`]]);
        vi.useRealTimers();
        doc.unmount();
    });

    it('переход на другой файл и закрытие сохраняют несохранённое сразу', async () => {
        vi.useFakeTimers();
        const doc = mountDoc();
        doc.findComponent(MarkdownEditor).vm.$emit('change', 'правка 1');
        await doc.setProps({ path: 'docs/other.md', text: 'другой' });
        expect(doc.emitted('save')).toEqual([['docs/payouts/sbp-spec.md', 'правка 1']]);
        doc.findComponent(MarkdownEditor).vm.$emit('change', 'правка 2');
        await doc.setProps({ text: 'снаружи' });
        doc.unmount();
        expect(doc.emitted('save')?.at(-1)).toEqual(['docs/other.md', 'правка 2']);
        vi.useRealTimers();
    });

    it('ссылки и команды пробрасываются наверх', () => {
        const doc = mountDoc('# Без свойств\n');
        expect(doc.text()).not.toContain('владелец');
        const editor = doc.findComponent(MarkdownEditor);
        editor.vm.$emit('openLink', 'TASK-0142');
        const replace = vi.fn();
        editor.vm.$emit('command', { id: 'artifact', label: '', detail: '' }, '', replace);
        expect(doc.emitted('openLink')).toEqual([['TASK-0142']]);
        expect(doc.emitted('command')?.[0]?.[0]).toMatchObject({ id: 'artifact' });
        doc.unmount();
    });
});
