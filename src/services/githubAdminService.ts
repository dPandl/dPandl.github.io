// Web-Admin: liest und schreibt die Projekt-Ordner über die GitHub Git Data API.
//
// Speichern: pro Branch genau EIN Commit (Blobs -> Tree -> Commit -> Ref-Update ohne Force),
// zuerst main (public/projects/…), danach gh-pages (projects/…). Hat sich der Branch zwischenzeitlich
// geändert, wird auf dem aktuellen Stand neu aufgebaut; fremde Änderungen bleiben erhalten.
//
// Diese Datei greift bewusst nicht auf import.meta/DOM-Singletons zu (außer localStorage für den Token
// und fetch), damit sie mit einem gemockten fetch getestet werden kann (siehe tests/).

import type { Project } from '../data/projects.ts';
import {
    base64ToBytes,
    bytesToBase64,
    contentHash,
    folderBaseName,
    gitBlobSha,
    iconFileName,
    isDataUrl,
    isImageFileRef,
    parseDataUrl,
    sameProject,
    screenshotFileName,
    serializeIndex,
    serializeProject,
    toIndexEntry,
    uniqueFolderName
} from '../shared/projectModel.js';

export const REPO_OWNER = 'dPandl';
export const REPO_NAME = 'dPandl.github.io';

// ---------------------------------------------------------------------------
// Token (localStorage)
// ---------------------------------------------------------------------------

export function getAdminToken(): string | null {
    return localStorage.getItem('by_dp_github_token');
}

export function setAdminToken(token: string): void {
    localStorage.setItem('by_dp_github_token', token.trim());
}

export function removeAdminToken(): void {
    localStorage.removeItem('by_dp_github_token');
}

export function isAdminLoggedIn(): boolean {
    const token = getAdminToken();
    return Boolean(token && token.length > 5);
}

// ---------------------------------------------------------------------------
// Ziele (Branches)
// ---------------------------------------------------------------------------

export interface BranchTarget {
    branch: string;
    /** Pfad-Präfix der Projektdaten in diesem Branch, immer mit abschließendem "/". */
    prefix: string;
}

export const PROTECTED_BRANCHES = ['main', 'gh-pages'];

/**
 * Normalbetrieb: main (Quellcode) und gh-pages (Live-Seite).
 * Testmodus: ausschließlich der angegebene Branch (nie main/gh-pages).
 */
export function getTargets(testBranch?: string | null): BranchTarget[] {
    if (testBranch) {
        const name = testBranch.trim();
        if (!name || PROTECTED_BRANCHES.includes(name)) {
            throw new Error(`Ungültiger Testbranch "${testBranch}": main und gh-pages sind im Testmodus nicht erlaubt.`);
        }
        return [{ branch: name, prefix: 'public/projects/' }];
    }
    return [
        { branch: 'main', prefix: 'public/projects/' },
        { branch: 'gh-pages', prefix: 'projects/' }
    ];
}

// ---------------------------------------------------------------------------
// GitHub-API-Zugriff
// ---------------------------------------------------------------------------

export interface GhContext {
    token: string;
    owner?: string;
    repo?: string;
}

export class GitHubApiError extends Error {
    status: number;
    constructor(status: number, message: string) {
        super(message);
        this.status = status;
    }
}

function authHeader(token: string): string {
    return token.startsWith('ghp_') || token.startsWith('github_pat_') ? `Bearer ${token}` : `token ${token}`;
}

function encodeRefPath(ref: string): string {
    return ref.split('/').map(encodeURIComponent).join('/');
}

async function gh<T = any>(ctx: GhContext, method: string, apiPath: string, body?: unknown, accept?: string): Promise<T> {
    const owner = ctx.owner || REPO_OWNER;
    const repo = ctx.repo || REPO_NAME;
    const res = await fetch(`https://api.github.com/repos/${owner}/${repo}${apiPath}`, {
        method,
        headers: {
            Authorization: authHeader(ctx.token),
            Accept: accept || 'application/vnd.github+json',
            ...(body !== undefined ? { 'Content-Type': 'application/json' } : {})
        },
        body: body !== undefined ? JSON.stringify(body) : undefined,
        cache: 'no-store'
    });
    if (!res.ok) {
        let detail = '';
        try {
            const json = await res.json();
            detail = json && json.message ? String(json.message) : '';
        } catch {
            /* ignorieren */
        }
        if (res.status === 401) {
            throw new GitHubApiError(401, 'Ungültiger oder abgelaufener GitHub Access Token.');
        }
        if (res.status === 403) {
            throw new GitHubApiError(403, `Zugriff verweigert oder Rate-Limit erreicht${detail ? ` (${detail})` : ''}. Prüfe die Schreibrechte des Tokens.`);
        }
        if (res.status === 404) {
            throw new GitHubApiError(404, `Nicht gefunden: ${apiPath}${detail ? ` (${detail})` : ''}`);
        }
        throw new GitHubApiError(res.status, `GitHub API Fehler (${res.status}) bei ${method} ${apiPath}${detail ? `: ${detail}` : ''}`);
    }
    return (await res.json()) as T;
}

