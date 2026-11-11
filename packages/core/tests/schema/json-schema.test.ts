import { Validator } from '@cfworker/json-schema';
import { describe, expect, it } from 'vitest';

import { exportJsonSchemas, JSON_SCHEMA_ENTRIES, serializeJsonSchema } from '../../src';
import {
    access,
    agent,
    artifactMeta,
    comment,
    doc,
    sprint,
    task,
    withFields,
    workspace,
} from './examples';

const schemas = exportJsonSchemas();

describe('экспорт JSON Schema', () => {
    // Файлы в packages/core/schema — снапшоты. Обновить: pnpm schema:export.
    it.each(Object.keys(JSON_SCHEMA_ENTRIES) as (keyof typeof schemas)[])(
        'schema/%s.schema.json актуален',
        async (name) => {
            await expect(serializeJsonSchema(schemas[name])).toMatchFileSnapshot(
                `../../schema/${name}.schema.json`,
            );
        },
    );

    it('у каждой схемы есть заголовок и draft 2020-12', () => {
        for (const schema of Object.values(schemas)) {
            expect(schema.$schema).toBe('https://json-schema.org/draft/2020-12/schema');
            expect(schema.title).toBeTruthy();
        }
    });

    const cases = [
        ['workspace', workspace, withFields(workspace, { version: 2 })],
        ['access', access, { members: { a: { role: 'owner' } } }],
        ['agent', agent, withFields(agent, { tools: ['bash'] })],
        ['task', task, withFields(task, { title: 'Ок' })],
        ['comment', comment, withFields(comment, { author: undefined })],
        ['sprint', sprint, withFields(sprint, { status: 'done' })],
        ['doc', doc, withFields(doc, { type: 'rfc' })],
        ['artifact-meta', artifactMeta, withFields(artifactMeta, { kind: 'game' })],
    ] as const;

    it.each(cases)('JSON Schema %s совпадает с Zod на примерах', (name, valid, invalid) => {
        const validator = new Validator(schemas[name], '2020-12', false);
        expect(validator.validate(valid).valid).toBe(true);
        expect(validator.validate(invalid).valid).toBe(false);
    });
});
