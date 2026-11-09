// workspace-mcp одним файлом: его запускает agent-run в CI и локальный агент человека обычным node.
// Модель эмбеддингов (transformers, onnxruntime) не входит: поиск в workspace-mcp — полнотекстовый.
import { fileURLToPath } from 'node:url';

import { build } from 'esbuild';

const root = fileURLToPath(new URL('..', import.meta.url));

export async function bundle(outfile = `${root}dist/workspace-mcp.mjs`): Promise<string> {
    await build({
        entryPoints: [`${root}src/cli.ts`],
        outfile,
        bundle: true,
        platform: 'node',
        format: 'esm',
        target: 'node20',
        legalComments: 'none',
        minify: true,
        external: ['@huggingface/transformers', 'onnxruntime-node', 'onnxruntime-web', 'sharp'],
        banner: {
            js: [
                '// Pixo Workspace workspace-mcp. Собрано из packages/mcp — не править руками.',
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