interface TreeEntry {
    path: string;
    mode: string;
    type: string;
    sha: string;
}

interface BranchState {
    commitSha: string;
    treeSha: string;
    entries: Map<string, TreeEntry>;
}

async function readBranch(ctx: GhContext, branch: string): Promise<BranchState> {
    let ref: any;
    try {
        ref = await gh(ctx, 'GET', `/git/ref/heads/${encodeRefPath(branch)}`);
    } catch (err) {
        if (err instanceof GitHubApiError && err.status === 404) {
            throw new Error(`Der Branch "${branch}" existiert auf GitHub nicht.`);
        }
        throw err;
    }
    const commitSha: string = ref.object.sha;
    const commit = await gh(ctx, 'GET', `/git/commits/${commitSha}`);
    const treeSha: string = commit.tree.sha;
    const tree = await gh(ctx, 'GET', `/git/trees/${treeSha}?recursive=1`);
    if (tree.truncated) {
        throw new Error(`Der Dateibaum von "${branch}" ist zu groß für die GitHub-API (abgeschnitten).`);
    }
    const entries = new Map<string, TreeEntry>();
    for (const e of tree.tree as TreeEntry[]) {
        if (e.type === 'blob') entries.set(e.path, e);
    }
    return { commitSha, treeSha, entries };
}

async function readBlobBytes(ctx: GhContext, sha: string): Promise<Uint8Array> {
    const blob = await gh(ctx, 'GET', `/git/blobs/${sha}`);
    return base64ToBytes(blob.content as string);
}

async function readBlobJson(ctx: GhContext, sha: string, label: string): Promise<any> {
    const bytes = await readBlobBytes(ctx, sha);
    let text = new TextDecoder('utf-8').decode(bytes);
    if (text.charCodeAt(0) === 0xfeff) text = text.slice(1);
    try {
        return JSON.parse(text);
    } catch (err: any) {
        throw new Error(`${label} enthält ungültiges JSON: ${err.message}`);
    }
}

async function mapLimit<T, R>(items: T[], limit: number, fn: (item: T) => Promise<R>): Promise<R[]> {
    const results: R[] = new Array(items.length);
    let next = 0;
    const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
        while (next < items.length) {
            const i = next++;
            results[i] = await fn(items[i]);
        }
    });
    await Promise.all(workers);
    return results;
}

// ---------------------------------------------------------------------------
// Admin laden
// ---------------------------------------------------------------------------

export interface AdminSnapshot {
    projects: Project[];
    commitSha: string;
    branch: string;
    /** Basis-URL der Projektdateien (unveränderlich pro Commit, sofort verfügbar, kein CDN-Verzug). */
    imageBase: string;
    /** Blob-SHA der projekt.json je Ordner zum Ladezeitpunkt (für Konflikterkennung). */
    baseShas: Record<string, string>;
}

let lastSnapshot: AdminSnapshot | null = null;

export function getLastSnapshot(): AdminSnapshot | null {
    return lastSnapshot;
}

export function rawBase(owner: string, repo: string, commitSha: string, prefix: string): string {
    return `https://raw.githubusercontent.com/${owner}/${repo}/${commitSha}/${prefix}`;
}

