import { HighlightStyle } from '@codemirror/language';
import { EditorView } from '@codemirror/view';
import { tags } from '@lezer/highlight';

/** Редактор в токенах PixoPro: шрифт Manrope, цвета и отступы — только переменные. */
export const editorTheme = EditorView.theme({
    '&': { font: 'var(--text-body-lg)', color: 'var(--text-strong)', background: 'transparent' },
    '&.cm-focused': { outline: 'none' },
    '.cm-content': { padding: '0', caretColor: 'var(--primary)', fontFamily: 'var(--font-sans)' },
    '.cm-line': { padding: '0' },
    '.cm-scroller': { fontFamily: 'var(--font-sans)', lineHeight: 'inherit' },
    '.cm-cursor': { borderLeftColor: 'var(--primary)' },
    '&.cm-focused .cm-selectionBackground, .cm-selectionBackground, ::selection': {
        background: 'var(--primary-soft)',
    },
    '.cm-heading': { color: 'var(--ink)' },
    // Строка, к которой перешли по сноске «Спросить».
    '.cm-reveal': { background: 'var(--warning-bg-2)', transition: 'background 0.6s' },
    '.cm-heading-1': {
        font: 'var(--text-detail-title)',
        letterSpacing: 'var(--tracking-detail-title)',
    },
    '.cm-heading-2': {
        font: 'var(--text-card-section)',
        letterSpacing: 'var(--tracking-card-section)',
    },
    '.cm-heading-3, .cm-heading-4, .cm-heading-5, .cm-heading-6': {
        font: 'var(--text-card-title)',
    },
    '.cm-strong': { fontWeight: '800' },
    '.cm-em': { fontStyle: 'italic' },
    '.cm-strike': { textDecoration: 'line-through' },
    '.cm-inline-code': { background: 'var(--surface-subtle)', borderRadius: 'var(--radius-8)' },
    '.cm-code-block': { background: 'var(--surface-subtle)', font: 'var(--text-small)' },
    '.cm-md-link, .cm-wikilink': {
        color: 'var(--primary)',
        background: 'var(--primary-tint)',
        borderRadius: 'var(--radius-8)',
        fontWeight: '700',
        cursor: 'pointer',
    },
    '.cm-wikilink--broken': {
        color: 'var(--danger-text)',
        background: 'var(--danger-bg)',
        textDecoration: 'underline wavy',
    },
    '.cm-task-checkbox': {
        margin: '0 var(--space-8) 0 0',
        accentColor: 'var(--primary)',
        cursor: 'pointer',
    },
    '.cm-artifact': {
        contain: 'inline-size',
        padding: 'var(--space-8) 0',
        whiteSpace: 'normal',
        fontFamily: 'var(--font-sans)',
    },
    '.cm-embed': {
        display: 'inline-block',
        padding: 'var(--space-8) var(--space-12)',
        font: 'var(--text-small)',
        color: 'var(--primary-hover)',
        background: 'var(--primary-tint)',
        border: 'var(--line) solid var(--primary-muted)',
        borderRadius: 'var(--radius-12)',
    },
    '.cm-frontmatter': {
        display: 'inline-block',
        marginBottom: 'var(--space-8)',
        padding: 'var(--space-4) var(--space-10)',
        font: 'var(--text-caption)',
        color: 'var(--text-muted)',
        background: 'var(--surface-subtle)',
        borderRadius: 'var(--radius-pill)',
        cursor: 'pointer',
    },
    '.cm-table table': { borderCollapse: 'collapse', font: 'var(--text-body)', width: '100%' },
    '.cm-table th, .cm-table td': {
        padding: 'var(--space-12) var(--space-16)',
        borderTop: 'var(--line) solid var(--divider)',
        textAlign: 'left',
    },
    '.cm-table th': { font: 'var(--text-small)', fontWeight: '700', color: 'var(--text-muted)' },
    '.cm-mermaid': {
        display: 'flex',
        justifyContent: 'center',
        padding: 'var(--space-20)',
        background: 'var(--surface-subtle)',
        borderRadius: 'var(--radius-16)',
        font: 'var(--text-small)',
        color: 'var(--text-muted)',
    },
    '.cm-mermaid svg': { maxWidth: '100%', height: 'auto' },
    '.cm-chart': {
        margin: '0',
        padding: 'var(--space-16)',
        background: 'var(--surface-subtle)',
        borderRadius: 'var(--radius-16)',
    },
    '.cm-chart svg': { display: 'block', width: '100%', height: 'auto' },
    '.cm-chart__title': {
        font: 'var(--text-small)',
        fontWeight: '700',
        color: 'var(--ink)',
        marginBottom: 'var(--space-8)',
    },
    '.cm-chart__legend': {
        display: 'flex',
        gap: 'var(--space-16)',
        font: 'var(--text-caption)',
        color: 'var(--text-2)',
        marginBottom: 'var(--space-8)',
    },
    '.cm-chart__legend-item': {
        display: 'inline-flex',
        gap: 'var(--space-6)',
        alignItems: 'center',
    },
    '.cm-chart__swatch': {
        width: 'var(--space-10)',
        height: 'var(--space-10)',
        borderRadius: 'var(--radius-pill)',
    },
    '.cm-block-error': {
        padding: 'var(--space-12) var(--space-16)',
        font: 'var(--text-small)',
        color: 'var(--warning-text)',
        background: 'var(--warning-bg)',
        border: 'var(--line) solid var(--warning-border)',
        borderRadius: 'var(--radius-12)',
    },
    '.cm-tooltip.cm-tooltip-autocomplete': {
        background: 'var(--surface)',
        border: 'var(--line) solid var(--border)',
        borderRadius: 'var(--radius-12)',
        boxShadow: 'var(--shadow-float)',
        font: 'var(--text-small)',
    },
    '.cm-tooltip-autocomplete ul li[aria-selected]': {
        background: 'var(--primary-soft)',
        color: 'var(--ink)',
    },
    '.cm-completionDetail': { color: 'var(--text-muted)', fontStyle: 'normal' },
});

/** Подсветка разметки в режиме «Markdown». */
export const markdownHighlight = HighlightStyle.define([
    { tag: tags.heading, color: 'var(--ink)', fontWeight: '800' },
    { tag: tags.strong, fontWeight: '800' },
    { tag: tags.emphasis, fontStyle: 'italic' },
    { tag: [tags.link, tags.url], color: 'var(--primary)' },
    { tag: tags.monospace, background: 'var(--surface-subtle)' },
    { tag: [tags.meta, tags.processingInstruction, tags.comment], color: 'var(--text-muted)' },
    { tag: [tags.propertyName, tags.definition(tags.propertyName)], color: 'var(--violet-text)' },
]);
