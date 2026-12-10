/* eslint-disable @typescript-eslint/require-await -- Packer.toBlob всегда асинхронен */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { beforeEach, describe, expect, it, vi } from 'vitest';

const tauri = vi.hoisted(() => ({ isTauri: vi.fn(() => false), invoke: vi.fn() }));
vi.mock('@tauri-apps/api/core', () => tauri);

import { buildXlsx, docxBlob, saveExport } from '../src/files/export';

const DEMO = join(__dirname, '../../../fixtures/workspace-demo');
const DOC = readFileSync(join(DEMO, 'docs/payouts/commission.md'), 'utf8');

beforeEach(() => {
    tauri.isTauri.mockReturnValue(false);
    tauri.invoke.mockReset();
});

describe('экспорт документов (E-05)', () => {
    it('Word: собирается из демо-документа, это docx-архив', async () => {
        const blob = await docxBlob(DOC);
        expect(blob.type).toBe(
            'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
        );
        expect(blob.size).toBeGreaterThan(1000);
    });

    it('Excel: таблицы документа — листы книги', async () => {
        const blob = buildXlsx(DOC);
        expect(blob.type).toContain('spreadsheetml');
        expect(blob.size).toBeGreaterThan(200);
    });

    it('сохранение: в веб-сборке — скачивание ссылкой', async () => {
        const urls: string[] = [];
        const revoke = vi.fn();
        vi.stubGlobal(
            'URL',
            Object.assign(URL, {
                createObjectURL: () => {
                    const url = 'blob:test';
                    urls.push(url);
                    return url;
                },
                revokeObjectURL: revoke,
            }),
        );
        const clicks: HTMLAnchorElement[] = [];
        vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (
            this: HTMLAnchorElement,
        ) {
            clicks.push(this);
        });
        const saved = await saveExport('отчёт.docx', new Blob(['x']));
        expect(saved).toBe('отчёт.docx');
        expect(clicks[0]?.download).toBe('отчёт.docx');
        expect(revoke).toHaveBeenCalledWith('blob:test');
        expect(tauri.invoke).not.toHaveBeenCalled();
        vi.unstubAllGlobals();
    });

    it('сохранение: в Tauri — Rust-команда, байты уходят целиком', async () => {
        tauri.isTauri.mockReturnValue(true);
        tauri.invoke.mockResolvedValue('/Users/demo/Downloads/отчёт.docx');
        const saved = await saveExport('отчёт.docx', new Blob([new Uint8Array([1, 2, 3])]));
        expect(saved).toBe('/Users/demo/Downloads/отчёт.docx');
        expect(tauri.invoke).toHaveBeenCalledWith('save_export', {
            name: 'отчёт.docx',
            bytes: new Uint8Array([1, 2, 3]),
        });
    });
});