/** Lädt den aktuellen Stand direkt von GitHub (erstes Ziel = Quelle der Wahrheit). */
export async function loadAdminSnapshot(ctx: GhContext, target: BranchTarget): Promise<AdminSnapshot> {
    lastSnapshot = null; // bei Fehlern keinen veralteten Stand zum Veröffentlichen übrig lassen
    const state = await readBranch(ctx, target.branch);
    const { prefix } = target;

    const projektFiles = new Map<string, string>(); // folder -> blob sha
    for (const [p, e] of state.entries) {
        if (!p.startsWith(prefix)) continue;
        const m = /^([^/]+)\/projekt\.json$/.exec(p.slice(prefix.length));
        if (m) projektFiles.set(m[1], e.sha);
    }

    let order: string[] = [];
    const indexEntry = state.entries.get(`${prefix}index.json`);
    if (indexEntry) {
        try {
            const index = await readBlobJson(ctx, indexEntry.sha, 'index.json');
            if (index && Array.isArray(index.projects)) order = index.projects.map((p: any) => p && p.folder).filter(Boolean);
        } catch {
            /* Reihenfolge wird dann alphabetisch aufgebaut */
        }
    }
    const folders = [
        ...order.filter((f, i) => projektFiles.has(f) && order.indexOf(f) === i),
        ...[...projektFiles.keys()].filter((f) => !order.includes(f)).sort()
    ];

    const projects = await mapLimit(folders, 6, async (folder) => {
        const json = await readBlobJson(ctx, projektFiles.get(folder)!, `${folder}/projekt.json`);
        return { ...json, id: json.id || folder, folder } as Project;
    });

    const baseShas: Record<string, string> = {};
    folders.forEach((f) => (baseShas[f] = projektFiles.get(f)!));

    lastSnapshot = {
        projects,
        commitSha: state.commitSha,
        branch: target.branch,
        imageBase: rawBase(ctx.owner || REPO_OWNER, ctx.repo || REPO_NAME, state.commitSha, prefix),
        baseShas
    };
    return lastSnapshot;
}

/** Prüft Token, Schreibrechte und Existenz der Zielbranches (für den Login). */
export async function verifyAdminAccess(token: string, targets: BranchTarget[]): Promise<void> {
    const ctx: GhContext = { token };
    const repo = await gh(ctx, 'GET', '');
    if (repo && repo.permissions && repo.permissions.push === false) {
        throw new Error('Der Token hat keine Schreibrechte auf das Repository.');
    }
    for (const t of targets) {
        try {
            await gh(ctx, 'GET', `/git/ref/heads/${encodeRefPath(t.branch)}`);
        } catch (err) {
            if (err instanceof GitHubApiError && err.status === 404) {
                throw new Error(`Der Branch "${t.branch}" existiert auf GitHub nicht.`);
            }
            throw err;
        }
    }
}

// ---------------------------------------------------------------------------
// Änderungen vorbereiten (Bilder dekodieren, Dateinamen vergeben)
// ---------------------------------------------------------------------------

export interface PreparedChange {
    kind: 'upsert' | 'delete';
    id: string;
    title: string;
    /** Bestehender (bzw. nach dem Speichern auf main vergebener) Ordner. */
    folder?: string;
    isNew: boolean;
    /** SHA der projekt.json zum Ladezeitpunkt (nur bestehende Apps). */
    baseSha?: string;
    /** Serialisierte projekt.json mit relativen Bildverweisen. */
    projektJson?: string;
    project?: Project;
    newFiles: { rel: string; bytes: Uint8Array }[];
    /**
     * Bilder einer anderen App (Verweis "../<ordner>/<datei>", entsteht bei geänderter App-ID). Sie werden beim
     * Veröffentlichen in den eigenen Ordner übernommen (vorhandener Blob, keine neue Datei), sodass jeder
     * App-Ordner eigenständig bleibt.
     */
    copyFiles: { fromFolder: string; rel: string }[];
    /** Dateien (relativ zum App-Ordner), die nicht mehr referenziert werden und gelöscht werden sollen. */
    removeFiles: string[];
}

function ownFileRefs(project: Project | undefined): string[] {
    if (!project) return [];
    return [project.icon, ...(project.screenshots || [])].filter(
        (v): v is string => typeof v === 'string' && isImageFileRef(v) && !v.startsWith('../')
    );
}

