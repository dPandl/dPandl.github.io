// Schutz vor dem Deploy: lokales public/projects muss exakt dem Stand von origin/main entsprechen.
// Der Web-Admin schreibt direkt auf main; ein veralteter lokaler Stand würde bei `npm run deploy`
// neuere Daten auf gh-pages überschreiben. Deshalb wird in diesem Fall abgebrochen.
//
//   node scripts/checkProjectsSync.js [--after-build]   (--after-build: nur andere Hinweistexte)

import { execFileSync } from 'child_process';
import path from 'path';
import { fileURLToPath } from 'url';

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const afterBuild = process.argv.includes('--after-build');

function git(...args) {
    return execFileSync('git', args, { cwd: rootDir, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
}

function fail(lines) {
    console.error('\n[Pre-Deploy] ABBRUCH – es wird nichts deployt.\n');
    lines.forEach((l) => console.error(l));
    console.error('');
    process.exit(1);
}

try {
    console.log(`[Pre-Deploy] Prüfe, ob public/projects dem Stand von origin/main entspricht${afterBuild ? ' (nach dem Build)' : ''} ...`);
    try {
        git('fetch', 'origin', 'main', '--quiet');
    } catch (err) {
        fail([
            'Der aktuelle Stand von origin/main konnte nicht geladen werden (Internetverbindung?).',
            'Ohne diese Prüfung könnten ältere Daten deployt werden.',
            String(err.stderr || err.message).trim()
        ]);
    }

    // Arbeitsbaum (inkl. nicht committeter Änderungen) gegen origin/main
    const changed = git('diff', '--name-status', 'origin/main', '--', 'public/projects');
    const untracked = git('ls-files', '--others', '--exclude-standard', '--', 'public/projects');

    if (changed || untracked) {
        const lines = [
            'Das lokale public/projects weicht von origin/main ab:',
            ...changed.split('\n').filter(Boolean).slice(0, 15).map((l) => `  ${l}`),
            ...untracked.split('\n').filter(Boolean).slice(0, 15).map((l) => `  ?  ${l}`)
        ];
        const total = changed.split('\n').filter(Boolean).length + untracked.split('\n').filter(Boolean).length;
        if (total > 30) lines.push(`  ... und weitere (${total} insgesamt)`);
        lines.push('');
        if (afterBuild) {
            lines.push('Der Build hat public/projects verändert (z. B. index.json für neue Ordner).');
            lines.push('Bitte die Änderungen committen und nach main pushen, dann erneut deployen.');
        } else {
            lines.push('Mögliche Ursachen und Lösung:');
            lines.push('  - Der Web-Admin hat auf main gespeichert:      git pull   (danach erneut deployen)');
            lines.push('  - Lokale Änderungen sind nicht auf main:        committen und nach Freigabe pushen');
        }
        fail(lines);
    }
    console.log('[Pre-Deploy] OK – public/projects entspricht origin/main.\n');
} catch (err) {
    fail([`Unerwarteter Fehler bei der Prüfung: ${String(err.stderr || err.message).trim()}`]);
}
