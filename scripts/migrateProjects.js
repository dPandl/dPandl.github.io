// Migration: projects.json (Liste mit Base64-Bildern)  ->  public/projects/<ordner>/projekt.json + Bilddateien
//
//   node scripts/migrateProjects.js [quelle.json] [--out public/projects] [--prune] [--verify-only]
//
// - Wiederholbar: bei jedem Lauf werden Ordner, Bilder und index.json aus der Quelle neu erzeugt.
//   Bestehende Ordner werden über die App-ID wiedererkannt (der Ordnername bleibt stabil).
// - Base64-Bilder werden verlustfrei dekodiert. Externe URLs und Text-/Emoji-Icons bleiben unverändert.
// - Dateinamen enthalten einen kurzen Inhalts-Hash (icon.<hash>.<ext>, screenshots/<hash>.<ext>),
//   damit ersetzte Bilder nicht im Browser-Cache hängen bleiben.
// - Ordner, die in der Quelle nicht (mehr) vorkommen, werden nur gemeldet; mit --prune werden sie gelöscht.
// - Am Ende wird index.json gebaut und das Ergebnis Byte für Byte gegen die Quelle geprüft.

import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import {
    isDataUrl,
    isImageFileRef,
    parseDataUrl,
    contentHash,
    iconFileName,
    screenshotFileName,
    folderBaseName,
    uniqueFolderName,
    serializeProject,
    stableStringify
} from '../src/shared/projectModel.js';
import { buildIndex, defaultProjectsDir, IndexBuildError } from './buildIndex.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');

function parseArgs(argv) {
    const opts = { source: path.join(rootDir, 'projects.json'), out: defaultProjectsDir, prune: false, verifyOnly: false };
    const positional = [];
    for (let i = 0; i < argv.length; i++) {
        const a = argv[i];
        if (a === '--out') opts.out = path.resolve(argv[++i]);
        else if (a === '--prune') opts.prune = true;
        else if (a === '--verify-only') opts.verifyOnly = true;
        else if (a.startsWith('--')) throw new Error(`Unbekannte Option ${a}`);
        else positional.push(a);
    }
    if (positional[0]) opts.source = path.resolve(positional[0]);
    return opts;
}

function readSource(file) {
    let text = fs.readFileSync(file, 'utf8');
    if (text.charCodeAt(0) === 0xfeff) text = text.slice(1);
    const data = JSON.parse(text);
    if (!Array.isArray(data)) throw new Error('Die Quelle muss eine JSON-Liste von Apps sein.');
    const ids = new Set();
    data.forEach((p, i) => {
        if (!p || typeof p !== 'object' || typeof p.id !== 'string' || !p.id) {
            throw new Error(`Eintrag ${i + 1} der Quelle hat keine gültige "id".`);
        }
        if (ids.has(p.id)) throw new Error(`Doppelte App-ID in der Quelle: "${p.id}"`);
        ids.add(p.id);
    });
    return data;
}

/** Findet bereits migrierte Ordner (id -> Ordnername). */
function scanExistingFolders(outDir) {
    const map = new Map();
    if (!fs.existsSync(outDir)) return map;
    for (const d of fs.readdirSync(outDir, { withFileTypes: true })) {
        if (!d.isDirectory()) continue;
        const file = path.join(outDir, d.name, 'projekt.json');
        if (!fs.existsSync(file)) continue;
        try {
            const json = JSON.parse(fs.readFileSync(file, 'utf8'));
            map.set(json.id || d.name, d.name);
        } catch {
            // wird später vom Index-Skript mit klarer Meldung gemeldet
        }
    }
    return map;
}

function listFilesRecursive(dir, base = dir) {
    const result = [];
    if (!fs.existsSync(dir)) return result;
    for (const d of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, d.name);
        if (d.isDirectory()) result.push(...listFilesRecursive(full, base));
        else result.push(path.relative(base, full).split(path.sep).join('/'));
    }
    return result;
}

async function convertImage(value, kind, appId, files, stats) {
    if (!isDataUrl(value)) return value; // externe URL / Emoji / leer: unverändert
    const parsed = parseDataUrl(value);
    if (!parsed || !parsed.ext) {
        console.warn(`  Warnung: ${appId}: Daten-URL (${parsed ? parsed.mime : 'ungültig'}) nicht unterstützt, bleibt unverändert.`);
        stats.kept++;
        return value;
    }
    const hash = await contentHash(parsed.bytes);
    const rel = kind === 'icon' ? iconFileName(hash, parsed.ext) : screenshotFileName(hash, parsed.ext);
    files.set(rel, parsed.bytes);
    stats.images++;
    stats.bytes += parsed.bytes.length;
    return rel;
}

