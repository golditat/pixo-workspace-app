import { defineConfig } from 'vitest/config';

export default defineConfig({
    test: {
        projects: [
            {
                extends: false,
                test: {
                    name: 'packages',
                    environment: 'node',
                    include: ['packages/*/tests/**/*.test.ts', 'fixtures/tests/**/*.test.ts'],
                },
            },
            'apps/desktop/vite.config.ts',
        ],
        coverage: {
            provider: 'v8',
            include: ['packages/*/src/**/*.ts', 'fixtures/src/**/*.ts'],
            reporter: ['text', 'html', 'lcov'],
            thresholds: {
                lines: 80,
                functions: 80,
                branches: 80,
                statements: 80,
            },
        },
    },
});