/** Wandelt Daten-URLs in Dateien um; liefert die Projektkopie mit relativen Verweisen. */
export async function normalizeImages(project: Project): Promise<{ project: Project; newFiles: { rel: string; bytes: Uint8Array }[] }> {
    const files = new Map<string, Uint8Array>();
    const convert = async (value: string, kind: 'icon' | 'screenshot'): Promise<string> => {
        if (!isDataUrl(value)) return value;
        const parsed = parseDataUrl(value);
        if (!parsed) throw new Error(`Ein Bild von "${project.title}" ist keine gültige Daten-URL.`);
        if (!parsed.ext) throw new Error(`Das Bildformat "${parsed.mime || 'unbekannt'}" von "${project.title}" wird nicht unterstützt.`);
        const hash = await contentHash(parsed.bytes);
        const rel = kind === 'icon' ? iconFileName(hash, parsed.ext) : screenshotFileName(hash, parsed.ext);
        files.set(rel, parsed.bytes);
        return rel;
    };

    const copy: Project = { ...project };
    delete copy.folder;
    delete copy.summaryOnly;
    if (typeof copy.icon === 'string' && copy.icon) copy.icon = await convert(copy.icon, 'icon');
    if (Array.isArray(copy.screenshots)) {
        const shots: string[] = [];
        for (const s of copy.screenshots) shots.push(typeof s === 'string' && s ? await convert(s, 'screenshot') : s);
        copy.screenshots = shots;
    }
    return { project: copy, newFiles: [...files].map(([rel, bytes]) => ({ rel, bytes })) };
}

const FOREIGN_REF_RE = /^\.\.\/([^/]+)\/(.+)$/;

/** Ersetzt Verweise "../<ordner>/<datei>" durch den Dateinamen im eigenen Ordner und merkt sich die Quellen. */
function localizeForeignImages(project: Project): { project: Project; copyFiles: { fromFolder: string; rel: string }[] } {
    const copies = new Map<string, { fromFolder: string; rel: string }>();
    const local = (value: string): string => {
        const m = typeof value === 'string' ? FOREIGN_REF_RE.exec(value) : null;
        if (!m || !isImageFileRef(value)) return value;
        copies.set(`${m[1]}/${m[2]}`, { fromFolder: m[1], rel: m[2] });
        return m[2];
    };
    const copy: Project = { ...project };
    if (typeof copy.icon === 'string' && copy.icon) copy.icon = local(copy.icon);
    if (Array.isArray(copy.screenshots)) copy.screenshots = copy.screenshots.map(local);
    return { project: copy, copyFiles: [...copies.values()] };
}

/** Vergleicht Entwurf mit Ausgangsstand und bereitet alle Änderungen zum Schreiben vor. */
export async function prepareChanges(original: Project[], current: Project[], baseShas: Record<string, string> = {}): Promise<PreparedChange[]> {
    const changes: PreparedChange[] = [];
    const strip = (p: Project) => {
        const c: any = { ...p };
        delete c.summaryOnly;
        return c;
    };

    for (const curr of current) {
        if (curr.summaryOnly) continue; // Kurzfassung aus index.json: ohne Details nie schreiben
        const orig = original.find((o) => o.id === curr.id);
        if (orig && sameProject(strip(orig), strip(curr))) continue;

        const normalized = await normalizeImages(curr);
        const { newFiles } = normalized;
        const { project, copyFiles } = localizeForeignImages(normalized.project);
        const keep = new Set(ownFileRefs(project));
        const removeFiles = [...new Set(ownFileRefs(orig))].filter((f) => !keep.has(f));
        const folder = orig ? orig.folder || curr.folder : curr.folder;
        changes.push({
            kind: 'upsert',
            id: curr.id,
            title: curr.title,
            folder,
            isNew: !orig,
            baseSha: orig && folder ? baseShas[folder] : undefined,
            projektJson: serializeProject(project),
            project,
            newFiles,
            copyFiles,
            removeFiles
        });
    }

    for (const orig of original) {
        if (current.some((c) => c.id === orig.id)) continue;
        changes.push({
            kind: 'delete',
            id: orig.id,
            title: orig.title,
            folder: orig.folder,
            isNew: false,
            baseSha: orig.folder ? baseShas[orig.folder] : undefined,
            newFiles: [],
            copyFiles: [],
            removeFiles: []
        });
    }
    return changes;
}

// ---------------------------------------------------------------------------
// Veröffentlichen
// ---------------------------------------------------------------------------

export interface TargetResult {
    branch: string;
    status: 'committed' | 'unchanged' | 'error';
    commitSha?: string;
    error?: string;
}

export interface PublishResult {
    results: TargetResult[];
    /** Neuer Commit des ersten Ziels (Quelle der Wahrheit). */
    primaryCommitSha?: string;
    ok: boolean;
}

export class ConflictError extends Error {}

const MAX_ATTEMPTS = 4;