async function migrate({ source, out, prune }) {
    const apps = readSource(source);
    fs.mkdirSync(out, { recursive: true });

    const existing = scanExistingFolders(out);
    const taken = new Set(fs.readdirSync(out, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name));
    const folderOf = new Map();
    const stats = { images: 0, bytes: 0, kept: 0 };

    for (const app of apps) {
        let folder = existing.get(app.id);
        if (!folder) {
            folder = uniqueFolderName(folderBaseName(app), taken);
            taken.add(folder);
        }
        folderOf.set(app.id, folder);

        const files = new Map();
        const project = { ...app };
        if (typeof app.icon === 'string' && app.icon) {
            project.icon = await convertImage(app.icon, 'icon', app.id, files, stats);
        }
        if (Array.isArray(app.screenshots)) {
            project.screenshots = [];
            for (const shot of app.screenshots) {
                project.screenshots.push(typeof shot === 'string' && shot ? await convertImage(shot, 'screenshot', app.id, files, stats) : shot);
            }
        }

        const appDir = path.join(out, folder);
        fs.mkdirSync(appDir, { recursive: true });
        for (const [rel, bytes] of files) {
            const target = path.join(appDir, ...rel.split('/'));
            fs.mkdirSync(path.dirname(target), { recursive: true });
            fs.writeFileSync(target, bytes);
        }
        fs.writeFileSync(path.join(appDir, 'projekt.json'), serializeProject(project), 'utf8');

        // Nicht mehr referenzierte Bilder dieses Ordners entfernen (Wiederholbarkeit)
        const referenced = new Set([...files.keys()]);
        [project.icon, ...(project.screenshots || [])].forEach((v) => {
            if (typeof v === 'string' && isImageFileRef(v)) referenced.add(v);
        });
        for (const rel of listFilesRecursive(appDir)) {
            const isOwnImage = (/^icon\.[^/]+$/.test(rel) || rel.startsWith('screenshots/')) && isImageFileRef(rel);
            if (isOwnImage && !referenced.has(rel)) {
                fs.rmSync(path.join(appDir, ...rel.split('/')));
                console.log(`  Veraltetes Bild entfernt: ${folder}/${rel}`);
            }
        }
        const shotsDir = path.join(appDir, 'screenshots');
        if (fs.existsSync(shotsDir) && fs.readdirSync(shotsDir).length === 0) fs.rmdirSync(shotsDir);

        console.log(`  ${app.id.padEnd(40)} -> ${folder}/  (${files.size} Bilddatei${files.size === 1 ? '' : 'en'})`);
    }

    // Ordner, die nicht mehr in der Quelle sind
    const sourceFolders = new Set(folderOf.values());
    for (const [id, folder] of existing) {
        if (sourceFolders.has(folder)) continue;
        if (prune) {
            fs.rmSync(path.join(out, folder), { recursive: true, force: true });
            console.log(`  Ordner entfernt (nicht mehr in der Quelle): ${folder} (${id})`);
        } else {
            console.warn(`  Hinweis: Ordner "${folder}" (${id}) ist nicht in der Quelle. Mit --prune würde er gelöscht.`);
        }
    }

    const result = buildIndex({ dir: out, orderHint: apps.map((a) => folderOf.get(a.id)) });
    result.warnings.forEach((w) => console.warn(`  Warnung: ${w}`));
    console.log(
        `\n${apps.length} Apps, ${stats.images} Bilder dekodiert (${(stats.bytes / 1024 / 1024).toFixed(2)} MB), ` +
            `index.json ${(result.content.length / 1024).toFixed(1)} KB.`
    );
    return folderOf;
}

