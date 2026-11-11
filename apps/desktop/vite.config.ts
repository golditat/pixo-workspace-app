/// <reference types="vitest/config" />
import vue from '@vitejs/plugin-vue';
import { defineConfig } from 'vite';

// Tauri ждёт dev-сервер на фиксированном порту (devUrl в src-tauri/tauri.conf.json).
const host = process.env.TAURI_DEV_HOST;

export default defineConfig({
    plugins: [vue()],
    clearScreen: false,
    server: {
        port: 1420,
        strictPort: true,
        host: host ?? false,
        hmr: host ? { protocol: 'ws', host, port: 1421 } : undefined,
        watch: { ignored: ['**/src-tauri/**'] },
    },
    envPrefix: ['VITE_', 'TAURI_ENV_'],
    build: {
        target: 'es2022',
        sourcemap: Boolean(process.env.TAURI_ENV_DEBUG),
    },
    test: {
        name: 'desktop',
        environment: 'happy-dom',
        include: ['tests/**/*.test.ts'],
    },
});
