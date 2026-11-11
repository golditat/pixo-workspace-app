import { Bot, FileText, ListOrdered, SquareKanban } from 'lucide-vue-next';
import type { Component } from 'vue';

/** Разделы приложения в левой полосе — по холсту макетов. */
export type SectionId = 'docs' | 'board' | 'backlog' | 'agents' | 'settings';

/** Готовые разделы настроек пространства (M10). */
export type SettingsTab = 'access' | 'agents';

export interface Section {
    id: SectionId;
    label: string;
    icon: Component;
}

export const MAIN_SECTIONS: readonly Section[] = [
    { id: 'docs', label: 'Документы', icon: FileText },
    { id: 'board', label: 'Задачи', icon: SquareKanban },
    { id: 'backlog', label: 'Бэклог', icon: ListOrdered },
    { id: 'agents', label: 'Агенты', icon: Bot },
];
