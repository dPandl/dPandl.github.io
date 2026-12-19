import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { FakeGithub } from './helpers/fakeGithub.ts';
import {
    loadAdminSnapshot,
    prepareChanges,
    publishChanges,
    getTargets,
    verifyAdminAccess,
    ConflictError,
    type BranchTarget
} from '../src/services/githubAdminService.ts';
import { serializeIndex, serializeProject, toIndexEntry, contentHash, iconFileName, screenshotFileName } from '../src/shared/projectModel.js';

const ctx = { token: 'ghp_testtoken' };
const MAIN = getTargets()[0];
const TARGETS = getTargets();

const dataUrl = (bytes: number[], mime = 'image/png') => `data:${mime};base64,${Buffer.from(bytes).toString('base64')}`;
const PNG_A = [137, 80, 78, 71, 1, 2, 3];
const PNG_B = [137, 80, 78, 71, 9, 9, 9, 9];
const PNG_C = [137, 80, 78, 71, 5, 5];

function baseApp(id: string, extra: Record<string, unknown> = {}) {
    return {
        id,
        title: `App ${id}`,
        tagline: 'Tagline',
        description: '',
        color: '#8b5cf6',
        category: 'Tools',
        version: '1.0.0',
        releaseDate: '01.01.2026',
        updatedDate: '01.01.2026',
        ...extra
    };
}

/** main + gh-pages mit zwei Apps (app-a mit Icon + Screenshot, app-b ohne Bilder) */
function seedRepo(gh: FakeGithub) {
    const appA = baseApp('app-a', { icon: 'icon.aaaaaaaaaa.png', screenshots: ['screenshots/s1.png'] });
    const appB = baseApp('app-b');
    const files = (prefix: string) => ({
        [`${prefix}index.json`]: serializeIndex([toIndexEntry(appA as any, 'app-a'), toIndexEntry(appB as any, 'app-b')]),
        [`${prefix}app-a/projekt.json`]: serializeProject(appA),
        [`${prefix}app-a/icon.aaaaaaaaaa.png`]: new Uint8Array(PNG_A),
        [`${prefix}app-a/screenshots/s1.png`]: new Uint8Array(PNG_B),
        [`${prefix}app-b/projekt.json`]: serializeProject(appB)
    });
    gh.createBranch('main', { ...files('public/projects/'), 'src/App.tsx': 'code' });
    gh.createBranch('gh-pages', { ...files('projects/'), CNAME: 'by-dp.de', 'index.html': '<html>' });
}

let gh: FakeGithub;
const realFetch = globalThis.fetch;
beforeEach(() => {
    gh = new FakeGithub();
    seedRepo(gh);
    globalThis.fetch = gh.fetch as any;
});
afterEach(() => {
    globalThis.fetch = realFetch;
});

const indexOf = (branch: string, prefix: string) => JSON.parse(gh.text(branch, `${prefix}index.json`)!).projects as any[];

async function load(target: BranchTarget = MAIN) {
    const snap = await loadAdminSnapshot(ctx, target);
    return snap;
}

test('Laden: Reihenfolge aus index.json, Ordner, Basis-SHAs, unveränderliche Bild-URL', async () => {
    const snap = await load();
    assert.deepEqual(snap.projects.map((p) => p.id), ['app-a', 'app-b']);
    assert.equal(snap.projects[0].folder, 'app-a');
    assert.equal(snap.projects[0].icon, 'icon.aaaaaaaaaa.png');
    assert.ok(snap.baseShas['app-a']);
    assert.match(snap.imageBase, /^https:\/\/raw\.githubusercontent\.com\/dPandl\/dPandl\.github\.io\/[0-9a-f]{40}\/public\/projects\/$/);
});

