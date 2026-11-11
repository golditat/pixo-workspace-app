const MONTHS: Record<string, number> = {
    jan: 1,
    feb: 2,
    mar: 3,
    apr: 4,
    may: 5,
    jun: 6,
    jul: 7,
    aug: 8,
    sep: 9,
    oct: 10,
    nov: 11,
    dec: 12,
    янв: 1,
    фев: 2,
    мар: 3,
    апр: 4,
    май: 5,
    мая: 5,
    июн: 6,
    июл: 7,
    авг: 8,
    сен: 9,
    окт: 10,
    ноя: 11,
    дек: 12,
};

function pad(n: number): string {
    return String(n).padStart(2, '0');
}

/**
 * Дата из выгрузки Jira → ISO UTC (`2026-10-28T13:40:00Z`). Форматы: `28/Oct/26 4:40 PM`,
 * `28/окт/26 16:40`, `2026-10-28 16:40`, `28.10.2026 16:40`, ISO. Время Jira — местное время
 * выгрузившего; `offsetMinutes` — его смещение от UTC (Москва — 180). Не дата — `null`.
 */
export function parseJiraDate(text: string, offsetMinutes = 0): string | null {
    const value = text.trim();
    if (value === '') return null;
    if (/^\d{4}-\d{2}-\d{2}T[\d:.]+(?:Z|[+-]\d{2}:?\d{2})$/.test(value)) {
        const ms = Date.parse(value);
        return Number.isNaN(ms) ? null : new Date(ms).toISOString().replace(/\.\d{3}Z$/, 'Z');
    }
    let y: number, mo: number, d: number;
    let rest: string;
    const named = /^(\d{1,2})[/ -]([A-Za-zА-Яа-яё]{3,})\.?[/ -](\d{4}|\d{2})(.*)$/.exec(value);
    const iso = /^(\d{4})-(\d{2})-(\d{2})(.*)$/.exec(value);
    const dotted = /^(\d{1,2})\.(\d{1,2})\.(\d{4}|\d{2})(.*)$/.exec(value);
    if (named) {
        const month = MONTHS[(named[2] ?? '').slice(0, 3).toLowerCase()];
        if (!month) return null;
        d = Number(named[1]);
        mo = month;
        y = Number(named[3]);
        rest = named[4] ?? '';
    } else if (iso) {
        y = Number(iso[1]);
        mo = Number(iso[2]);
        d = Number(iso[3]);
        rest = iso[4] ?? '';
    } else if (dotted) {
        d = Number(dotted[1]);
        mo = Number(dotted[2]);
        y = Number(dotted[3]);
        rest = dotted[4] ?? '';
    } else return null;
    if (y < 100) y += 2000;
    let h = 0;
    let mi = 0;
    let sec = 0;
    const time = /^\s+(\d{1,2}):(\d{2})(?::(\d{2}))?\s*(AM|PM)?\s*$/i.exec(rest);
    if (time) {
        h = Number(time[1]);
        mi = Number(time[2]);
        sec = Number(time[3] ?? 0);
        const ampm = time[4]?.toUpperCase();
        if (ampm === 'PM' && h < 12) h += 12;
        if (ampm === 'AM' && h === 12) h = 0;
    } else if (rest.trim() !== '') return null;
    if (mo < 1 || mo > 12 || h > 23 || mi > 59 || sec > 59) return null;
    // 31 февраля и подобное — не дата.
    if (new Date(Date.UTC(y, mo - 1, d)).getUTCMonth() !== mo - 1 || d < 1) return null;
    const ms = Date.UTC(y, mo - 1, d, h, mi, sec) - offsetMinutes * 60_000;
    const date = new Date(ms);
    return `${date.getUTCFullYear()}-${pad(date.getUTCMonth() + 1)}-${pad(date.getUTCDate())}T${pad(date.getUTCHours())}:${pad(date.getUTCMinutes())}:${pad(date.getUTCSeconds())}Z`;
}

/** Только день: `2026-11-12` (срок задачи). */
export function parseJiraDay(text: string): string | null {
    return parseJiraDate(text)?.slice(0, 10) ?? null;
}

/**
 * Разметка Jira (wiki) → Markdown: заголовки `h1.`, `*жирный*`, `_курсив_`, `{{код}}`,
 * блоки `{code}`/`{noformat}`, списки `#`, ссылки `[текст|url]`. Остальное — как есть.
 */
export function wikiToMarkdown(text: string): string {
    const lines = text.replace(/\r\n?/g, '\n').split('\n');
    const out: string[] = [];
    let inCode = false;
    for (const line of lines) {
        const fence = /^\s*\{(code|noformat)(?::([^}]*))?\}\s*$/.exec(line);
        if (fence) {
            if (inCode) out.push('```');
            else
                out.push(
                    `\`\`\`${(fence[2] ?? '').split('|')[0]?.replace(/^language=/, '') ?? ''}`,
                );
            inCode = !inCode;
            continue;
        }
        if (inCode) {
            out.push(line);
            continue;
        }
        let md = line;
        const heading = /^h([1-6])\.\s+(.*)$/.exec(md);
        if (heading) md = `${'#'.repeat(Number(heading[1]))} ${heading[2] ?? ''}`;
        else {
            md = md.replace(
                /^(\s*)(#+)\s+/,
                (_m, indent: string, marks: string) =>
                    `${indent}${'   '.repeat(marks.length - 1)}1. `,
            );
            md = md.replace(
                /^(\s*)(\*+)\s+/,
                (_m, indent: string, marks: string) =>
                    `${indent}${'  '.repeat(marks.length - 1)}- `,
            );
        }
        md = md.replace(/\{\{([^}]+)\}\}/g, '`$1`');
        md = md.replace(/\[([^|\]]+)\|([^\]]+)\]/g, '[$1]($2)');
        md = md.replace(/(^|[\s(])\*([^*\s][^*]*?)\*(?=[\s).,;:!?]|$)/g, '$1**$2**');
        md = md.replace(/(^|[\s(])_([^_\s][^_]*?)_(?=[\s).,;:!?]|$)/g, '$1*$2*');
        out.push(md);
    }
    if (inCode) out.push('```');
    return out.join('\n').trim();
}
