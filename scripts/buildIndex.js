// Baut public/projects/index.json aus den App-Ordnern neu.
//
//   node scripts/buildIndex.js             schreibt index.json
//   node scripts/buildIndex.js --check     schreibt nichts, Fehler (Exit 1), wenn index.json veraltet ist
//   node scripts/buildIndex.js --dir <pfad>
//
// Erhält die Reihenfolge der vorhandenen index.json, hängt neue Ordner hinten an und
// bricht bei ungültigem JSON, fehlenden Bildern oder doppelten IDs mit einer Meldung ab.

import fs from 'fs';
import path from 'path';
import { fileURLToPath, pathToFileURL } from 'url';
import { isImageFileRef, isDataUrl, listImageValues, toIndexEntry, serializeIndex } from '../src/shared/projectModel.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
export const defaultProjectsDir = path.join(rootDir, 'public', 'projects');

/** Fehlerklasse, damit das CLI nur verständliche Meldungen ohne Stacktrace ausgibt. */
export class IndexBuildError extends Error {
    constructor(problems) {
        super(problems.join('\n'));
        this.problems = problems;
    }
}

function readJsonFile(file, label, problems) {
    let text;
    try {
        text = fs.readFileSync(file, 'utf8');
    } catch (err) {
        problems.push(`${label}: Datei kann nicht gelesen werden (${err.message}).`);
        return null;
    }
    if (text.charCodeAt(0) === 0xfeff) text = text.slice(1);
    try {
        return JSON.parse(text);
    } catch (err) {
        problems.push(`${label}: Ungültiges JSON – ${err.message}`);
        return null;
    }
}

/** Prüft, ob die Datei exakt in dieser Schreibweise existiert (wichtig, da GitHub Pages Groß-/Kleinschreibung unterscheidet). */
function fileExistsExact(baseDir, relPath) {
    const parts = relPath.split('/');
    let current = baseDir;
    for (const part of parts) {
        if (part === '..') {
            current = path.dirname(current);
            continue;
        }
        let names;
        try {
            names = fs.readdirSync(current);
        } catch {
            return false;
        }
        if (!names.includes(part)) return false;
        current = path.join(current, part);
    }
    return fs.statSync(current).isFile();
}

export function readProjectFolders(dir) {
    const problems = [];
    const warnings = [];
    const apps = [];

    if (!fs.existsSync(dir)) {
        throw new IndexBuildError([`Ordner ${dir} existiert nicht.`]);
    }

    const folders = fs
        .readdirSync(dir, { withFileTypes: true })
        .filter((d) => d.isDirectory() && !d.name.startsWith('.'))
        .map((d) => d.name)
        .sort((a, b) => a.localeCompare(b));

    for (const folder of folders) {
        const projectFile = path.join(dir, folder, 'projekt.json');
        if (!fs.existsSync(projectFile)) {
            warnings.push(`Ordner "${folder}" enthält keine projekt.json und wird übersprungen.`);
            continue;
        }
        const label = `${folder}/projekt.json`;
        const project = readJsonFile(projectFile, label, problems);
        if (project === null) continue;
        if (typeof project !== 'object' || Array.isArray(project)) {
            problems.push(`${label}: Es muss ein JSON-Objekt sein.`);
            continue;
        }
        if (typeof project.title !== 'string' || !project.title.trim()) {
            problems.push(`${label}: Pflichtfeld "title" fehlt.`);
        }
        if (project.id !== undefined && (typeof project.id !== 'string' || !project.id.trim())) {
            problems.push(`${label}: "id" muss ein nicht-leerer Text sein.`);
        }
        if (project.screenshots !== undefined && !Array.isArray(project.screenshots)) {
            problems.push(`${label}: "screenshots" muss eine Liste sein.`);
            continue;
        }
        if (project.features !== undefined && !Array.isArray(project.features)) {
            problems.push(`${label}: "features" muss eine Liste sein.`);
        }

        for (const { field, index, value } of listImageValues(project)) {
            const where = field === 'icon' ? 'icon' : `screenshots[${index}]`;
            if (typeof value !== 'string') {
                problems.push(`${label}: ${where} muss ein Text sein.`);
                continue;
            }
            if (isDataUrl(value)) {
                warnings.push(
                    `${label}: ${where} ist ein eingebettetes Base64-Bild (${Math.round(value.length / 1024)} KB). ` +
                        `Besser als Datei im Ordner ablegen${field === 'icon' ? ' – sonst wird index.json groß' : ''}.`
                );
                continue;
            }
            if (isImageFileRef(value)) {
                const ups = value.split('/').filter((p) => p === '..').length;
                if (ups > 1 || (ups === 1 && !value.startsWith('../'))) {
                    problems.push(`${label}: ${where} "${value}" zeigt auf einen unzulässigen Pfad.`);
                } else if (!fileExistsExact(path.join(dir, folder), value)) {
                    problems.push(`${label}: Bild "${value}" (${where}) fehlt im Ordner (Groß-/Kleinschreibung beachten).`);
                }
            }
            // sonst: externe URL oder Text-/Emoji-Icon – bleibt unverändert
        }

        apps.push({ folder, project });
    }

    // Doppelte IDs
    const seen = new Map();
    for (const { folder, project } of apps) {
        const id = project.id || folder;
        if (seen.has(id)) {
            problems.push(`Die App-ID "${id}" kommt in den Ordnern "${seen.get(id)}" und "${folder}" vor. IDs müssen eindeutig sein.`);
        } else {
            seen.set(id, folder);
        }
    }

    return { apps, problems, warnings };
}

