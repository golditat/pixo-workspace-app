<script setup lang="ts">
import { autocompletion, closeBrackets, completionKeymap } from '@codemirror/autocomplete';
import { defaultKeymap, history, historyKeymap } from '@codemirror/commands';
import { markdown, markdownLanguage } from '@codemirror/lang-markdown';
import { yamlFrontmatter } from '@codemirror/lang-yaml';
import { syntaxHighlighting } from '@codemirror/language';
import { Compartment, EditorState, Transaction } from '@codemirror/state';
import { EditorView, keymap } from '@codemirror/view';
import {
    detectEol,
    type LinkOption,
    type MemberOption,
    type SlashCommand,
    splitMarkdown,
} from '@pixo/core';
import { onBeforeUnmount, onMounted, useTemplateRef, watch } from 'vue';

import { linkSource, memberSource, slashSource } from './completion';
import { tableCursorEvent, tableEditEvent } from './live-preview';
import {
    type ArtifactMount,
    artifactMount,
    linkOpener,
    linkResolver,
    livePreview,
} from './live-preview';
import { revealField, revealLine } from './reveal';
import { editorTheme, markdownHighlight } from './theme';
import type { EditorMode } from './types';

const {
    text,
    mode = 'preview',
    links = [],
    members = [],
    resolve = () => true,
    reveal = null,
    mountArtifact = null,
} = defineProps<{
    // Текст файла целиком, как на диске. Новый текст — новый документ (история правок сбрасывается).
    text: string;
    mode?: EditorMode;
    links?: readonly LinkOption[];
    members?: readonly MemberOption[];
    // Есть ли файл по цели ссылки — битые подсвечиваются.
    resolve?: (target: string) => boolean;
    // Перейти к строке (сноска «Спросить»); новый `nonce` — новый переход.
    reveal?: { line: number; nonce: number } | null;
    // Песочница для `![[x.artifact]]` в «Просмотре» (P-38); нет — встраивание подписью.
    mountArtifact?: ArtifactMount | null;
}>();

const emit = defineEmits<{
    // Только правки человека: открытие и смена режима файл не трогают.
    change: [text: string];
    command: [command: SlashCommand, selection: string, replace: (insert: string) => void];
    openLink: [target: string];
}>();

const host = useTemplateRef<HTMLElement>('host');
let view: EditorView | null = null;
/** Текст, который заменил набранный «/» (выделили и начали команду). */
let replacedBySlash = '';
const preview = new Compartment();
const links$ = new Compartment();

function linkExtensions() {
    return [
        linkResolver.of((target) => resolve(target)),
        linkOpener.of((target) => emit('openLink', target)),
        ...(mountArtifact ? [artifactMount.of(mountArtifact)] : []),
    ];
}

function createState(doc: string): EditorState {
    // Курсор — в начале тела: frontmatter в «Просмотре» свёрнут, пока человек сам туда не зайдёт.
    const parts = splitMarkdown(doc);
    // Позиция в CodeMirror: перевод строки — один символ, даже если в файле CRLF.
    const bodyStart = parts.yaml === null ? 0 : parts.head.replace(/\r\n/g, '\n').length;
    return EditorState.create({
        doc,
        selection: { anchor: bodyStart },
        extensions: [
            // Переводы строк — как в файле: иначе CRLF превратился бы в LF при первом сохранении.
            EditorState.lineSeparator.of(detectEol(doc)),
            history(),
            closeBrackets(),
            keymap.of([...completionKeymap, ...defaultKeymap, ...historyKeymap]),
            yamlFrontmatter({ content: markdown({ base: markdownLanguage }) }),
            syntaxHighlighting(markdownHighlight),
            EditorView.lineWrapping,
            editorTheme,
            revealField,
            EditorView.contentAttributes.of({ 'aria-label': 'Текст документа' }),
            autocompletion({
                override: [
                    linkSource({ links: () => links, members: () => members, onCommand }),
                    memberSource({ links: () => links, members: () => members, onCommand }),
                    slashSource({ links: () => links, members: () => members, onCommand }),
                ],
                icons: false,
            }),
            preview.of(mode === 'preview' ? livePreview() : []),
            links$.of(linkExtensions()),
            EditorView.updateListener.of((update) => {
                // Правка человека — транзакция с пометкой userEvent (ввод, удаление, отмена, автодополнение).
                const human = update.transactions.some(
                    (tr) => tr.docChanged && tr.annotation(Transaction.userEvent) !== undefined,
                );
                if (human) emit('change', update.state.sliceDoc());
                // Выделили текст и набрали «/» — запомнить заменённый текст для команды «задача из выделения».
                for (const tr of update.transactions) {
                    if (!tr.docChanged) continue;
                    const before = tr.startState.selection.main;
                    let typedSlash = false;
                    tr.changes.iterChanges((_fa, _ta, _fb, _tb, inserted) => {
                        typedSlash = inserted.toString() === '/';
                    });
                    if (tr.isUserEvent('input.type') && typedSlash && !before.empty) {
                        replacedBySlash = tr.startState.sliceDoc(before.from, before.to);
                    } else if (!tr.isUserEvent('input.type') && !tr.isUserEvent('delete.command')) {
                        // Пока набирают название команды — храним; любая другая правка — забываем.
                        replacedBySlash = '';
                    }
                }
            }),
        ],
    });
}