test('Neue App mit Bildern: je Branch genau ein Commit, richtige Pfade, Index vorn, Fremdes unberührt, nie Force', async () => {
    const snap = await load();
    const mainBefore = gh.commitCount('main');
    const pagesBefore = gh.commitCount('gh-pages');
    const untouchedBefore = gh.text('main', 'public/projects/app-b/projekt.json');

    const next = [
        { ...baseApp('mein-spiel'), title: 'Mein Spiel', icon: dataUrl(PNG_C), screenshots: [dataUrl(PNG_A), dataUrl(PNG_B)] } as any,
        ...snap.projects
    ];
    const changes = await prepareChanges(snap.projects, next, snap.baseShas);
    assert.equal(changes.length, 1);
    const res = await publishChanges(ctx, TARGETS, changes, 'Web Admin: Neu: Mein Spiel');

    assert.ok(res.ok);
    assert.deepEqual(res.results.map((r) => r.status), ['committed', 'committed']);
    assert.equal(gh.commitCount('main'), mainBefore + 1);
    assert.equal(gh.commitCount('gh-pages'), pagesBefore + 1);

    const iconName = iconFileName(await contentHash(new Uint8Array(PNG_C)), 'png');
    const shot1 = screenshotFileName(await contentHash(new Uint8Array(PNG_A)), 'png');
    for (const [branch, prefix] of [['main', 'public/projects/'], ['gh-pages', 'projects/']] as const) {
        const files = gh.files(branch);
        assert.deepEqual([...files.get(`${prefix}mein-spiel/${iconName}`)!], PNG_C, `${branch}: Icon bytegleich`);
        assert.deepEqual([...files.get(`${prefix}mein-spiel/${shot1}`)!], PNG_A);
        const projekt = JSON.parse(gh.text(branch, `${prefix}mein-spiel/projekt.json`)!);
        assert.equal(projekt.icon, iconName);
        assert.equal(projekt.screenshots.length, 2);
        assert.ok(!JSON.stringify(projekt).includes('data:'), 'keine Base64-Daten in projekt.json');
        assert.equal(projekt.folder, undefined);
        const idx = indexOf(branch, prefix);
        assert.deepEqual(idx.map((e) => e.id), ['mein-spiel', 'app-a', 'app-b']);
        assert.equal(idx[0].folder, 'mein-spiel');
        assert.equal(idx[0].screenshots, undefined, 'Index enthält keine Screenshots');
    }
    // fremde Dateien unverändert
    assert.equal(gh.text('main', 'public/projects/app-b/projekt.json'), untouchedBefore);
    assert.equal(gh.text('main', 'src/App.tsx'), 'code');
    assert.equal(gh.text('gh-pages', 'CNAME'), 'by-dp.de');
    // Reihenfolge main -> gh-pages, kein Force
    const patches = gh.requests('PATCH');
    assert.deepEqual(patches.map((p) => p.path), ['/git/refs/heads/main', '/git/refs/heads/gh-pages']);
    assert.ok(patches.every((p) => p.body.force === false));
    assert.equal(gh.commits.get(gh.branches.get('main')!)!.message, 'Web Admin: Neu: Mein Spiel');
});

test('Textänderung: nur projekt.json + index.json im Commit, Bilder bleiben unangetastet', async () => {
    const snap = await load();
    const before = new Map(gh.files('main'));
    const next = snap.projects.map((p) => (p.id === 'app-a' ? { ...p, tagline: 'Neu' } : p));
    const changes = await prepareChanges(snap.projects, next, snap.baseShas);
    await publishChanges(ctx, TARGETS, changes, 'msg');

    const after = gh.files('main');
    const changed = [...after].filter(([p, b]) => !before.has(p) || Buffer.compare(before.get(p)!, b) !== 0).map(([p]) => p).sort();
    assert.deepEqual(changed, ['public/projects/app-a/projekt.json', 'public/projects/index.json']);
    assert.equal(JSON.parse(gh.text('main', 'public/projects/app-a/projekt.json')!).tagline, 'Neu');
    assert.equal(indexOf('main', 'public/projects/')[0].tagline, 'Neu');
});

