import type { SemanticStatus } from './protocol';

/** Строка состояния смыслового поиска под результатами; выключен — ничего. */
export function semanticLabel(status: SemanticStatus): string | null {
    switch (status.state) {
        case 'off':
            return null;
        case 'loading':
            return `Смысловой поиск: скачиваем модель — ${status.percent} %. Пока ищем по словам.`;
        case 'indexing':
            return `Смысловой поиск: готово ${status.done} из ${status.total} фрагментов.`;
        case 'ready':
            return 'Ищем по словам и по смыслу.';
        case 'error':
            return `Смысловой поиск недоступен (${status.message}) — ищем по словам.`;
    }
}
