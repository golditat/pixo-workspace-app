/** Цвета и размеры — только через токены PixoPro. Сырые значения живут лишь в файлах токенов. */
const TOKEN_FILES = ['**/styles/tokens/**', '**/tokens.{css,scss}'];

/** @type {import('stylelint').Config} */
export default {
    extends: ['stylelint-config-standard-scss', 'stylelint-config-recommended-vue/scss'],
    ignoreFiles: [
        '**/node_modules/**',
        '**/dist/**',
        '**/coverage/**',
        '**/src-tauri/**',
        // Копия tokens.json из ДС PixoPro один в один: её стиль задаёт ДС, а не мы.
        'apps/desktop/src/styles/tokens/tokens.css',
    ],
    rules: {
        'color-no-hex': true,
        'color-named': 'never',
        'unit-disallowed-list': ['px'],
        // БЭМ: block__element--modifier, части в kebab-case.
        'selector-class-pattern': [
            '^[a-z][a-z0-9]*(-[a-z0-9]+)*(__[a-z0-9]+(-[a-z0-9]+)*)?(--[a-z0-9]+(-[a-z0-9]+)*)?$',
            { message: 'Класс должен быть в БЭМ: block__element--modifier' },
        ],
    },
    overrides: [
        {
            files: TOKEN_FILES,
            rules: {
                'color-no-hex': null,
                'color-named': null,
                'unit-disallowed-list': null,
            },
        },
    ],
};
