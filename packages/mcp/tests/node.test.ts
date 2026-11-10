import { cpSync, mkdirSync, mkdtempSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { describe, expect, it } from 'vitest';

import { bundle } from '../scripts/bundle';
import { parseArgs } from '../src/cli';
import { FileJournal, NodeFs } from '../src/node';
import { editSection } from '../src/tools';

const DEMO = join(__dirname, '../../../fixtures/workspace-demo');

describe('диск', () => {
    it('список без .git, запись с папками, ссылка за пределы — отказ', () => {
        const root = mkdtempSync(join(tmpdir(), 'pixo-mcp-'));
        const outside = mkdtempSync(join(tmpdir(), 'pixo-outside-'));
        writeFileSync(join(outside, 'secret.md'), 'секрет');
        mkdirSync(join(root, '.git'));
        writeFileSync(join(root, '.git/config'), 'x');
        mkdirSync(join(root, 'docs'));
        writeFileSync(join(root, 'docs/a.md'), '# А');
        symlinkSync(outside, join(root, 'docs/link'));
        const fs = new NodeFs(root);
        expect(fs.list()).toEqual(['docs/a.md']);
        expect(fs.read('docs/a.md')).toBe('# А');
        expect(fs.read('docs/нет.md')).toBeNull();
        expect(() => fs.read('docs/link/secret.md')).toThrow('за пределы');
        expect(() => fs.write('docs/link/new.md', 'x')).toThrow('за пределы');
        fs.write('tasks/_drafts/x.md', 'черновик');
        expect(readFileSync(join(root, 'tasks/_drafts/x.md'), 'utf8')).toBe('черновик');
    });

    it('журнал — строки JSON', () => {
        const dir = mkdtempSync(join(tmpdir(), 'pixo-journal-'));
        const journal = new FileJournal(join(dir, 'run/journal.jsonl'));
        const entry = {
            time: '2026-11-09T10:00:00Z',
            tool: 'comment',
            path: 'comments/TASK-0001/x.md',
            action: 'comment.create',
            decision: 'auto' as const,
            reason: 'политика',
            why: 'спросил',
        };
        journal.append(entry);
        journal.append({ ...entry, why: 'ещё' });
        const lines = readFileSync(join(dir, 'run/journal.jsonl'), 'utf8').trim().split('\n');
        expect(lines.map((l) => (JSON.parse(l) as { why: string }).why)).toEqual([
            'спросил',
            'ещё',
        ]);
    });

    it('аргументы запуска', () => {
        expect(parseArgs(['--root', '/w', '--agent', 'triage'])).toEqual({
            root: '/w',
            actor: { kind: 'agent', name: 'triage' },
            journal: '/w/../.pixo-run/journal.jsonl',
            draft: null,
            config: null,
            events: null,
        });
        expect(
            parseArgs(['--root', '/w', '--as', 'ivan-petrov', '--journal', '/j.jsonl']).actor,
        ).toEqual({
            kind: 'person',
            login: 'ivan-petrov',
        });
        expect(() => parseArgs(['--root', '/w'])).toThrow('--agent <имя> и/или --as <логин>');
        expect(parseArgs(['--agent', 'a', '--as', 'b', '--draft', '/d'])).toMatchObject({
            actor: { kind: 'agent', name: 'a', login: 'b' },
            draft: '/d',
        });
    });
});

describe('правка раздела документа', () => {
    const doc =
        '---\ntitle: Док\n---\n# Док\n\n## Сроки\n\nСтарое.\n\n### Деталь\n\nВнутри.\n\n## Риски\n\nНет.\n';

    it('replace — до следующего заголовка того же уровня; подразделы внутри', () => {
        expect(editSection(doc, 'Сроки', 'Новое.', 'replace')).toBe(
            '---\ntitle: Док\n---\n# Док\n\n## Сроки\n\nНовое.\n\n## Риски\n\nНет.\n',
        );
        expect(editSection(doc, '## риски', 'Есть.\n\n', 'replace')).toBe(
            doc.replace('## Риски\n\nНет.\n', '## Риски\n\nЕсть.\n'),
        );
    });

    it('append, новый раздел, CRLF, код не путает', () => {
        expect(editSection(doc, 'Деталь', 'Ещё.', 'append')).toContain(
            '### Деталь\n\nВнутри.\n\nЕщё.\n\n## Риски',
        );
        expect(editSection(doc, 'Итоги', 'Готово.', 'append')).toBe(
            `${doc}\n## Итоги\n\nГотово.\n`,
        );
        const crlf = '# А\r\n\r\n## Б\r\n\r\nтекст\r\n';
        expect(editSection(crlf, 'Б', 'новый', 'replace')).toBe('# А\r\n\r\n## Б\r\n\r\nновый\r\n');
        const code = '## Код\n\n```\n## не заголовок\n```\n\n## После\n';
        expect(editSection(code, 'не заголовок', 'x', 'replace')).toBe(
            `${code.trimEnd()}\n\n## не заголовок\n\nx\n`,
        );
        expect(editSection(code, 'Код', 'y', 'replace')).toBe('## Код\n\ny\n\n## После\n');
    });
});

describe('workspace-mcp одним файлом по stdio', () => {
    it('собирается, запускается node и отвечает инструментами агента', async () => {
        const file = await bundle(join(tmpdir(), `workspace-mcp-${Date.now()}.mjs`));
        const root = mkdtempSync(join(tmpdir(), 'pixo-ws-'));
        cpSync(DEMO, root, { recursive: true });
        const journal = join(root, '../journal.jsonl');
        const client = new Client({ name: 'тест', version: '1.0.0' });
        await client.connect(
            new StdioClientTransport({
                command: process.execPath,
                args: [file, '--root', root, '--agent', 'triage', '--journal', journal],
                stderr: 'pipe',
            }),
        );
        const { tools } = await client.listTools();
        expect(tools).toHaveLength(7);
        const result = (await client.callTool({
            name: 'update_task',
            arguments: { id: 'TASK-0147', fields: { tags: ['акты'] }, why: 'Про акты.' },
        })) as { isError?: boolean };
        expect(result.isError).toBeFalsy();
        expect(readFileSync(join(root, 'tasks/TASK-0147.md'), 'utf8')).toContain('tags: [акты]');
        expect(readFileSync(journal, 'utf8')).toContain('"why":"Про акты."');
        await client.close();

        // Пробный запуск (P-36): конфиг из файла вместо agents/<имя>.yml, записи — в черновик.
        const run = mkdtempSync(join(tmpdir(), 'pixo-trial-'));
        const config = join(run, 'agent.yml');
        writeFileSync(
            config,
            'name: Проба\ninstructions: agents/triage.md\ntriggers: [{ manual: true }]\naccess: { read: ["tasks/**"], write: ["tasks/**"] }\ntools: [read_task, update_task]\npolicy: { task.update.status: auto, "*": deny }\n',
        );
        const trial = new Client({ name: 'тест', version: '1.0.0' });
        await trial.connect(
            new StdioClientTransport({
                command: process.execPath,
                args: [
                    file,
                    ...['--root', root, '--agent', 'triage', '--as', 'margarita-p'],
                    ...['--draft', join(run, 'draft'), '--config', config],
                    ...['--journal', join(run, 'journal.jsonl')],
                ],
                stderr: 'pipe',
            }),
        );
        expect((await trial.listTools()).tools.map((t) => t.name).sort()).toEqual([
            'read_task',
            'update_task',
        ]);
        const moved = (await trial.callTool({
            name: 'update_task',
            arguments: { id: 'TASK-0147', fields: { status: 'in-progress' }, why: 'Проба.' },
        })) as { isError?: boolean };
        expect(moved.isError).toBeFalsy();
        expect(readFileSync(join(run, 'draft/tasks/TASK-0147.md'), 'utf8')).toContain(
            'status: in-progress',
        );
        expect(readFileSync(join(root, 'tasks/TASK-0147.md'), 'utf8')).toContain('status: todo');
        expect(readFileSync(join(root, 'agents/triage.yml'), 'utf8')).not.toContain('Проба');
        await trial.close();
    }, 60_000);
});
