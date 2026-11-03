/** Версия формата файлов репозитория данных (`version` в `workspace.yml`). */
export const FORMAT_VERSION = 1;

/** Поддерживает ли эта сборка репозиторий данных с указанной версией формата. */
export function isSupportedFormatVersion(version: number): boolean {
    return Number.isInteger(version) && version >= 1 && version <= FORMAT_VERSION;
}
