// Один файл CLI без зависимостей: его кладут в репозиторий данных (.gitlab/pixo-policy.mjs)
// и запускают в GitLab CI обычным node.
import { fileURLToPath } from 'node:url';

import { build } from 'esbuild';

const root = fileURLToPath(new URL('..', import.meta.url));

export async function bundle(outfile = `${root}dist/pixo-policy.mjs`): Promise<string> {
    await build({
        entryPoints: [`${root}src/cli.ts`],
        outfile,
        bundle: true,
        platform: 'node',
        format: 'esm',
        target: 'node20',
        legalComments: 'none',
        minify: true,
        banner: {
            js: [
                '// Pixo Workspace policy-check. Собрано из packages/policy — не править руками.',
                // CommonJS-зависимости (yaml) внутри ESM-файла.
                "import { createRequire as __pixoRequire } from 'node:module';",
                'const require = __pixoRequire(import.meta.url);',
            ].join('\n'),
        },
    });
    return outfile;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
    console.log(await bundle());
}
