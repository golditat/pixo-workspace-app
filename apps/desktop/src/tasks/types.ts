/** Комментарий в ленте: что нужно для ответа, правки и удаления. */
export interface CommentView {
    path: string;
    /** Имя файла без `.md` — для `reply_to`. */
    stem: string;
    /** Исходный текст комментария (для правки). */
    body: string;
    /** Кому ответ: имя автора исходного комментария. */
    replyTo: string | null;
    edited: boolean;
    /** Можно править и удалять: автор или администратор. */
    canManage: boolean;
}

/** Запись ленты активности для показа. */
export interface ActivityView {
    key: string;
    kind: 'comment' | 'change' | 'code';
    /** Имя человека или агента. */
    name: string;
    agent: boolean;
    when: string;
    /** Текст комментария или фразы изменений. */
    text: string;
    comment?: CommentView;
    /** Событие кода (P-37): ссылка на ветку, коммит или MR. */
    url?: string | null;
}

/** Код задачи для карточки (P-37): плашка последнего MR и команда «Создать ветку». */
export interface TaskCodeView {
    chip: { text: string; url: string | null } | null;
    branch: string;
}
