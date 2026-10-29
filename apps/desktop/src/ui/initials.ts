/** Инициалы для аватара: первые буквы двух первых слов, «Иван Петров» → «ИП». */
export function initials(name: string): string {
    const words = name.trim().split(/\s+/).filter(Boolean);
    const letters = words.slice(0, 2).map((word) => word[0] ?? '');
    return letters.join('').toLocaleUpperCase('ru');
}
