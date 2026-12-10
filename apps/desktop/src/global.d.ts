import type { MemoryWorkspace } from './files/workspace-port';
import type { Proposal } from './import/propose';

declare global {
    interface Window {
        /** Демо-хранилище веб-сборки — e2e читают из него, что записано на «диск». */
        __pixoWorkspace?: MemoryWorkspace;
        __pixoPrintCalled?: boolean;
        /** Предложения (ветка + MR), созданные в веб-сборке, — для e2e. */
        __pixoProposals?: Proposal[];
    }
}

export {};
