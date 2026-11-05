/// <reference types="vitest/config" />
import { fileURLToPath } from 'node:url';

import vue from '@vitejs/plugin-vue';
import { defineConfig } from 'vite';

import { version } from './package.json';

// Tauri ждёт dev-сервер на фиксированном порту (devUrl в src-tauri/tauri.conf.json).
const host = process.env.TAURI_DEV_HOST;

export default defineConfig({
    plugins: [vue()],
    resolve: {
        // Смысловому поиску хватает WASM на процессоре: сборка WebGPU тянет ещё 27 МБ wasm.
        alias: [{ find: /^onnxruntime-web\/webgpu$/, replacement: 'onnxruntime-web/wasm' }],
    },
    define: { __APP_VERSION__: JSON.stringify(version) },
    clearScreen: false,
    server: {
        port: 1420,
        strictPort: true,
        host: host ?? false,
        hmr: host ? { protocol: 'ws', host, port: 1421 } : undefined,
        watch: { ignored: ['**/src-tauri/**'] },
        // Веб-сборка читает fixtures/workspace-demo из корня монорепо.
        fs: { allow: [fileURLToPath(new URL('../..', import.meta.url))] },
    },
    envPrefix: ['VITE_', 'TAURI_ENV_'],
    // Воркер поиска грузит модель динамическим импортом — нужен формат ES (у IIFE нет чанков).
    worker: { format: 'es' },
    build: {
        target: 'es2022',
        sourcemap: Boolean(process.env.TAURI_ENV_DEBUG),
    },
    test: {
        name: 'desktop',
        environment: 'happy-dom',
        include: ['tests/**/*.test.ts'],
        setupFiles: ['tests/setup.ts'],
    },
});
