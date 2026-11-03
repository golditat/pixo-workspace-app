import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';

export const FIXTURES = join(import.meta.dirname, '..', 'fixtures', 'round-trip');

/** Пути всех фикстур относительно корня репозитория данных, с `/`. */
export function fixturePaths(): string[] {
    return readdirSync(FIXTURES, { recursive: true, withFileTypes: true })
        .filter((entry) => entry.isFile())
        .map((entry) =>
            relative(FIXTURES, join(entry.parentPath, entry.name)).split('\\').join('/'),
        )
        .sort();
}

export function readFixture(path: string): string {
    return readFileSync(join(FIXTURES, path), 'utf8');
}

/** Строки, которые отличаются между двумя текстами (для проверки «маленького диффа»). */
export function changedLines(
    before: string,
    after: string,
): { removed: string[]; added: string[] } {
    const a = before.split('\n');
    const b = after.split('\n');
    return { removed: a.filter((l) => !b.includes(l)), added: b.filter((l) => !a.includes(l)) };
}
