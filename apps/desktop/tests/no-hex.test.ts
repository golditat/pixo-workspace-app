import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';

import { expect, it } from 'vitest';

// Критерий P-02: ни одного hex-цвета в коде интерфейса. Сырые значения живут только в
// файлах токенов (src/styles/tokens). Stylelint ловит CSS, этот тест — ещё и шаблоны и TS.
const ROOT = join(import.meta.dirname, '..', 'src');
const TOKENS = join(ROOT, 'styles', 'tokens');
const HEX = /#[\da-f]{3,8}\b/gi;

function files(dir: string): string[] {
    return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
        const path = join(dir, entry.name);
        if (entry.isDirectory()) {
            return path === TOKENS ? [] : files(path);
        }
        return /\.(vue|ts|css)$/.test(entry.name) ? [path] : [];
    });
}

it('в src нет hex-цветов вне файлов токенов', () => {
    const found = files(ROOT).flatMap((path) =>
        (readFileSync(path, 'utf8').match(HEX) ?? []).map(
            (hex) => `${relative(ROOT, path)}: ${hex}`,
        ),
    );

    expect(found).toEqual([]);
});