/**
 * @param {{ dir?: string, write?: boolean, orderHint?: string[] }} options
 *   orderHint: Ordnerreihenfolge, die statt der vorhandenen index.json verwendet wird (z. B. bei der Migration).
 */
export function buildIndex({ dir = defaultProjectsDir, write = true, orderHint } = {}) {
    const { apps, problems, warnings } = readProjectFolders(dir);
    if (problems.length > 0) throw new IndexBuildError(problems);

    const indexFile = path.join(dir, 'index.json');
    let order = orderHint || [];
    if (!orderHint && fs.existsSync(indexFile)) {
        const probs = [];
        const existing = readJsonFile(indexFile, 'index.json', probs);
        if (probs.length === 0 && existing && Array.isArray(existing.projects)) {
            order = existing.projects.map((p) => p && p.folder).filter(Boolean);
        } else if (probs.length > 0) {
            warnings.push(`${probs[0]} Die Reihenfolge wird neu aufgebaut.`);
        }
    }

    const byFolder = new Map(apps.map((a) => [a.folder, a]));
    const orderedFolders = [];
    for (const folder of order) {
        if (byFolder.has(folder) && !orderedFolders.includes(folder)) orderedFolders.push(folder);
    }
    const added = [];
    for (const { folder } of apps) {
        if (!orderedFolders.includes(folder)) {
            orderedFolders.push(folder);
            added.push(folder);
        }
    }
    const removed = order.filter((f) => !byFolder.has(f));

    const entries = orderedFolders.map((folder) => toIndexEntry(byFolder.get(folder).project, folder));
    const content = serializeIndex(entries);
    const previous = fs.existsSync(indexFile) ? fs.readFileSync(indexFile, 'utf8') : null;
    const changed = previous !== content;

    if (write && changed) fs.writeFileSync(indexFile, content, 'utf8');
    return { content, entries, changed, added, removed, warnings, indexFile };
}

function main() {
    const args = process.argv.slice(2);
    const check = args.includes('--check');
    const dirIdx = args.indexOf('--dir');
    const dir = dirIdx >= 0 ? path.resolve(args[dirIdx + 1]) : defaultProjectsDir;

    try {
        const result = buildIndex({ dir, write: !check });
        result.warnings.forEach((w) => console.warn(`[index] Warnung: ${w}`));
        if (check) {
            if (result.changed) {
                console.error('[index] index.json ist nicht aktuell. Bitte `npm run build:index` ausführen.');
                process.exit(1);
            }
            console.log(`[index] index.json ist aktuell (${result.entries.length} Apps).`);
            return;
        }
        result.added.forEach((f) => console.log(`[index] Neue App angehängt: ${f}`));
        result.removed.forEach((f) => console.log(`[index] Entfernt (Ordner fehlt): ${f}`));
        console.log(
            `[index] ${result.entries.length} Apps, index.json ${result.changed ? 'aktualisiert' : 'unverändert'} ` +
                `(${(result.content.length / 1024).toFixed(1)} KB).`
        );
    } catch (err) {
        if (err instanceof IndexBuildError) {
            console.error('\n[index] FEHLER – index.json wurde nicht geschrieben:\n');
            err.problems.forEach((p) => console.error(`  - ${p}`));
            console.error('');
            process.exit(1);
        }
        throw err;
    }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
    main();
}
