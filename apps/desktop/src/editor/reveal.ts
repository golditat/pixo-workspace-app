import { StateEffect, StateField } from '@codemirror/state';
import { Decoration, type DecorationSet, EditorView } from '@codemirror/view';

// Переход к строке по сноске «Спросить»: курсор на начало строки, прокрутка, короткая подсветка.

/** Сколько держится подсветка строки. */
export const REVEAL_MS = 2000;

const flash = StateEffect.define<number | null>();

const flashLine = Decoration.line({ class: 'cm-reveal' });

/** Подсвеченная строка (позиция её начала) или ничего. */
export const revealField = StateField.define<DecorationSet>({
    create: () => Decoration.none,
    update(value, tr) {
        let next = value.map(tr.changes);
        for (const effect of tr.effects) {
            if (!effect.is(flash)) continue;
            next =
                effect.value === null
                    ? Decoration.none
                    : Decoration.set([flashLine.range(effect.value)]);
        }
        return next;
    },
    provide: (field) => EditorView.decorations.from(field),
});

/**
 * Перейти к строке (с 1; пустые строки пропускаются). Строки ещё нет (текст не загрузился) — `false`, позовут снова.
 */
export function revealLine(view: EditorView, line: number): boolean {
    const { doc } = view.state;
    if (line < 1 || line > doc.lines) return false;
    // Фрагмент может начинаться с пустой строки после заголовка — подсвечиваем первую с текстом.
    let target = line;
    while (target < doc.lines && doc.line(target).text.trim() === '') target += 1;
    const from = doc.line(target).from;
    view.dispatch({
        selection: { anchor: from },
        effects: [EditorView.scrollIntoView(from, { y: 'start', yMargin: 48 }), flash.of(from)],
    });
    setTimeout(() => {
        // Редактор могли закрыть, пока шёл таймер.
        if (view.dom.isConnected) view.dispatch({ effects: flash.of(null) });
    }, REVEAL_MS);
    return true;
}
