import { describe, expect, it } from 'vitest';

import { DEFAULT_AI, workspaceAi } from '../../src';

describe('workspaceAi', () => {
    it('читает модель, эмбеддинги и лимит', () => {
        const yml =
            'ai:\n  monthly_limit_rub: 10000\n  model: claude-sonnet-5-5\n  embeddings: off\n';
        expect(workspaceAi(yml)).toEqual({
            model: 'claude-sonnet-5-5',
            embeddings: 'off',
            monthlyLimitRub: 10000,
        });
    });

    it('нет файла, раздела или значения не того типа — по умолчанию', () => {
        expect(workspaceAi(null)).toBe(DEFAULT_AI);
        expect(workspaceAi('name: x\n')).toBe(DEFAULT_AI);
        expect(workspaceAi('ai: [1]\n')).toBe(DEFAULT_AI);
        expect(workspaceAi('ai: {\n')).toBe(DEFAULT_AI);
        expect(
            workspaceAi('ai:\n  model: "  "\n  embeddings: gpu\n  monthly_limit_rub: много\n'),
        ).toEqual(DEFAULT_AI);
    });
});
