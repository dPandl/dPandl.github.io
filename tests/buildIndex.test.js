import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { buildIndex, IndexBuildError } from '../scripts/buildIndex.js';

function makeDir() {
    return fs.mkdtempSync(path.join(os.tmpdir(), 'projekte-'));
}
function write(dir, rel, content) {
    const file = path.join(dir, ...rel.split('/'));
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, content);
}
const app = (id, extra = {}) => JSON.stringify({ id, title: id, category: 'x', version: '1', ...extra });

test('baut den Index, hängt neue Ordner hinten an und erhält die vorhandene Reihenfolge', () => {
    const dir = makeDir();
    write(dir, 'b/projekt.json', app('b'));
    write(dir, 'a/projekt.json', app('a'));
    write(dir, 'index.json', JSON.stringify({ schema: 1, projects: [{ id: 'b', folder: 'b' }, { id: 'a', folder: 'a' }] }));
    write(dir, 'neu/projekt.json', app('neu', { icon: 'icon.png', screenshots: ['screenshots/s.png'], longDescription: 'lang', features: ['x'] }));
    write(dir, 'neu/icon.png', 'png');
    write(dir, 'neu/screenshots/s.png', 'png');
    const res = buildIndex({ dir });
    assert.deepEqual(res.entries.map((e) => e.folder), ['b', 'a', 'neu']);
    assert.deepEqual(res.added, ['neu']);
    const neu = res.entries[2];
    assert.equal(neu.icon, 'icon.png');
    assert.equal(neu.longDescription, 'lang');
    assert.equal(neu.screenshots, undefined, 'Details stehen nicht im Index');
    assert.equal(neu.features, undefined);
    assert.equal(JSON.parse(fs.readFileSync(path.join(dir, 'index.json'), 'utf8')).projects.length, 3);
    // zweiter Lauf ändert nichts
    assert.equal(buildIndex({ dir }).changed, false);
});

test('entfernte Ordner verschwinden aus dem Index', () => {
    const dir = makeDir();
    write(dir, 'a/projekt.json', app('a'));
    write(dir, 'index.json', JSON.stringify({ projects: [{ folder: 'weg' }, { folder: 'a' }] }));
    const res = buildIndex({ dir });
    assert.deepEqual(res.entries.map((e) => e.folder), ['a']);
    assert.deepEqual(res.removed, ['weg']);
});

test('bricht bei ungültigem JSON mit verständlicher Meldung ab und schreibt nichts', () => {
    const dir = makeDir();
    write(dir, 'a/projekt.json', '{ kaputt');
    assert.throws(() => buildIndex({ dir }), (err) => err instanceof IndexBuildError && /a\/projekt\.json: Ungültiges JSON/.test(err.message));
    assert.equal(fs.existsSync(path.join(dir, 'index.json')), false);
});

test('bricht bei fehlenden Bildern ab (inkl. falscher Groß-/Kleinschreibung)', () => {
    const dir = makeDir();
    write(dir, 'a/projekt.json', app('a', { icon: 'icon.png', screenshots: ['screenshots/Shot.png', 'https://example.com/x.png'] }));
    write(dir, 'a/screenshots/shot.png', 'x');
    try {
        buildIndex({ dir });
        assert.fail('hätte abbrechen müssen');
    } catch (err) {
        assert.ok(err instanceof IndexBuildError);
        assert.equal(err.problems.length, 2);
        assert.match(err.problems[0], /Bild "icon\.png" \(icon\) fehlt/);
        assert.match(err.problems[1], /screenshots\/Shot\.png/);
    }
});

test('Text-/Emoji-Icons und externe URLs sind erlaubt; doppelte IDs und fehlender Titel brechen ab', () => {
    const dir = makeDir();
    write(dir, 'a/projekt.json', app('a', { icon: '🎮', screenshots: ['https://example.com/x.png'] }));
    assert.equal(buildIndex({ dir, write: false }).entries.length, 1);
    write(dir, 'b/projekt.json', app('a'));
    write(dir, 'c/projekt.json', JSON.stringify({ id: 'c' }));
    try {
        buildIndex({ dir });
        assert.fail();
    } catch (err) {
        assert.ok(err.problems.some((p) => /"a" kommt in den Ordnern/.test(p)));
        assert.ok(err.problems.some((p) => /Pflichtfeld "title"/.test(p)));
    }
});