/** Prüft, dass jede App, jedes Feld, die Reihenfolge und jedes Bild (Byte für Byte) der Quelle entspricht. */
async function verify({ source, out }) {
    const apps = readSource(source);
    const problems = [];
    let imageCount = 0;
    let imageBytes = 0;

    const index = JSON.parse(fs.readFileSync(path.join(out, 'index.json'), 'utf8'));
    const indexIds = index.projects.map((p) => p.id);
    const sourceIds = apps.map((a) => a.id);
    // Reihenfolge der ersten Apps muss der Quelle entsprechen (zusätzliche Ordner dürfen hinten stehen)
    if (stableStringify(indexIds.slice(0, sourceIds.length)) !== stableStringify(sourceIds)) {
        problems.push(`Reihenfolge/IDs in index.json weichen ab.\n    Quelle: ${sourceIds.join(', ')}\n    Index:  ${indexIds.join(', ')}`);
    }

    for (const app of apps) {
        const entry = index.projects.find((p) => p.id === app.id);
        if (!entry) {
            problems.push(`${app.id}: fehlt in index.json`);
            continue;
        }
        const appDir = path.join(out, entry.folder);
        const file = path.join(appDir, 'projekt.json');
        if (!fs.existsSync(file)) {
            problems.push(`${app.id}: ${entry.folder}/projekt.json fehlt`);
            continue;
        }
        const project = JSON.parse(fs.readFileSync(file, 'utf8'));

        // Alle Felder außer Bildern müssen gleich sein (inkl. Schlüsselreihenfolge)
        const strip = (p) => {
            const copy = { ...p };
            delete copy.icon;
            delete copy.screenshots;
            return copy;
        };
        if (JSON.stringify(strip(app)) !== JSON.stringify(strip(project))) {
            const keys = new Set([...Object.keys(app), ...Object.keys(project)]);
            const diff = [...keys].filter((k) => k !== 'icon' && k !== 'screenshots' && stableStringify(app[k]) !== stableStringify(project[k]));
            problems.push(`${app.id}: Felder weichen ab (${diff.join(', ') || 'Schlüsselreihenfolge'})`);
        }
        if (Object.keys(app).join() !== Object.keys(project).join()) {
            problems.push(`${app.id}: Feldreihenfolge/Feldmenge weicht ab`);
        }

        const checkImage = (srcValue, newValue, label) => {
            if (!isDataUrl(srcValue)) {
                if (srcValue !== newValue) problems.push(`${app.id}: ${label} sollte unverändert bleiben ("${String(srcValue).slice(0, 40)}")`);
                return;
            }
            const parsed = parseDataUrl(srcValue);
            if (!parsed || !parsed.ext) {
                if (srcValue !== newValue) problems.push(`${app.id}: ${label} (nicht unterstützte Daten-URL) sollte unverändert bleiben`);
                return;
            }
            if (!isImageFileRef(newValue)) {
                problems.push(`${app.id}: ${label} ist keine Dateireferenz mehr (${String(newValue).slice(0, 40)})`);
                return;
            }
            const imgFile = path.join(appDir, ...newValue.split('/'));
            if (!fs.existsSync(imgFile)) {
                problems.push(`${app.id}: ${label} Datei fehlt: ${newValue}`);
                return;
            }
            const bytes = fs.readFileSync(imgFile);
            if (bytes.length !== parsed.bytes.length || !bytes.equals(Buffer.from(parsed.bytes))) {
                problems.push(`${app.id}: ${label} ist nicht bytegleich (${newValue})`);
                return;
            }
            if (!newValue.toLowerCase().endsWith('.' + parsed.ext)) {
                problems.push(`${app.id}: ${label} hat falsche Endung für ${parsed.mime} (${newValue})`);
            }
            imageCount++;
            imageBytes += bytes.length;
        };

        if (app.icon !== undefined) checkImage(app.icon, project.icon, 'icon');
        const srcShots = app.screenshots || [];
        const newShots = project.screenshots || [];
        if (srcShots.length !== newShots.length) {
            problems.push(`${app.id}: Anzahl Screenshots ${srcShots.length} -> ${newShots.length}`);
        } else {
            srcShots.forEach((s, i) => checkImage(s, newShots[i], `screenshots[${i}]`));
        }
    }

    console.log(`\nPrüfung: ${apps.length} Apps, ${imageCount} Bilder bytegleich verglichen (${(imageBytes / 1024 / 1024).toFixed(2)} MB).`);
    if (problems.length > 0) {
        console.error('\nPRÜFUNG FEHLGESCHLAGEN:');
        problems.forEach((p) => console.error(`  - ${p}`));
        return false;
    }
    console.log('Prüfung OK: alle Apps, Felder, Reihenfolge und Bilder entsprechen der Quelle.');
    return true;
}

async function main() {
    const opts = parseArgs(process.argv.slice(2));
    console.log(`Quelle: ${opts.source}\nZiel:   ${opts.out}\n`);
    if (!opts.verifyOnly) await migrate(opts);
    const ok = await verify(opts);
    process.exit(ok ? 0 : 1);
}

main().catch((err) => {
    if (err instanceof IndexBuildError) {
        console.error('\nFEHLER beim Bauen des Index:\n' + err.problems.map((p) => `  - ${p}`).join('\n'));
    } else {
        console.error('\nFEHLER:', err.message);
    }
    process.exit(1);
});
