import type { TreeNode } from '@pixo/core';

/** Открытый диалог операции с файлом. */
export type FileDialog =
    | { kind: 'create'; folder: string; folderLabel: string }
    | { kind: 'folder'; folder: string; folderLabel: string }
    | { kind: 'rename'; node: TreeNode }
    | { kind: 'delete'; node: TreeNode; files: number; links: number; sources: string[] };