test('Bild ersetzen: neue Datei mit Hash im Namen, alte Datei wird gelöscht, Verweise aktualisiert', async () => {
    const snap = await load();
    const next = snap.projects.map((p) => (p.id === 'app-a' ? { ...p, icon: dataUrl(PNG_C), screenshots: ['screenshots/s1.png', dataUrl(PNG_A)] } : p));
    const changes = await prepareChanges(snap.projects, next, snap.baseShas);
    assert.deepEqual(changes[0].removeFiles, ['icon.aaaaaaaaaa.png']);
    await publishChanges(ctx, TARGETS, changes, 'msg');

    const newIcon = iconFileName(await contentHash(new Uint8Array(PNG_C)), 'png');
    for (const [branch, prefix] of [['main', 'public/projects/'], ['gh-pages', 'projects/']] as const) {
        const files = gh.files(branch);
        assert.ok(!files.has(`${prefix}app-a/icon.aaaaaaaaaa.png`), `${branch}: altes Icon gelöscht`);
        assert.ok(files.has(`${prefix}app-a/${newIcon}`), `${branch}: neues Icon vorhanden`);
        assert.ok(files.has(`${prefix}app-a/screenshots/s1.png`), `${branch}: nicht ersetzter Screenshot bleibt`);
        assert.equal(indexOf(branch, prefix)[0].icon, newIcon);
    }
    assert.notEqual(newIcon, 'icon.aaaaaaaaaa.png');
});

test('Screenshot entfernen löscht die Datei', async () => {
    const snap = await load();
    const next = snap.projects.map((p) => (p.id === 'app-a' ? { ...p, screenshots: [] } : p));
    const changes = await prepareChanges(snap.projects, next, snap.baseShas);
    await publishChanges(ctx, TARGETS, changes, 'msg');
    assert.ok(!gh.files('main').has('public/projects/app-a/screenshots/s1.png'));
    assert.ok(!gh.files('gh-pages').has('projects/app-a/screenshots/s1.png'));
    assert.ok(gh.files('main').has('public/projects/app-a/icon.aaaaaaaaaa.png'));
});

test('App löschen entfernt Ordner (alle Dateien) und Index-Eintrag', async () => {
    const snap = await load();
    const next = snap.projects.filter((p) => p.id !== 'app-a');
    const changes = await prepareChanges(snap.projects, next, snap.baseShas);
    await publishChanges(ctx, TARGETS, changes, 'msg');
    for (const [branch, prefix] of [['main', 'public/projects/'], ['gh-pages', 'projects/']] as const) {
        assert.deepEqual([...gh.files(branch).keys()].filter((p) => p.startsWith(`${prefix}app-a/`)), []);
        assert.deepEqual(indexOf(branch, prefix).map((e) => e.id), ['app-b']);
    }
});

test('Ordnername: eindeutig, bleibt bei Titeländerung stabil', async () => {
    const snap = await load();
    gh.pushFiles('main', { 'public/projects/neu/projekt.json': serializeProject(baseApp('x')) }); // Ordner "neu" ist schon belegt
    const next = [{ ...baseApp('neu'), title: 'Neu' } as any, ...snap.projects];
    const changes = await prepareChanges(snap.projects, next, snap.baseShas);
    await publishChanges(ctx, [MAIN], changes, 'msg');
    assert.ok(gh.files('main').has('public/projects/neu-2/projekt.json'));

    const snap2 = await load();
    const renamed = snap2.projects.map((p) => (p.id === 'neu' ? { ...p, title: 'Völlig anderer Titel' } : p));
    const c2 = await prepareChanges(snap2.projects, renamed, snap2.baseShas);
    await publishChanges(ctx, [MAIN], c2, 'msg');
    assert.equal(JSON.parse(gh.text('main', 'public/projects/neu-2/projekt.json')!).title, 'Völlig anderer Titel');
    assert.ok(![...gh.files('main').keys()].some((p) => p.includes('voellig')));
});

