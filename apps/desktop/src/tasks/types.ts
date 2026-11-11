/** Запись ленты активности для показа. */
export interface ActivityView {
    key: string;
    kind: 'comment' | 'change';
    /** Имя человека или агента. */
    name: string;
    agent: boolean;
    when: string;
    /** Текст комментария или фразы изменений. */
    text: string;
}
