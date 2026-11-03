import type { Document } from 'yaml';

/** Ошибка разбора файла; `line` — номер строки в файле, с 1. */
export interface FormatIssue {
    message: string;
    line?: number;
}

/** Ошибки YAML-документа; `lineOffset` — сколько строк файла стоит перед YAML. */
export function yamlIssues(doc: Document, lineOffset = 0): FormatIssue[] {
    return doc.errors.map((error) => {
        const line = error.linePos?.[0].line;
        const message = error.message.split('\n')[0] ?? error.message;
        return line === undefined ? { message } : { message, line: line + lineOffset };
    });
}
