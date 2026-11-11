/** Файлы рабочей копии для workspace-mcp: в тестах — память, в работе — диск (`node.ts`). */
export interface WorkspaceFs {
    /** Все файлы, пути относительные с `/`, без `.git`. */
    list(): string[];
    read(path: string): string | null;
    write(path: string, text: string): void;
}

export class MemoryFs implements WorkspaceFs {
    readonly files: Map<string, string>;

    constructor(files: Record<string, string> | ReadonlyMap<string, string> = {}) {
        this.files =
            files instanceof Map
                ? new Map(files as ReadonlyMap<string, string>)
                : new Map(Object.entries(files as Record<string, string>));
    }

    list(): string[] {
        return [...this.files.keys()].sort();
    }

    read(path: string): string | null {
        return this.files.get(path) ?? null;
    }

    write(path: string, text: string): void {
        this.files.set(path, text);
    }
}

export class ToolError extends Error {
    constructor(message: string) {
        super(message);
        this.name = 'ToolError';
    }
}

/**
 * Путь из вызова инструмента → относительный путь рабочей копии. Отказ: пусто, абсолютный путь,
 * `..`, нулевой байт, `.git`. Обратные слэши и `./` нормализуются.
 */
export function normalizePath(input: string): string {
    const raw = input.replaceAll('\\', '/').trim();
    if (!raw || raw.includes('\0')) throw new ToolError('Пустой путь');
    if (raw.startsWith('/') || /^[a-zA-Z]:\//.test(raw))
        throw new ToolError(`Путь ${input} — абсолютный; нужен путь внутри пространства`);
    const parts = raw.split('/').filter((p) => p !== '' && p !== '.');
    if (parts.some((p) => p === '..'))
        throw new ToolError(`Путь ${input} выходит за пределы пространства`);
    if (parts[0] === '.git') throw new ToolError('Каталог .git недоступен');
    return parts.join('/');
}
