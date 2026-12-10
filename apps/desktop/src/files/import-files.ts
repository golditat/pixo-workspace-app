import mammoth from 'mammoth';
import * as XLSX from 'xlsx';

/**
 * Импорт файлов (E-06): Word и Excel конвертируются в Markdown и попадают в пространство как
 * обычные документы — поиск, агенты и «Спросить» работают сразу, оригиналы не хранятся.
 */

export const IMPORT_ACCEPT = '.docx,.xlsx';
export const IMPORT_EXTENSIONS = ['docx', 'xlsx'] as const;

/** Название будущего документа: первое сообщение заголовка или имя файла. */
export function titleFromName(name: string): string {
    const base = name.slice(name.lastIndexOf('/') + 1).replace(/\.[^.]+$/, '');
    return base.replace(/[_-]+/g, ' ').trim();
}

/** Excel: каждый непустой лист — раздел с GFM-таблицей; даты — строками YYYY-MM-DD. */
function xlsxToMarkdown(name: string, bytes: Uint8Array): { title: string; markdown: string } {
    const book = XLSX.read(bytes, { type: 'array', cellDates: true });
    const out: string[] = [`# ${titleFromName(name)}`, ''];
    for (const sheetName of book.SheetNames) {
        const sheet = book.Sheets[sheetName];
        if (!sheet) continue;
        const rows = (
            XLSX.utils.sheet_to_json<unknown[]>(sheet, {
                header: 1,
                blankrows: false,
                raw: false,
                defval: '',
            }) as string[][]
        ).filter((row) => row.some((cell) => String(cell ?? '').trim() !== ''));
        if (rows.length === 0) continue;
        out.push(`## ${sheetName}`, '');
        const [header, ...body] = rows;
        const width = Math.max(header?.length ?? 0, ...body.map((r) => r.length));
        const pad = (row: string[]): string[] =>
            Array.from({ length: width }, (_, i) =>
                String(row[i] ?? '')
                    .replace(/\|/g, '\\|')
                    .trim(),
            );
        out.push(`| ${pad(header ?? []).join(' | ')} |`);
        out.push(`| ${Array.from({ length: width }, () => '---').join(' | ')} |`);
        for (const row of body) out.push(`| ${pad(row).join(' | ')} |`);
        out.push('');
    }
    return { title: titleFromName(name), markdown: out.join('\n') };
}

/** Простой HTML → Markdown для вывода mammoth: заголовки, списки, таблицы, выделения. */
export function htmlToMarkdown(html: string): string {
    const doc = new DOMParser().parseFromString(html, 'text/html');
    const walk = (node: Node): string => {
        if (node.nodeType === Node.TEXT_NODE) return node.textContent ?? '';
        if (node.nodeType !== Node.ELEMENT_NODE) return '';
        const el = node as Element;
        const kids = Array.from(el.childNodes).map(walk).join('');
        switch (el.tagName.toLowerCase()) {
            case 'h1':
            case 'h2':
            case 'h3':
            case 'h4':
            case 'h5':
            case 'h6':
                return `\n\n${'#'.repeat(Number(el.tagName[1]))} ${kids.trim()}\n\n`;
            case 'p':
                return kids.trim() ? `\n\n${kids.trim()}\n\n` : '';
            case 'br':
                return '\n';
            case 'strong':
            case 'b':
                return kids.trim() ? `**${kids.trim()}**` : '';
            case 'em':
            case 'i':
                return kids.trim() ? `*${kids.trim()}*` : '';
            case 'code':
                return kids.trim() ? `\`${kids}\`` : '';
            case 'a': {
                const href = el.getAttribute('href');
                return kids.trim() && href ? `[${kids.trim()}](${href})` : kids;
            }
            case 'li':
                return `\n- ${kids.trim()}`;
            case 'ul':
                return `\n\n${kids.trim()}\n\n`;
            case 'ol': {
                // Нумерация простая: порядок в обходе — как в документе.
                let n = 0;
                return `\n\n${Array.from(el.children)
                    .map((li) => ` ${++n}. ${walk(li).trim().replace(/^- /, '')}`)
                    .join('\n')}\n\n`;
            }
            case 'table': {
                const rows = Array.from(el.querySelectorAll('tr'));
                if (rows.length === 0) return '';
                const cellsOf = (tr: Element) =>
                    Array.from(tr.querySelectorAll('th,td'))
                        .map((c) => walk(c).trim().replace(/\|/g, '\\|'))
                        .filter((c) => c !== '');
                const header = cellsOf(rows[0]!);
                if (header.length === 0) return '';
                const width = header.length;
                const pad = (row: string[]): string =>
                    `| ${Array.from({ length: width }, (_, i) => row[i] ?? '').join(' | ')} |`;
                const out = [
                    pad(header),
                    `| ${Array.from({ length: width }, () => '---').join(' | ')} |`,
                ];
                for (const tr of rows.slice(1)) {
                    const cells = cellsOf(tr);
                    if (cells.length > 0) out.push(pad(cells));
                }
                return `\n\n${out.join('\n')}\n\n`;
            }
            case 'thead':
            case 'tbody':
                return kids;
            default:
                return kids;
        }
    };
    return walk(doc.body)
        .replace(/\n{3,}/g, '\n\n')
        .trim();
}

/** Word: mammoth → HTML → Markdown. */
async function docxToMarkdown(
    name: string,
    bytes: Uint8Array,
): Promise<{ title: string; markdown: string }> {
    // В Node mammoth ждёт `buffer`, в браузере — `arrayBuffer`.
    const { value } =
        typeof Buffer !== 'undefined'
            ? await mammoth.convertToHtml({ buffer: Buffer.from(bytes) })
            : await mammoth.convertToHtml({
                  arrayBuffer: (() => {
                      const copy = new ArrayBuffer(bytes.byteLength);
                      new Uint8Array(copy).set(bytes);
                      return copy;
                  })(),
              });
    const markdown = htmlToMarkdown(value);
    const heading = /^#\s+(.+)$/m.exec(markdown);
    return {
        title: heading?.[1]?.trim() || titleFromName(name),
        markdown: markdown || `# ${titleFromName(name)}\n`,
    };
}

/** Итог импорта: markdown готов; `warning` — если содержание не распознано. */
export async function convertFile(file: { name: string; bytes: Uint8Array }): Promise<{
    title: string;
    markdown: string;
    warning: string | null;
}> {
    const ext = file.name.slice(file.name.lastIndexOf('.') + 1).toLowerCase();
    if (ext === 'xlsx') {
        const result = xlsxToMarkdown(file.name, file.bytes);
        return {
            ...result,
            warning: result.markdown.includes('| --- |') ? null : 'В книге не нашлось таблиц',
        };
    }
    if (ext === 'docx') {
        const result = await docxToMarkdown(file.name, file.bytes);
        return { ...result, warning: null };
    }
    throw new Error('Поддерживаются файлы Word (.docx) и Excel (.xlsx)');
}
