import type { TreeNode } from '@pixo/core';

/** Открытый диалог операции с файлом. */
export type FileDialog =
    | { kind: 'create'; folder: string; folderLabel: string }
    | { kind: 'folder'; folder: string; folderLabel: string }
    | { kind: 'rename'; node: TreeNode }
    | { kind: 'delete'; node: TreeNode; files: number; links: number; sources: string[] };

/** Запись истории файла — как `HistoryEntry` из Rust. */
export interface HistoryEntry {
    commit: string;
    /** Путь файла в этом коммите (до переименования — старый). */
    path: string;
    author: string;
    email: string;
    /** Время коммита, секунды Unix. */
    time: number;
    summary: string;
    /** Имя агента из трейлера `Agent:`. */
    agent: string | null;
}
