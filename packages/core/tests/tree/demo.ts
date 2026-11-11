import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';

import type { TreeEntry } from '../../src';

const DEMO = join(import.meta.dirname, '..', '..', '..', '..', 'fixtures', 'workspace-demo');

/** Все файлы workspace-demo: путь и полный текст (как снимок из Rust, только без обрезки). */
export function demoEntries(): TreeEntry[] {
    return readdirSync(DEMO, { recursive: true, withFileTypes: true })
        .filter((e) => e.isFile())
        .map((e) => relative(DEMO, join(e.parentPath, e.name)).split('\\').join('/'))
        .sort()
        .map((path) => ({
            path,
            head: path.endsWith('.md') ? readFileSync(join(DEMO, path), 'utf8') : null,
        }));
}
