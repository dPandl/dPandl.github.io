import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { saveDraft, loadDraft, clearDraft, buildDraft, getDraftConflicts, DRAFT_STORAGE_KEY } from '../src/utils/drafts.ts';
import { contentHash, iconFileName } from '../src/shared/projectModel.js';

class MemoryStorage {
    data = new Map<string, string>();
    quota = Infinity;
    getItem(k: string) { return this.data.has(k) ? this.data.get(k)! : null; }
    setItem(k: string, v: string) {
        if (v.length > this.quota) throw new Error('QuotaExceededError');
        this.data.set(k, v);
    }
    removeItem(k: string) { this.data.delete(k); }
}
let storage: MemoryStorage;
beforeEach(() => {
    storage = new MemoryStorage();
    (globalThis as any).localStorage = storage;
});

const app = (id: string, extra: any = {}): any => ({ id, folder: id, title: id, tagline: '', description: '', color: '#fff', category: 'x', version: '1', releaseDate: '', updatedDate: '', ...extra });
const png = new Uint8Array([137, 80, 78, 71, 1, 2, 3, 4]);
const pngUrl = `data:image/png;base64,${Buffer.from(png).toString('base64')}`;

test('v2-Entwurf enthält nur Geändertes, kann unverändert wiederhergestellt werden (inkl. Reihenfolge, neu, gelöscht)', async () => {
    const original = [app('a', { icon: 'icon.x.png' }), app('b'), app('c')];
    const list = [app('neu', { icon: pngUrl }), original[0], { ...original[1], tagline: 'geändert' }];
    assert.deepEqual(buildDraft(list, original).deleted, ['c']);
    assert.deepEqual(buildDraft(list, original).changed.map((p) => p.id), ['neu', 'b']);
    assert.ok(saveDraft(list, original).ok);

    const restored = await loadDraft(original);
    assert.deepEqual(restored!.map((p) => p.id), ['neu', 'a', 'b']);
    assert.equal(restored![2].tagline, 'geändert');
    assert.equal(restored![0].icon, pngUrl, 'neues Bild bleibt als Daten-URL im Entwurf');
});

test('Ohne Änderungen wird kein Entwurf gehalten', () => {
    const original = [app('a')];
    saveDraft([{ ...original[0], tagline: 'x' }], original);
    assert.ok(storage.getItem(DRAFT_STORAGE_KEY));
    saveDraft(original, original);
    assert.equal(storage.getItem(DRAFT_STORAGE_KEY), null);
});

test('Volles localStorage wird gemeldet (nicht verschluckt) und lässt vorhandenen Entwurf unangetastet', () => {
    const original = [app('a')];
    assert.ok(saveDraft([{ ...original[0], tagline: 'ok' }], original).ok);
    const before = storage.getItem(DRAFT_STORAGE_KEY);
    storage.quota = 10;
    const res = saveDraft([{ ...original[0], tagline: 'zu groß für den Speicher' }], original);
    assert.equal(res.ok, false);
    assert.match(res.error!, /Quota/);
    assert.equal(storage.getItem(DRAFT_STORAGE_KEY), before);
});

test('Alter Entwurf (komplette Liste mit Base64) funktioniert; unveränderte Bilder werden wieder zu Dateiverweisen', async () => {
    const hash = await contentHash(png);
    const name = iconFileName(hash, 'png');
    const original = [app('a', { icon: name }), app('b', { icon: 'icon.zzz.png' })];
    const legacy = [
        { ...app('a', { icon: pngUrl }), folder: undefined }, // Bild identisch zur Datei im Ordner
        app('b', { icon: pngUrl, tagline: 'neu' }) // anderes Bild + Textänderung
    ];
    storage.setItem(DRAFT_STORAGE_KEY, JSON.stringify(legacy));
    const restored = (await loadDraft(original))!;
    assert.equal(restored[0].icon, name);
    assert.equal(restored[0].folder, 'a');
    assert.equal(buildDraft(restored, original).changed.map((p) => p.id).join(), 'b', 'nur b gilt als geändert');
    assert.equal(restored[1].icon, pngUrl);
});

test('Kaputter Entwurf wird ignoriert; clearDraft räumt auf', async () => {
    storage.setItem(DRAFT_STORAGE_KEY, '{kaputt');
    assert.equal(await loadDraft([app('a')]), null);
    storage.setItem(DRAFT_STORAGE_KEY, '[]');
    assert.equal(await loadDraft([app('a')]), null);
    clearDraft();
    assert.equal(storage.getItem(DRAFT_STORAGE_KEY), null);
});

test('Entwurf wird nicht über eine inzwischen auf GitHub geänderte App gelegt; Kurzfassungen werden nie als Änderung gespeichert', async () => {
    const mk = (id: string, tagline: string, extra: any = {}) => ({ id, title: `T ${id}`, tagline, description: '', color: '#000', category: 'x', version: '1', releaseDate: '', updatedDate: '', ...extra });
    const original = [mk('a', 'alt'), mk('b', 'b')] as any[];
    saveDraft([mk('a', 'meine Änderung'), original[1]] as any[], original);
    const newer = [mk('a', 'fremde Änderung'), mk('b', 'b')] as any[];
    const restored = (await loadDraft(newer))!;
    assert.equal(restored.find((p: any) => p.id === 'a')!.tagline, 'fremde Änderung');
    assert.deepEqual(getDraftConflicts(), ['T a']);

    const summaries = [mk('a', 'alt', { summaryOnly: true, isFeatured: false })] as any[];
    assert.deepEqual(buildDraft(summaries, [mk('a', 'alt', { summaryOnly: true })] as any[]).changed, []);
});