test('Branch hat sich währenddessen geändert: auf aktuellem Stand neu aufbauen, fremde Änderungen bleiben', async () => {
    const snap = await load();
    const foreignApp = baseApp('fremd');
    gh.beforePatch = (branch) => {
        if (branch !== 'main') return;
        // jemand anderes pusht eine neue App (inkl. Index) zwischen unseren Lese- und Schreibschritt
        gh.pushFiles('main', {
            'public/projects/fremd/projekt.json': serializeProject(foreignApp),
            'public/projects/index.json': serializeIndex([
                toIndexEntry(baseApp('app-a') as any, 'app-a'),
                toIndexEntry(baseApp('app-b') as any, 'app-b'),
                toIndexEntry(foreignApp as any, 'fremd')
            ])
        });
    };
    const next = snap.projects.map((p) => (p.id === 'app-b' ? { ...p, tagline: 'Meins' } : p));
    const changes = await prepareChanges(snap.projects, next, snap.baseShas);
    const res = await publishChanges(ctx, TARGETS, changes, 'msg');

    assert.ok(res.ok);
    const idx = indexOf('main', 'public/projects/').map((e) => e.id);
    assert.deepEqual(idx.sort(), ['app-a', 'app-b', 'fremd'], 'fremde App im Index erhalten');
    assert.ok(gh.files('main').has('public/projects/fremd/projekt.json'));
    assert.equal(JSON.parse(gh.text('main', 'public/projects/app-b/projekt.json')!).tagline, 'Meins');
    assert.equal(gh.requests('PATCH', '/git/refs/heads/main').length, 2, 'erster Versuch abgelehnt, zweiter erfolgreich');
    assert.ok(gh.requests('PATCH').every((r) => r.body.force === false));
});

test('Dieselbe App wurde fremd geändert: Konflikt, nichts wird überschrieben', async () => {
    const snap = await load();
    gh.pushFiles('main', { 'public/projects/app-a/projekt.json': serializeProject(baseApp('app-a', { tagline: 'Fremd geändert', icon: 'icon.aaaaaaaaaa.png', screenshots: ['screenshots/s1.png'] })) });
    const mainHead = gh.branches.get('main');
    const next = snap.projects.map((p) => (p.id === 'app-a' ? { ...p, tagline: 'Meins' } : p));
    const changes = await prepareChanges(snap.projects, next, snap.baseShas);
    await assert.rejects(() => publishChanges(ctx, TARGETS, changes, 'msg'), ConflictError);
    assert.equal(gh.branches.get('main'), mainHead, 'main unverändert');
    assert.equal(gh.requests('PATCH').length, 0, 'gh-pages ebenfalls nicht angefasst');
});

test('Fehler nur bei gh-pages: kein stiller Erfolg; Wiederholung holt gh-pages nach, main bekommt keinen zweiten Commit', async () => {
    const snap = await load();
    gh.failWhen = (r) => (r.method === 'PATCH' && r.path.endsWith('/gh-pages') ? 500 : null);
    const next = [{ ...baseApp('neu-app'), icon: dataUrl(PNG_C) } as any, ...snap.projects];
    const changes = await prepareChanges(snap.projects, next, snap.baseShas);
    const mainBefore = gh.commitCount('main');
    const res = await publishChanges(ctx, TARGETS, changes, 'msg');

    assert.equal(res.ok, false);
    assert.equal(res.results[0].status, 'committed');
    assert.equal(res.results[1].status, 'error');
    assert.match(res.results[1].error!, /500/);
    assert.equal(gh.commitCount('main'), mainBefore + 1);
    assert.ok(!gh.files('gh-pages').has('projects/neu-app/projekt.json'));

    // Wiederholung mit denselben Änderungen
    gh.failWhen = null;
    const retry = await publishChanges(ctx, TARGETS, changes, 'msg');
    assert.ok(retry.ok);
    assert.equal(retry.results[0].status, 'unchanged', 'main bleibt unverändert (kein Doppel-Commit, kein neuer Ordner neu-app-2)');
    assert.equal(retry.results[1].status, 'committed');
    assert.equal(gh.commitCount('main'), mainBefore + 1);
    assert.ok(gh.files('gh-pages').has('projects/neu-app/projekt.json'));
    assert.ok(![...gh.files('main').keys()].some((p) => p.includes('neu-app-2')));
});

