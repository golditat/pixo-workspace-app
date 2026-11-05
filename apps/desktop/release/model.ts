// Зеркало модели смыслового поиска (M5) в GitLab: файлы с Hugging Face → generic-пакет проекта
// релизов. Приложение качает модель сначала оттуда, при отказе — с Hugging Face.
// Запуск: pnpm release:model [--model Xenova/multilingual-e5-small] [--revision main]
// Переменные: GITLAB_RELEASES_TOKEN (api), GITLAB_RELEASES_PROJECT (pixo_pro/workspace-releases),
// GITLAB_URL (https://gitlab.com). Только встроенные модули Node: файл запускается node напрямую.
// Имена и список файлов — как в @pixo/search (`mirrorUrl`, `MODEL_FILES`); совпадение проверяет тест.

export const MODEL = 'Xenova/multilingual-e5-small';
export const FILES = [
    'config.json',
    'tokenizer.json',
    'tokenizer_config.json',
    'onnx/model_quantized.onnx',
] as const;

type Fetch = (url: string, init?: RequestInit) => Promise<Response>;

/** Адрес файла модели в generic-пакетах: `model-<владелец>__<имя>/<ревизия>/<путь с __>`. */
export function mirrorFileUrl(
    base: string,
    project: string,
    model: string,
    revision: string,
    file: string,
): string {
    const api = `${base.replace(/\/+$/, '')}/api/v4/projects/${encodeURIComponent(project)}`;
    const name = `model-${model.replace('/', '__')}`;
    return `${api}/packages/generic/${name}/${revision}/${file.replaceAll('/', '__')}`;
}

export interface MirrorOptions {
    base: string;
    project: string;
    token: string;
    model?: string;
    revision?: string;
    fetch?: Fetch;
    log?: (line: string) => void;
}

/** Скачать каждый файл с Hugging Face и выложить в пакет. Возвращает адреса в пакете. */
export async function mirrorModel(options: MirrorOptions): Promise<string[]> {
    const doFetch = options.fetch ?? fetch;
    const model = options.model ?? MODEL;
    const revision = options.revision ?? 'main';
    const urls: string[] = [];
    for (const file of FILES) {
        const source = `https://huggingface.co/${model}/resolve/${revision}/${file}`;
        const download = await doFetch(source);
        if (!download.ok) throw new Error(`Hugging Face: ${file} — ${download.status}`);
        const body = new Uint8Array(await download.arrayBuffer());
        const target = mirrorFileUrl(options.base, options.project, model, revision, file);
        const upload = await doFetch(target, {
            method: 'PUT',
            headers: {
                'PRIVATE-TOKEN': options.token,
                'content-type': 'application/octet-stream',
            },
            body,
        });
        if (!upload.ok)
            throw new Error(`GitLab: ${file} — ${upload.status} ${await upload.text()}`);
        options.log?.(`${file}: ${(body.byteLength / 1e6).toFixed(1)} МБ`);
        urls.push(target);
    }
    return urls;
}

function option(name: string): string | undefined {
    const index = process.argv.indexOf(name);
    return index >= 0 ? process.argv[index + 1] : undefined;
}

if (process.argv[1]?.endsWith('model.ts')) {
    const token = process.env.GITLAB_RELEASES_TOKEN;
    if (!token) {
        console.error(
            'Нужна переменная GITLAB_RELEASES_TOKEN (токен проекта релизов с правом api)',
        );
        process.exit(2);
    }
    mirrorModel({
        base: process.env.GITLAB_URL ?? 'https://gitlab.com',
        project: process.env.GITLAB_RELEASES_PROJECT ?? 'pixo_pro/workspace-releases',
        token,
        model: option('--model'),
        revision: option('--revision'),
        log: (line) => console.log(line),
    }).catch((error: unknown) => {
        // Токен в сообщениях не бывает: он только в заголовке запроса.
        console.error(error instanceof Error ? error.message : String(error));
        process.exit(1);
    });
}
