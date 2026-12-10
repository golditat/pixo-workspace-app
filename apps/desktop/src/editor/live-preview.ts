import { ensureSyntaxTree, syntaxTree } from '@codemirror/language';
import { type EditorState, Facet, type Range, RangeSet, StateField } from '@codemirror/state';
import {
    Decoration,
    type DecorationSet,
    EditorView,
    ViewPlugin,
    type ViewUpdate,
    WidgetType,
} from '@codemirror/view';
import type { SyntaxNode, Tree } from '@lezer/common';
import { editTable, findTableSpans, type TableOp } from '@pixo/core';

import { ChartWidget, MermaidWidget } from './blocks';

/** Есть ли файл по цели ссылки — битые ссылки подсвечиваются. */
export const linkResolver = Facet.define<(target: string) => boolean, (target: string) => boolean>({
    combine: (values) => values[0] ?? (() => true),
});

/** Клик по ссылке `[[…]]` в просмотре — открыть цель. */
export const linkOpener = Facet.define<(target: string) => void, (target: string) => void>({
    combine: (values) => values[0] ?? (() => {}),
});

/**
 * Встраивание артефакта `![[x.artifact]]` отдельной строкой — песочница (P-38). Функция монтирует
 * рамку в элемент и возвращает, как её убрать; нет функции — встраивание остаётся подписью.
 */
export type ArtifactMount = (target: string, el: HTMLElement) => () => void;
export const artifactMount = Facet.define<ArtifactMount, ArtifactMount | null>({
    combine: (values) => values[0] ?? null,
});

