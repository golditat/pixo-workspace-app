import { defineConfig, devices } from '@playwright/test';

// e2e идут по веб-сборке интерфейса (vite dev), без оболочки Tauri.
export default defineConfig({
    testDir: './e2e',
    fullyParallel: true,
    forbidOnly: Boolean(process.env.CI),
    retries: process.env.CI ? 1 : 0,
    reporter: process.env.CI ? [['github'], ['html', { open: 'never' }]] : 'list',
    use: {
        baseURL: 'http://localhost:1420',
        trace: 'retain-on-failure',
    },
    projects: [
        {
            name: 'chromium',
            use: { ...devices['Desktop Chrome'], viewport: { width: 1440, height: 900 } },
        },
    ],
    webServer: {
        command: 'npx vite --port 1420 --strictPort',
        url: 'http://localhost:1420',
        reuseExistingServer: !process.env.CI,
        timeout: 60_000,
    },
});