function onCommand(command: SlashCommand, editor: EditorView, from: number, to: number): void {
    // Убрать набранную «/команду», затем отдать приложению выделение и способ вставки результата.
    editor.dispatch({ changes: { from, to, insert: '' }, userEvent: 'delete.command' });
    const range = editor.state.selection.main;
    const selection = editor.state.sliceDoc(range.from, range.to) || replacedBySlash;
    replacedBySlash = '';
    emit('command', command, selection, (insert) => {
        const current = editor.state.selection.main;
        editor.dispatch({
            changes: { from: current.from, to: current.to, insert },
            selection: { anchor: current.from + insert.length },
            userEvent: 'input.command',
        });
    });
}

onMounted(() => {
    if (!host.value) return;
    view = new EditorView({ state: createState(text), parent: host.value });
    // Пустая транзакция: оформление блоков досчитается по уже готовому синтаксическому дереву.
    view.dispatch({});
    applyReveal();
    // Табличный редактор (E-04): виджет посчитал новые строки — применяем замену как правку.
    host.value.addEventListener(tableCursorEvent, (event) => {
        const detail = (event as CustomEvent<{ from: number; to: number; side: string }>).detail;
        if (!view) return;
        view.focus();
        const anchor = detail.side === 'before' ? Math.max(detail.from - 1, 0) : detail.to;
        view.dispatch({ selection: { anchor }, userEvent: 'select.table' });
    });
    host.value.addEventListener(tableEditEvent, (event) => {
        const detail = (event as CustomEvent<{ from: number; to: number; lines: string[] }>).detail;
        const current = view?.state;
        if (!view || !current) return;
        // Переводы строк таблицы — как в файле: смешанный EOL ломает разбор таблицы.
        const eol = view.state.sliceDoc(detail.from, detail.to).includes('\r\n') ? '\r\n' : '\n';
        const insert = detail.lines.join(eol);
        view.dispatch({
            changes: { from: detail.from, to: detail.to, insert },
            // Курсор — за таблицей: виджет виден, а не сырой источник под курсором.
            selection: {
                anchor: Math.min(detail.from + insert.length + 1, view.state.doc.length),
            },
            userEvent: 'input.table',
        });
    });
});

let revealed = 0;
function applyReveal(): void {
    if (!view || !reveal || reveal.nonce === revealed) return;
    if (revealLine(view, reveal.line)) revealed = reveal.nonce;
}

watch(() => reveal, applyReveal);

onBeforeUnmount(() => {
    view?.destroy();
    view = null;
});

watch(
    () => text,
    (next) => {
        // Свой же текст после сохранения не пересоздаёт редактор (курсор и история на месте).
        if (view && next !== view.state.sliceDoc()) {
            view.setState(createState(next));
            view.dispatch({});
            applyReveal();
        }
    },
);

watch(
    () => mode,
    (next) =>
        view?.dispatch({ effects: preview.reconfigure(next === 'preview' ? livePreview() : []) }),
);

watch(
    () => [links, resolve] as const,
    () => view?.dispatch({ effects: links$.reconfigure(linkExtensions()) }),
);

defineExpose({
    /** Текущий текст редактора — для проверок. */
    getText: () => view?.state.sliceDoc() ?? '',
    focus: () => view?.focus(),
    view: () => view,
});
</script>

<template>
    <div
        ref="host"
        class="markdown-editor"
        :data-mode="mode"
    />
</template>

<style scoped>
.markdown-editor {
    min-height: 0;
}
</style>
