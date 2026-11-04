import type { Decision, PolicyReport } from './check';

const LABEL: Record<Decision, string> = {
    auto: '✅ можно',
    review: '👀 на утверждение',
    deny: '⛔ нельзя',
};

const SUMMARY: Record<Decision, string> = {
    auto: 'Все изменения разрешены.',
    review: 'Есть изменения, которым нужно утверждение.',
    deny: 'Есть запрещённые изменения — MR не может быть принят.',
};

function cell(text: string): string {
    return text.replace(/\|/g, '\\|').replace(/\n/g, ' ');
}

/** Таблица действий с решениями — для комментария к MR и вывода CLI (ТЗ, policy-check). */
export function formatReport(report: PolicyReport): string {
    const who = report.author
        ? `${report.author}${report.role ? ` (${report.role})` : ''}`
        : 'неизвестен';
    const lines = [
        `**policy-check: ${LABEL[report.decision]}** — автор ${who}. ${SUMMARY[report.decision]}`,
        '',
    ];
    if (report.actions.length === 0) return [...lines, 'Изменений нет.'].join('\n');
    lines.push('| Действие | Файл | Решение | Почему |', '| --- | --- | --- | --- |');
    for (const action of report.actions)
        lines.push(
            `| \`${action.name}\` | \`${cell(action.path)}\` | ${LABEL[action.decision]} | ${cell(action.reason)} |`,
        );
    return lines.join('\n');
}