/** Строка — только встраивание артефакта: `![[x.artifact]]`; вернёт цель или `null`. */
export function artifactEmbedTarget(line: string): string | null {
    const match = /^\s*!\[\[([^\]|#\n]+\.artifact)(?:\|[^\]\n]*)?\]\]\s*$/.exec(line);
    return match?.[1]?.trim() ?? null;
}

const unmounts = new WeakMap<HTMLElement, () => void>();

class ArtifactWidget extends WidgetType {
    constructor(
        readonly target: string,
        readonly mount: ArtifactMount,
    ) {
        super();
    }
    override eq(other: ArtifactWidget): boolean {
        return other.target === this.target && other.mount === this.mount;
    }
    toDOM(): HTMLElement {
        const box = document.createElement('div');
        box.className = 'cm-artifact';
        unmounts.set(box, this.mount(this.target, box));
        return box;
    }
    override destroy(dom: HTMLElement): void {
        unmounts.get(dom)?.();
        unmounts.delete(dom);
    }
    override get estimatedHeight(): number {
        return 420;
    }
    // Клики и ввод внутри артефакта — его, а не редактора.
    override ignoreEvent(): boolean {
        return true;
    }
}

const WIKI = /(!?)\[\[([^\]|#\n]+)((?:#[^\]|\n]*)?)((?:\|[^\]\n]*)?)\]\]/g;
const HIDE = Decoration.replace({});

/** Строки, которых касается выделение: на них разметка видна как есть. */
function activeLines(state: EditorState): Set<number> {
    const lines = new Set<number>();
    for (const range of state.selection.ranges) {
        const from = state.doc.lineAt(range.from).number;
        const to = state.doc.lineAt(range.to).number;
        for (let n = from; n <= to; n += 1) lines.add(n);
    }
    return lines;
}

function onActiveLine(state: EditorState, active: Set<number>, from: number, to: number): boolean {
    const a = state.doc.lineAt(from).number;
    const b = state.doc.lineAt(to).number;
    for (let n = a; n <= b; n += 1) if (active.has(n)) return true;
    return false;
}

class CheckboxWidget extends WidgetType {
    constructor(readonly checked: boolean) {
        super();
    }
    override eq(other: CheckboxWidget): boolean {
        return other.checked === this.checked;
    }
    toDOM(): HTMLElement {
        const box = document.createElement('input');
        box.type = 'checkbox';
        box.checked = this.checked;
        box.className = 'cm-task-checkbox';
        box.setAttribute('aria-label', this.checked ? 'Выполнено' : 'Не выполнено');
        return box;
    }
    override ignoreEvent(): boolean {
        return false;
    }
}

class EmbedWidget extends WidgetType {
    constructor(readonly target: string) {
        super();
    }
    override eq(other: EmbedWidget): boolean {
        return other.target === this.target;
    }
    toDOM(): HTMLElement {
        const card = document.createElement('span');
        card.className = 'cm-embed';
        card.textContent = this.target.endsWith('.artifact')
            ? `Артефакт «${this.target.slice(0, -'.artifact'.length)}» — откроется в песочнице`
            : `Встраивание «${this.target}»`;
        return card;
    }
}

/** Строчное оформление: заголовки, выделение, код, ссылки, чек-боксы, встраивания. */
function inlineDecorations(view: EditorView): DecorationSet {
    const { state } = view;
    const active = activeLines(state);
    const resolve = state.facet(linkResolver);
    const ranges: Range<Decoration>[] = [];

    for (const { from, to } of view.visibleRanges) {
        syntaxTree(state).iterate({
            from,
            to,
            enter: (node) => {
                const name = node.name;
                const heading = /^ATXHeading(\d)$/.exec(name);
                if (heading) {
                    const line = state.doc.lineAt(node.from);
                    ranges.push(
                        Decoration.line({ class: `cm-heading cm-heading-${heading[1]}` }).range(
                            line.from,
                        ),
                    );
                    return;
                }
                if (onActiveLine(state, active, node.from, node.to)) return;
                if (name === 'HeaderMark') {
                    // Решётки и пробел после них.
                    const end =
                        state.doc.sliceString(node.to, node.to + 1) === ' ' ? node.to + 1 : node.to;
                    ranges.push(HIDE.range(node.from, end));
                } else if (
                    name === 'EmphasisMark' ||
                    name === 'CodeMark' ||
                    name === 'StrikethroughMark'
                ) {
                    if (node.node.parent?.name !== 'FencedCode')
                        ranges.push(HIDE.range(node.from, node.to));
                } else if (name === 'Emphasis') {
                    ranges.push(Decoration.mark({ class: 'cm-em' }).range(node.from, node.to));
                } else if (name === 'StrongEmphasis') {
                    ranges.push(Decoration.mark({ class: 'cm-strong' }).range(node.from, node.to));
                } else if (name === 'InlineCode') {
                    ranges.push(
                        Decoration.mark({ class: 'cm-inline-code' }).range(node.from, node.to),
                    );
                } else if (name === 'Strikethrough') {
                    ranges.push(Decoration.mark({ class: 'cm-strike' }).range(node.from, node.to));
                } else if (name === 'ListMark' && node.node.parent?.getChild('Task')) {
                    // У пункта с галочкой маркер списка не нужен — видна только галочка.
                    const end =
                        state.doc.sliceString(node.to, node.to + 1) === ' ' ? node.to + 1 : node.to;
                    ranges.push(HIDE.range(node.from, end));
                } else if (name === 'TaskMarker') {
                    const checked = /x/i.test(state.doc.sliceString(node.from, node.to));
                    ranges.push(
                        Decoration.replace({ widget: new CheckboxWidget(checked) }).range(
                            node.from,
                            node.to,
                        ),
                    );
                } else if (name === 'Link') {
                    linkDecorations(node.node, ranges);
                }
            },
        });

        // Ссылки [[…]] — не синтаксис Markdown, ищем их в тексте.
        const text = state.doc.sliceString(from, to);
        for (const match of text.matchAll(WIKI)) {
            const start = from + (match.index ?? 0);
            const end = start + match[0].length;
            const target = (match[2] ?? '').trim();
            if (insideCode(state, start)) continue;
            const isActive = onActiveLine(state, active, start, end);
            if (match[1] === '!' && !isActive) {
                // Артефакт отдельной строкой рисует блок песочницы (blockDecorations).
                if (
                    state.facet(artifactMount) &&
                    artifactEmbedTarget(state.doc.lineAt(start).text) !== null
                )
                    continue;
                ranges.push(
                    Decoration.replace({ widget: new EmbedWidget(target) }).range(start, end),
                );
                continue;
            }
            const broken = !resolve(target);
            const cls = `cm-wikilink${broken ? ' cm-wikilink--broken' : ''}`;
            ranges.push(
                Decoration.mark({
                    class: cls,
                    attributes: {
                        'data-target': target,
                        title: broken ? `Нет файла «${target}»` : target,
                    },
                }).range(start, end),
            );
            if (!isActive) {
                const alias = match[4] ?? '';
                const open = match[1]?.length ?? 0;
                ranges.push(HIDE.range(start, start + open + 2));
                if (alias) {
                    // [[цель|подпись]] — видна только подпись.
                    ranges.push(HIDE.range(start + open + 2, end - 2 - alias.length + 1));
                }
                ranges.push(HIDE.range(end - 2, end));
            }
        }
    }
    return Decoration.set(ranges, true);
}

function insideCode(state: EditorState, pos: number): boolean {
    for (
        let node: SyntaxNode | null = syntaxTree(state).resolveInner(pos, 1);
        node;
        node = node.parent
    ) {
        if (node.name === 'InlineCode' || node.name === 'FencedCode' || node.name === 'CodeText')
            return true;
    }
    return false;
}

/** [текст](адрес) — виден только текст. */
function linkDecorations(node: SyntaxNode, ranges: Range<Decoration>[]): void {
    const marks = [];
    for (let child = node.firstChild; child; child = child.nextSibling) {
        if (child.name === 'LinkMark' || child.name === 'URL') marks.push(child);
    }
    // [текст] без адреса — не ссылка (плейсхолдер вроде [СУММА]), оставляем как есть.
    if (!marks.some((m) => m.name === 'URL')) return;
    const close = marks.find((m, i) => i > 0 && m.name === 'LinkMark');
    if (marks[0]) ranges.push(HIDE.range(marks[0].from, marks[0].to));
    if (close) ranges.push(HIDE.range(close.from, node.to));
    ranges.push(Decoration.mark({ class: 'cm-md-link' }).range(node.from, node.to));
}

const inlinePlugin = ViewPlugin.fromClass(
    class {
        decorations: DecorationSet;
        constructor(view: EditorView) {
            this.decorations = inlineDecorations(view);
        }
        update(update: ViewUpdate): void {
            if (update.docChanged || update.viewportChanged || update.selectionSet) {
                this.decorations = inlineDecorations(update.view);
            }
        }
    },
    {
        decorations: (plugin) => plugin.decorations,
        eventHandlers: {
            mousedown(event, view) {
                const target = event.target as HTMLElement;
                if (target.classList.contains('cm-task-checkbox')) {
                    // Клик по галочке — правка человека: [ ] ↔ [x].
                    const pos = view.posAtDOM(target);
                    const marker = view.state.doc.sliceString(pos, pos + 3);
                    if (/^\[[ xX]\]$/.test(marker)) {
                        view.dispatch({
                            changes: {
                                from: pos + 1,
                                to: pos + 2,
                                insert: marker[1] === ' ' ? 'x' : ' ',
                            },
                            userEvent: 'input.toggle',
                        });
                    }
                    event.preventDefault();
                    return true;
                }
                // Клик по ссылке открывает цель; битую — только с Ctrl/⌘ (иначе ставим курсор, чтобы поправить).
                const link = target.closest<HTMLElement>('.cm-wikilink');
                const linkTarget = link?.dataset.target;
                const broken = link?.classList.contains('cm-wikilink--broken') ?? false;
                if (
                    linkTarget &&
                    event.button === 0 &&
                    (event.metaKey || event.ctrlKey || !broken)
                ) {
                    view.state.facet(linkOpener)(linkTarget);
                    event.preventDefault();
                    return true;
                }
                return false;
            },
        },
    },
);

class FrontmatterWidget extends WidgetType {
    constructor(readonly fields: number) {
        super();
    }
    override eq(other: FrontmatterWidget): boolean {
        return other.fields === this.fields;
    }
    toDOM(): HTMLElement {
        const el = document.createElement('div');
        el.className = 'cm-frontmatter';
        el.textContent = `Свойства документа · ${this.fields}`;
        return el;
    }
    override ignoreEvent(): boolean {
        return false;
    }
}

/** Событие правки таблицы (E-04): виджет посчитал новые строки, редактор применит замену. */
export const tableEditEvent = 'pixo-table-edit';
/** Клик мимо ячейки по виджету: курсор — к ближайшему краю таблицы. */
export const tableCursorEvent = 'pixo-table-cursor';

class TableWidget extends WidgetType {
    /** Живой элемент: события правки диспатчатся в него (редактор слушает контейнер). */
    private el: HTMLElement | null = null;

    constructor(
        readonly source: string,
        readonly from: number,
        readonly to: number,
    ) {
        super();
    }
    override eq(other: TableWidget): boolean {
        return other.source === this.source && other.from === this.from && other.to === this.to;
    }
    override ignoreEvent(): boolean {
        return false;
    }

    /** Применить операцию из core к таблице-источнику и доложить об этом редактору. */
    private apply(op: TableOp): void {
        const span = findTableSpans(this.source)[0];
        if (!span) return;
        const next = editTable(span, op);
        if (!next) return;
        const event = new CustomEvent(tableEditEvent, {
            bubbles: true,
            detail: { from: this.from, to: this.to, lines: next },
        });
        this.el?.dispatchEvent(event);
    }

    toDOM(): HTMLElement {
        const wrap = document.createElement('div');
        wrap.className = 'cm-table';
        this.el = wrap;
        // Клик по виджету не доходит до редактора: курсор ставим сами — к ближнему краю.
        wrap.addEventListener('mousedown', (e) => {
            const box = wrap.getBoundingClientRect();
            const side = e.clientY < box.top + box.height / 2 ? 'before' : 'after';
            wrap.dispatchEvent(
                new CustomEvent(tableCursorEvent, {
                    bubbles: true,
                    detail: { from: this.from, to: this.to, side },
                }),
            );
            e.preventDefault();
        });
        // Клик по таблице не должен ставить курсор внутрь: виджет тогда скрывается.
        wrap.addEventListener('mousedown', (e) => {
            e.preventDefault();
            e.stopPropagation();
        });

        // Тулбар: добавить строку или столбец в конец таблицы.
        const bar = document.createElement('div');
        bar.className = 'cm-table__bar';
        for (const [label, op] of [
            [
                '+ строка',
                { kind: 'add-row', after: findTableSpans(this.source)[0]?.rows.length ?? 0 },
            ],
            [
                '+ столбец',
                {
                    kind: 'add-col',
                    after: (findTableSpans(this.source)[0]?.header.length ?? 1) - 1,
                },
            ],
        ] as const) {
            const button = document.createElement('button');
            button.type = 'button';
            button.className = 'cm-table__add';
            button.textContent = label;
            button.addEventListener('click', () => this.apply(op));
            bar.appendChild(button);
        }
        wrap.appendChild(bar);

        const table = document.createElement('table');
        const lines = this.source.split('\n');
        lines.forEach((line, index) => {
            if (!line.trim().startsWith('|')) return;
            if (index === 1 && /^\s*\|?[\s:|-]+\|?\s*$/.test(line)) return;
            const rowIndex = index === 0 ? 0 : index - 1;
            const tr = document.createElement('tr');
            const cells = line
                .trim()
                .replace(/^\||\|$/g, '')
                .split('|');
            cells.forEach((cell, col) => {
                const td = document.createElement(index === 0 ? 'th' : 'td');
                td.textContent = cell.trim();
                td.className = 'cm-table__cell';
                // Двойной клик правит ячейку; одиночный отдаётся курсору редактора.
                td.addEventListener('dblclick', () => {
                    if (td.firstChild instanceof HTMLInputElement) return;
                    const input = document.createElement('input');
                    input.className = 'cm-table__input';
                    input.value = cell.trim();
                    td.textContent = '';
                    td.appendChild(input);
                    input.focus();
                    const commit = () => {
                        if (input.value !== cell.trim())
                            this.apply({
                                kind: 'set',
                                row: rowIndex,
                                col,
                                value: input.value.trim(),
                            });
                    };
                    input.addEventListener('blur', commit);
                    input.addEventListener('keydown', (e) => {
                        if (e.key === 'Enter') {
                            e.preventDefault();
                            input.blur();
                        }
                        if (e.key === 'Escape') {
                            input.removeEventListener('blur', commit);
                            td.textContent = cell.trim();
                        }
                    });
                });
                tr.appendChild(td);
            });
            // Кнопка удаления строки данных — в последней ячейке.
            if (index > 1) {
                const remove = document.createElement('button');
                remove.type = 'button';
                remove.className = 'cm-table__remove';
                remove.setAttribute('aria-label', `Удалить строку ${index - 1}`);
                remove.textContent = '×';
                remove.addEventListener('click', () =>
                    this.apply({ kind: 'remove-row', row: rowIndex }),
                );
                tr.lastElementChild?.appendChild(remove);
            }
            table.appendChild(tr);
        });
        wrap.appendChild(table);
        return wrap;
    }
}

/** Блоки: frontmatter свёрнут, таблицы отрисованы — пока курсор не внутри. */
function blockDecorations(state: EditorState): DecorationSet {
    const ranges: Range<Decoration>[] = [];
    // Полное дерево, если успеваем за 50 мс: frontmatter и таблицы свёрнуты с первого кадра.
    const tree = ensureSyntaxTree(state, state.doc.length, 50) ?? syntaxTree(state);
    const selected = (from: number, to: number) =>
        state.selection.ranges.some((r) => r.from <= to && r.to >= from);
    tree.iterate({
        enter: (node) => {
            if (node.name === 'Frontmatter') {
                const end = state.doc.lineAt(Math.max(node.to - 1, node.from)).to;
                if (!selected(node.from, end)) {
                    const fields = state.doc
                        .sliceString(node.from, end)
                        .split('\n')
                        .filter((line) => /^[A-Za-z_][\w-]*:/.test(line)).length;
                    ranges.push(
                        Decoration.replace({
                            widget: new FrontmatterWidget(fields),
                            block: true,
                        }).range(node.from, end),
                    );
                }
                return false;
            }
            const mount = state.facet(artifactMount);
            if (mount && node.name === 'Paragraph') {
                const line = state.doc.lineAt(node.from);
                const target = artifactEmbedTarget(line.text);
                if (target && line.to >= node.to && !selected(line.from, line.to))
                    ranges.push(
                        Decoration.replace({
                            widget: new ArtifactWidget(target, mount),
                            block: true,
                        }).range(line.from, line.to),
                    );
                if (target) return false;
            }
            if (node.name === 'Table') {
                const from = state.doc.lineAt(node.from).from;
                const to = state.doc.lineAt(node.to).to;
                // Таблица видна и с курсором внутри: правка ячеек — по двойному клику.
                ranges.push(
                    Decoration.replace({
                        widget: new TableWidget(state.doc.sliceString(from, to), from, to),
                        block: true,
                    }).range(from, to),
                );
                return false;
            }
            if (node.name === 'FencedCode') {
                const from = state.doc.lineAt(node.from).from;
                const to = state.doc.lineAt(node.to).to;
                const info = node.node.getChild('CodeInfo');
                const lang = info
                    ? state.doc.sliceString(info.from, info.to).trim().toLowerCase()
                    : '';
                if ((lang === 'mermaid' || lang === 'chart') && !selected(from, to)) {
                    // Схема и график (AR-1) — картинкой, пока курсор не внутри блока.
                    const first = state.doc.lineAt(from).number;
                    const last = state.doc.lineAt(to).number;
                    const closed =
                        /^\s*(```|~~~)\s*$/.test(state.doc.line(last).text) && last > first;
                    const body = state.sliceDoc(
                        state.doc.line(Math.min(first + 1, last)).from,
                        closed ? state.doc.line(last).from : to,
                    );
                    const widget =
                        lang === 'mermaid'
                            ? new MermaidWidget(body)
                            : new ChartWidget(body, state.sliceDoc());
                    ranges.push(Decoration.replace({ widget, block: true }).range(from, to));
                    return false;
                }
                for (let pos = node.from; pos <= node.to;) {
                    const line = state.doc.lineAt(pos);
                    ranges.push(Decoration.line({ class: 'cm-code-block' }).range(line.from));
                    pos = line.to + 1;
                }
                return false;
            }
            return undefined;
        },
    });
    return RangeSet.of(ranges, true);
}

interface BlockState {
    decorations: DecorationSet;
    /** Дерево, по которому посчитано: сменилось (разбор дошёл дальше) — пересчёт. */
    tree: Tree;
}

function blockState(state: EditorState): BlockState {
    return { decorations: blockDecorations(state), tree: syntaxTree(state) };
}

const blockField = StateField.define<BlockState>({
    // При создании поля языка может ещё не быть — тогда пересчёт на первой же транзакции.
    create: (state) => blockState(state),
    update: (value, tr) =>
        tr.docChanged || tr.selection || syntaxTree(tr.state) !== value.tree
            ? blockState(tr.state)
            : value,
    provide: (field) => EditorView.decorations.from(field, (value) => value.decorations),
});

/** Режим «Просмотр» (live preview, M2): текст файла тот же, меняется только отображение. */
export function livePreview() {
    return [inlinePlugin, blockField, EditorView.contentAttributes.of({ 'data-mode': 'preview' })];
}