interface PlanItem {
    path: string;
    /** undefined = Löschung */
    content?: Uint8Array;
    sha?: string;
    /** Vorhandener Blob, der unter neuem Pfad übernommen wird (kein Upload). */
    reuseSha?: string;
}

const encoder = new TextEncoder();

async function applyToTarget(
    ctx: GhContext,
    target: BranchTarget,
    changes: PreparedChange[],
    message: string,
    primary: boolean,
    blobCache: Map<string, string>,
    copySources: Map<string, string>
): Promise<TargetResult> {
    const { prefix, branch } = target;

    for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
        const state = await readBranch(ctx, branch);
        const plan = new Map<string, PlanItem>();

        const topFolders = new Set<string>();
        for (const p of state.entries.keys()) {
            if (!p.startsWith(prefix)) continue;
            const first = p.slice(prefix.length).split('/');
            if (first.length > 1) topFolders.add(first[0]);
        }

        const putFile = async (relPath: string, content: Uint8Array) => {
            const full = prefix + relPath;
            const sha = await gitBlobSha(content);
            if (state.entries.get(full)?.sha === sha) return; // unverändert
            plan.set(full, { path: full, content, sha });
        };
        const removeFile = (relPath: string) => {
            const full = prefix + relPath;
            if (state.entries.has(full)) plan.set(full, { path: full });
        };

        // Ordner zuweisen (neue Apps) – Namen eindeutig gegenüber dem aktuellen Branchstand
        const takenFolders = new Set<string>(topFolders);
        const assigned = new Map<PreparedChange, string>();
        for (const ch of changes) {
            if (ch.kind !== 'upsert' || !ch.isNew) continue;
            const existingJson = ch.folder ? state.entries.get(`${prefix}${ch.folder}/projekt.json`) : undefined;
            const ourSha = ch.projektJson ? await gitBlobSha(encoder.encode(ch.projektJson)) : undefined;
            const reusable = ch.folder && (!existingJson || existingJson.sha === ourSha || !primary);
            const folder = reusable ? ch.folder! : uniqueFolderName(folderBaseName(ch.project!), takenFolders);
            takenFolders.add(folder);
            assigned.set(ch, folder);
        }

        const indexPath = `${prefix}index.json`;
        let indexEntries: any[] = [];
        const existingIndex = state.entries.get(indexPath);
        if (existingIndex) {
            try {
                const idx = await readBlobJson(ctx, existingIndex.sha, 'index.json');
                if (idx && Array.isArray(idx.projects)) indexEntries = idx.projects;
            } catch {
                indexEntries = [];
            }
        }
        const newEntries: any[] = [];

        for (const ch of changes) {
            if (ch.kind === 'delete') {
                const folder = ch.folder;
                if (!folder) continue;
                const headSha = state.entries.get(`${prefix}${folder}/projekt.json`)?.sha;
                if (primary && headSha && ch.baseSha && headSha !== ch.baseSha) {
                    throw new ConflictError(`Die App "${ch.title}" wurde inzwischen auf GitHub geändert und kann deshalb nicht gelöscht werden. Bitte neu laden.`);
                }
                for (const p of state.entries.keys()) {
                    if (p.startsWith(`${prefix}${folder}/`)) plan.set(p, { path: p });
                }
                indexEntries = indexEntries.filter((e) => e && e.folder !== folder && e.id !== ch.id);
                continue;
            }

            const folder = ch.isNew ? assigned.get(ch)! : ch.folder;
            if (!folder) {
                throw new Error(`Für die App "${ch.title}" ist kein Ordner bekannt. Bitte den Stand neu von GitHub laden.`);
            }
            const jsonBytes = encoder.encode(ch.projektJson!);

            if (!ch.isNew && primary) {
                const headSha = state.entries.get(`${prefix}${folder}/projekt.json`)?.sha;
                const ourSha = await gitBlobSha(jsonBytes);
                if (!headSha) {
                    throw new ConflictError(`Die App "${ch.title}" wurde inzwischen auf GitHub gelöscht. Bitte neu laden.`);
                }
                if (ch.baseSha && headSha !== ch.baseSha && headSha !== ourSha) {
                    throw new ConflictError(`Die App "${ch.title}" wurde inzwischen auf GitHub geändert. Bitte neu laden, damit fremde Änderungen nicht überschrieben werden.`);
                }
            }

            for (const f of ch.newFiles) await putFile(`${folder}/${f.rel}`, f.bytes);
            for (const c of ch.copyFiles || []) {
                const key = `${c.fromFolder}/${c.rel}`;
                const found = state.entries.get(prefix + key)?.sha;
                if (found) copySources.set(key, found);
                const src = found ?? copySources.get(key); // Blob-SHAs gelten repo-weit, also auch von main nach gh-pages
                if (!src) {
                    throw new Error(`Das Bild "${c.rel}" der App "${c.fromFolder}" wurde inzwischen auf GitHub entfernt und kann nicht übernommen werden.`);
                }
                const full = `${prefix}${folder}/${c.rel}`;
                if (state.entries.get(full)?.sha !== src) plan.set(full, { path: full, reuseSha: src });
            }
            await putFile(`${folder}/projekt.json`, jsonBytes);
            for (const rel of ch.removeFiles) removeFile(`${folder}/${rel}`);

            const entry = toIndexEntry(ch.project!, folder);
            const pos = indexEntries.findIndex((e) => e && (e.folder === folder || e.id === ch.id));
            if (pos >= 0) indexEntries[pos] = entry;
            else newEntries.push(entry);
            assigned.set(ch, folder);
        }

        // Neue Apps stehen vorn (wie im Entwurf), bestehende Reihenfolge bleibt erhalten
        indexEntries = [...newEntries, ...indexEntries];
        await putFile('index.json', encoder.encode(serializeIndex(indexEntries)));

        if (plan.size === 0) {
            changes.forEach((c) => assigned.has(c) && (c.folder = assigned.get(c)));
            return { branch, status: 'unchanged' };
        }

        // Blobs anlegen (wiederverwendet über Wiederholungen und Branches hinweg)
        const blobItems = [...plan.values()].filter((i) => i.content);
        await mapLimit(blobItems, 4, async (item) => {
            if (blobCache.has(item.sha!)) return;
            const res = await gh(ctx, 'POST', '/git/blobs', { content: bytesToBase64(item.content!), encoding: 'base64' });
            blobCache.set(item.sha!, res.sha);
        });

        const tree = await gh(ctx, 'POST', '/git/trees', {
            base_tree: state.treeSha,
            tree: [...plan.values()].map((i) => ({
                path: i.path,
                mode: '100644',
                type: 'blob',
                sha: i.content ? blobCache.get(i.sha!) : i.reuseSha ?? null
            }))
        });
        const commit = await gh(ctx, 'POST', '/git/commits', { message, tree: tree.sha, parents: [state.commitSha] });

        try {
            await gh(ctx, 'PATCH', `/git/refs/heads/${encodeRefPath(branch)}`, { sha: commit.sha, force: false });
        } catch (err) {
            if (err instanceof GitHubApiError && (err.status === 422 || err.status === 409) && attempt < MAX_ATTEMPTS) {
                continue; // Branch hat sich währenddessen geändert -> auf neuem Stand neu aufbauen
            }
            if (err instanceof GitHubApiError && (err.status === 422 || err.status === 409)) {
                throw new Error(`Der Branch "${branch}" wurde während des Speicherns mehrfach geändert. Bitte erneut versuchen.`);
            }
            throw err;
        }

        changes.forEach((c) => assigned.has(c) && (c.folder = assigned.get(c)));
        return { branch, status: 'committed', commitSha: commit.sha };
    }
    throw new Error(`Der Branch "${branch}" konnte nicht aktualisiert werden.`);
}

/**
 * Schreibt die Änderungen auf alle Ziele (nacheinander, je Ziel ein Commit).
 * Schlägt das erste Ziel fehl, wird die Ausnahme geworfen (nichts wurde veröffentlicht).
 * Schlägt ein späteres Ziel fehl, steht der Fehler im Ergebnis (ok = false).
 */
export async function publishChanges(ctx: GhContext, targets: BranchTarget[], changes: PreparedChange[], message: string): Promise<PublishResult> {
    const results: TargetResult[] = [];
    const blobCache = new Map<string, string>();
    const copySources = new Map<string, string>();

    for (let i = 0; i < targets.length; i++) {
        const target = targets[i];
        try {
            results.push(await applyToTarget(ctx, target, changes, message, i === 0, blobCache, copySources));
        } catch (err: any) {
            if (i === 0) throw err;
            results.push({ branch: target.branch, status: 'error', error: err?.message || String(err) });
        }
    }
    return {
        results,
        primaryCommitSha: results[0]?.commitSha,
        ok: results.every((r) => r.status !== 'error')
    };
}
