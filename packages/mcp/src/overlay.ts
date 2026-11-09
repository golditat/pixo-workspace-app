import type { WorkspaceFs } from './fs';

/**
 * Черновик поверх рабочей копии (запуск агента из приложения, P-33): чтение — сначала из
 * черновика, запись — только в него. Рабочая копия не меняется, пока человек не нажмёт «Применить».
 */
export class OverlayFs implements WorkspaceFs {
    constructor(
        private readonly base: WorkspaceFs,
        readonly draft: WorkspaceFs,
    ) {}

    list(): string[] {
        return [...new Set([...this.base.list(), ...this.draft.list()])].sort();
    }

    read(path: string): string | null {
        return this.draft.read(path) ?? this.base.read(path);
    }

    write(path: string, text: string): void {
        this.draft.write(path, text);
    }
}
