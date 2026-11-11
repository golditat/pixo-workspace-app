import {
    type Completion,
    type CompletionContext,
    type CompletionResult,
    type CompletionSource,
} from '@codemirror/autocomplete';
import type { EditorView } from '@codemirror/view';
import { type LinkOption, type MemberOption, SLASH_COMMANDS, type SlashCommand } from '@pixo/core';

export interface CompletionData {
    links: () => readonly LinkOption[];
    members: () => readonly MemberOption[];
    /** Команда без готовой вставки (артефакт, задача из выделения) — её выполняет приложение. */
    onCommand: (command: SlashCommand, view: EditorView, from: number, to: number) => void;
}

/** После `[[` — документы и задачи по нечёткому совпадению; закрывающие `]]` дописываются сами. */
export function linkSource(data: CompletionData): CompletionSource {
    return (context: CompletionContext): CompletionResult | null => {
        const before = context.matchBefore(/!?\[\[[^\]\n]*$/);
        if (!before) return null;
        const from = before.from + before.text.indexOf('[[') + 2;
        const closed = context.state.doc.sliceString(context.pos, context.pos + 2) === ']]';
        const options: Completion[] = data.links().map((option) => ({
            label: option.label,
            detail: option.detail,
            type: option.kind === 'task' ? 'class' : 'text',
            apply: (view, _completion, applyFrom, applyTo) => {
                view.dispatch({
                    changes: {
                        from: applyFrom,
                        to: applyTo,
                        insert: closed ? option.target : `${option.target}]]`,
                    },
                    selection: { anchor: applyFrom + option.target.length + 2 },
                    userEvent: 'input.complete',
                });
            },
        }));
        return { from, options, validFor: /^[^\]\n]*$/ };
    };
}

/** После `@` — участники пространства. */
export function memberSource(data: CompletionData): CompletionSource {
    return (context: CompletionContext): CompletionResult | null => {
        const before = context.matchBefore(/(?:^|[\s(])@[\w.-]*$/);
        if (!before) return null;
        const from = before.from + before.text.indexOf('@');
        const options: Completion[] = data.members().map((member) => ({
            label: `@${member.login}`,
            detail: member.role,
            type: 'variable',
            apply: `@${member.login} `,
        }));
        return { from, options, validFor: /^@[\w.-]*$/ };
    };
}

/** После `/` в начале строки или после пробела — команды. */
export function slashSource(data: CompletionData): CompletionSource {
    return (context: CompletionContext): CompletionResult | null => {
        const before = context.matchBefore(/(?:^|\s)\/[^\s/]*$/);
        if (!before) return null;
        // Фильтр — по тексту после «/»; при выборе команда заменяет и сам «/».
        const from = before.from + before.text.indexOf('/') + 1;
        const options: Completion[] = SLASH_COMMANDS.map((command) => ({
            label: command.label,
            detail: command.detail,
            type: 'keyword',
            apply: (view, _completion, applyFrom, applyTo) => {
                const slash = applyFrom - 1;
                if (command.insert !== undefined) {
                    view.dispatch({
                        changes: { from: slash, to: applyTo, insert: command.insert },
                        selection: { anchor: slash + command.insert.length },
                        userEvent: 'input.complete',
                    });
                } else {
                    data.onCommand(command, view, slash, applyTo);
                }
            },
        }));
        return { from, options, filter: true };
    };
}
