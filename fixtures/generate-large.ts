// Генерирует большое пространство для замеров НФТ (по умолчанию 10 000 файлов).
// Запуск: pnpm fixtures:large [--files 10000] [--seed 1] [--out fixtures/.generated/workspace-large]
import { rmSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';

import { generateLargeWorkspace, writeWorkspace } from './src';

const { values } = parseArgs({
    options: {
        files: { type: 'string', default: '10000' },
        seed: { type: 'string', default: '1' },
        out: {
            type: 'string',
            default: join(import.meta.dirname, '.generated', 'workspace-large'),
        },
    },
});

const out = resolve(values.out);
const started = performance.now();
const files = generateLargeWorkspace({ files: Number(values.files), seed: Number(values.seed) });
rmSync(out, { recursive: true, force: true });
writeWorkspace(out, files);
console.log(`${files.size} файлов → ${out} за ${Math.round(performance.now() - started)} мс`);
