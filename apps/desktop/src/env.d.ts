/// <reference types="vite/client" />

declare module '*.vue' {
    import type { DefineComponent } from 'vue';

    const component: DefineComponent<object, object, unknown>;
    export default component;
}

/** Версия приложения из package.json — для трейлера коммитов `Workspace-Client: desktop/<версия>`. */
declare const __APP_VERSION__: string;