test('Fehler bei main: Ausnahme, gh-pages wird gar nicht erst angefasst', async () => {
    const snap = await load();
    gh.failWhen = (r) => (r.method === 'POST' && r.path === '/git/commits' ? 500 : null);
    const next = snap.projects.map((p) => ({ ...p, tagline: 'x' }));
    const changes = await prepareChanges(snap.projects, next, snap.baseShas);
    await assert.rejects(() => publishChanges(ctx, TARGETS, changes, 'msg'), /500/);
    assert.equal(gh.requests('PATCH').length, 0);
});

test('Testmodus: liest und schreibt ausschließlich den Testbranch, nie main oder gh-pages', async () => {
    seedTestBranch();
    const targets = getTargets('test/projekt-ordner');
    assert.equal(targets.length, 1);
    await verifyAdminAccess(ctx.token, targets);
    const snap = await loadAdminSnapshot(ctx, targets[0]);
    assert.match(snap.imageBase, /public\/projects\/$/);
    const next = [{ ...baseApp('t-app'), icon: dataUrl(PNG_A) } as any, ...snap.projects];
    const changes = await prepareChanges(snap.projects, next, snap.baseShas);
    const mainHead = gh.branches.get('main');
    const pagesHead = gh.branches.get('gh-pages');
    const res = await publishChanges(ctx, targets, changes, 'msg');

    assert.ok(res.ok);
    assert.equal(res.results.length, 1);
    assert.ok(gh.files('test/projekt-ordner').has('public/projects/t-app/projekt.json'));
    assert.equal(gh.branches.get('main'), mainHead);
    assert.equal(gh.branches.get('gh-pages'), pagesHead);
    const touched = gh.log.filter((r) => /\/git\/refs?\/heads\//.test(r.path)).map((r) => r.path);
    assert.ok(touched.length > 0 && touched.every((p) => p.endsWith('/test/projekt-ordner')), `Branch-Zugriffe: ${touched.join(', ')}`);
});

test('Testmodus lehnt main/gh-pages als Testbranch ab', () => {
    assert.throws(() => getTargets('main'), /nicht erlaubt/);
    assert.throws(() => getTargets('gh-pages'), /nicht erlaubt/);
});

test('Fehlender Testbranch ergibt eine klare Meldung', async () => {
    await assert.rejects(() => verifyAdminAccess(ctx.token, getTargets('test/gibt-es-nicht')), /existiert auf GitHub nicht/);
});

test('Importiertes Base64-Bild wird zur Datei; nicht unterstütztes Format ergibt Fehler; keine Änderung = keine Aufgaben', async () => {
    const snap = await load();
    assert.deepEqual(await prepareChanges(snap.projects, snap.projects, snap.baseShas), []);
    const bad = snap.projects.map((p) => (p.id === 'app-b' ? { ...p, icon: 'data:application/pdf;base64,AAAA' } : p));
    await assert.rejects(() => prepareChanges(snap.projects, bad, snap.baseShas), /nicht unterstützt/);
    const svg = snap.projects.map((p) => (p.id === 'app-b' ? { ...p, icon: 'data:image/svg+xml;base64,' + Buffer.from('<svg/>').toString('base64') } : p));
    const c = await prepareChanges(snap.projects, svg, snap.baseShas);
    assert.match(c[0].newFiles[0].rel, /^icon\.[0-9a-f]{10}\.svg$/);
});

test('Externe URLs und Text-Icons bleiben unverändert', async () => {
    const snap = await load();
    const next = snap.projects.map((p) => (p.id === 'app-b' ? { ...p, icon: '🎮', screenshots: ['https://example.com/a.png'] } : p));
    const changes = await prepareChanges(snap.projects, next, snap.baseShas);
    assert.deepEqual(changes[0].newFiles, []);
    await publishChanges(ctx, [MAIN], changes, 'msg');
    const projekt = JSON.parse(gh.text('main', 'public/projects/app-b/projekt.json')!);
    assert.equal(projekt.icon, '🎮');
    assert.deepEqual(projekt.screenshots, ['https://example.com/a.png']);
});

function seedTestBranch() {
    const files = new Map(gh.files('main'));
    const obj: Record<string, Uint8Array> = {};
    files.forEach((v, k) => (obj[k] = v));
    gh.createBranch('test/projekt-ordner', obj);
}

test('App-ID geändert: Bilder werden in den neuen Ordner übernommen, kein Verweis auf den alten Ordner', async () => {
    const snap = await load();
    const a = snap.projects.find((p) => p.id === 'app-a')!;
    const renamed = { ...a, id: 'app-neu', folder: undefined, icon: '../app-a/icon.aaaaaaaaaa.png', screenshots: ['../app-a/screenshots/s1.png', dataUrl(PNG_C)] } as any;
    const changes = await prepareChanges(snap.projects, [renamed, ...snap.projects], snap.baseShas);
    assert.equal(changes.length, 1);
    assert.ok(!changes[0].projektJson!.includes('../'));
    const res = await publishChanges(ctx, TARGETS, changes, 'msg');
    assert.ok(res.ok);

    const shotC = screenshotFileName(await contentHash(new Uint8Array(PNG_C)), 'png');
    for (const [branch, prefix] of [['main', 'public/projects/'], ['gh-pages', 'projects/']] as const) {
        const files = gh.files(branch);
        const folder = indexOf(branch, prefix).find((e) => e.id === 'app-neu').folder;
        assert.notEqual(folder, 'app-a');
        assert.deepEqual([...files.get(`${prefix}${folder}/icon.aaaaaaaaaa.png`)!], PNG_A);
        assert.deepEqual([...files.get(`${prefix}${folder}/screenshots/s1.png`)!], PNG_B);
        assert.ok(files.has(`${prefix}${folder}/${shotC}`));
        assert.ok(!gh.text(branch, `${prefix}${folder}/projekt.json`)!.includes('../'));
        assert.ok(files.has(`${prefix}app-a/icon.aaaaaaaaaa.png`), 'alte App bleibt unberührt');
    }
    assert.equal(gh.requests('POST', '/git/blobs').length, 3, 'nur neues Bild, projekt.json und index.json werden hochgeladen; übernommene Bilder nicht');
});

test('App-ID geändert und alte App im selben Veröffentlichen gelöscht: Bilder bleiben im neuen Ordner erhalten', async () => {
    const snap = await load();
    const a = snap.projects.find((p) => p.id === 'app-a')!;
    const renamed = { ...a, id: 'app-neu', folder: undefined, icon: '../app-a/icon.aaaaaaaaaa.png', screenshots: ['../app-a/screenshots/s1.png'] } as any;
    const next = [renamed, ...snap.projects.filter((p) => p.id !== 'app-a')];
    const changes = await prepareChanges(snap.projects, next, snap.baseShas);
    assert.deepEqual(changes.map((c) => c.kind).sort(), ['delete', 'upsert']);
    const res = await publishChanges(ctx, TARGETS, changes, 'msg');
    assert.ok(res.ok);

    for (const [branch, prefix] of [['main', 'public/projects/'], ['gh-pages', 'projects/']] as const) {
        const files = gh.files(branch);
        const idx = indexOf(branch, prefix);
        assert.deepEqual(idx.map((e) => e.id).sort(), ['app-b', 'app-neu']);
        const folder = idx.find((e) => e.id === 'app-neu').folder;
        assert.deepEqual([...files.get(`${prefix}${folder}/icon.aaaaaaaaaa.png`)!], PNG_A);
        assert.deepEqual([...files.get(`${prefix}${folder}/screenshots/s1.png`)!], PNG_B);
        assert.ok(![...files.keys()].some((p) => p.startsWith(`${prefix}app-a/`)), 'alter Ordner ist weg');
    }
});
