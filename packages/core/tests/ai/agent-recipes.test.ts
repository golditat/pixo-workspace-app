import { describe, expect, it } from 'vitest';

import { agentProblems, agentYaml } from '../../src/ai/agent-config';
import {
    AGENT_DRAFT_RETRIES,
    AGENT_DRAFT_SCHEMA,
    AGENT_RECIPES,
    agentDraftPrompt,
    applyRecipe,
    draftAgentForm,
    generateAgentDraft,
} from '../../src/ai/agent-recipes';

describe('каталог рецептов агентов (E-01)', () => {
    it('каждый рецепт собирается в форму без ошибок схемы', () => {
        const taken = new Set(['backlog-triage']);
        for (const recipe of AGENT_RECIPES) {
            const form = applyRecipe(recipe, taken);
            expect(form.name, recipe.id).not.toBe('');
            expect(agentProblems(form, agentYaml(form, null)), recipe.id).toEqual([]);
        }
    });

    it('имя файла из названия уникализируется, занятые ключи политики перебиваются рецептом', () => {
        const form = applyRecipe(AGENT_RECIPES[0]!, new Set(['dezhurnyi-po-beklogu']));
        expect(form.name).toBe('dezhurnyi-po-beklogu-2');
        expect(form.label).toBe('Дежурный по бэклогу');
        // Базовая форма всё запрещает; рецепт разрешает точечно.
        expect(form.policy['task.update.tags']).toBe('auto');
        expect(form.policy['task.update.status']).toBe('deny');
        expect(form.manual).toBe(false);
        expect(form.events).toEqual(['task.created']);
    });

    it('рецепт без событий и расписания — ручной запуск', () => {
        const recipe = AGENT_RECIPES.find((r) => r.id === 'standup-prep')!;
        const form = applyRecipe(recipe, new Set());
        expect(form.manual).toBe(true);
        expect(form.events).toEqual([]);
        expect(form.schedule).toBeNull();
    });
});

describe('черновик агента «словами» (E-01)', () => {
    const answer = {
        label: 'Агент релизов',
        events: ['pr.merged'],
        schedule: null,
        read: ['tasks/**'],
        write: ['tasks/**'],
        policy: { 'task.update.status': 'review' },
        maxChanges: 5,
        notify: ['maria'],
        instructions: 'После мёрджа PR переводи задачу в «Готово».',
    };

    it('корректный ответ даёт форму без ошибок схемы', () => {
        const result = draftAgentForm(answer, new Set());
        expect(result.ok).toBe(true);
        if (!result.ok) return;
        expect(result.form.label).toBe('Агент релизов');
        expect(result.form.name).toBe('agent-relizov');
        expect(result.form.events).toEqual(['pr.merged']);
        expect(result.form.manual).toBe(false);
        expect(result.form.policy['task.update.status']).toBe('review');
        expect(result.form.policy['task.update.tags']).toBe('deny');
        expect(result.form.maxChanges).toBe(5);
        expect(agentProblems(result.form, agentYaml(result.form, null))).toEqual([]);
    });

    it('дробный лимит округляется до хотя бы 1', () => {
        const result = draftAgentForm({ ...answer, maxChanges: 0.4 }, new Set());
        expect(result.ok).toBe(true);
        if (result.ok) expect(result.form.maxChanges).toBe(1);
    });

    it('без событий и расписания агент ручной; пустой schedule — null', () => {
        const result = draftAgentForm(
            { label: 'X', instructions: 'Y', events: [], schedule: '  ' },
            new Set(),
        );
        expect(result.ok).toBe(true);
        if (result.ok) {
            expect(result.form.manual).toBe(true);
            expect(result.form.schedule).toBeNull();
        }
    });

    it.each([
        [{ ...answer, events: ['task.deleted'] }, 'Неизвестное событие: task.deleted'],
        [
            { ...answer, policy: { 'task.update.tags': 'maybe' } },
            'Неизвестное решение политики: task.update.tags = maybe',
        ],
        [{ ...answer, maxChanges: 'много' }, 'Лимит изменений — число или null'],
        [{ ...answer, schedule: 5 }, 'Расписание — строка cron или null'],
        [{ instructions: 'Y' }, 'В ответе нет названия агента'],
        [{ label: 'X' }, 'В ответе нет инструкции агенту'],
        [null, 'В ответе нет названия агента'],
    ])('некорректный ответ → %s', (data, error) => {
        const result = draftAgentForm(data, new Set());
        expect(result).toEqual({ ok: false, error });
    });

    it('промпт содержит описание человека, занятые имена и схему ответа', () => {
        const prompt = agentDraftPrompt('  Проверяй PR и переводи задачи  ', [
            'digest',
            'statuses',
        ]);
        expect(prompt).toContain('Проверяй PR и переводи задачи');
        expect(prompt).toContain('digest, statuses');
        expect(prompt).toContain('task.update.status');
        expect(prompt.endsWith('Ответ — только JSON.')).toBe(true);
        expect(AGENT_DRAFT_SCHEMA.required).toEqual(['label', 'instructions']);
    });

    it('generateAgentDraft: ответ с первой попытки; ошибка уходит агенту в повтор', async () => {
        const good = { ...answer, label: 'Агент релизов' };
        const prompts: string[] = [];
        const run = (prompt: string): Promise<unknown> => {
            prompts.push(prompt);
            if (prompts.length === 1) return Promise.resolve({ label: '', instructions: '' });
            return Promise.resolve(good);
        };
        const result = await generateAgentDraft(run, 'Переводи задачи после мёрджа', ['x']);
        expect(result.ok).toBe(true);
        expect(result.attempts).toBe(2);
        expect(prompts[1]).toContain(
            'Прошлый ответ не прошёл проверку: В ответе нет названия агента',
        );

        const alwaysBad = () => Promise.resolve({});
        const bad = await generateAgentDraft(alwaysBad, 'x', []);
        expect(bad).toEqual({
            ok: false,
            error: 'В ответе нет названия агента',
            attempts: AGENT_DRAFT_RETRIES + 1,
        });
    });
});
