import type { MemoryWorkspace } from './files/workspace-port';

declare global {
    interface Window {
        /** Демо-хранилище веб-сборки — e2e читают из него, что записано на «диск». */
        __pixoWorkspace?: MemoryWorkspace;
    }
}

export {};
