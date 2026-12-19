import { getAdminTargets, getAdminTestBranch } from '../services/adminConfig';
import { loadAdminSnapshot } from '../services/githubAdminService';
import { isDataUrl, isImageFileRef } from '../shared/projectModel.js';

export type ProjectCategory = string;

export type PlatformSupport = 'mobile' | 'desktop' | 'both';

export interface Project {
    id: string;
    title: string;
    tagline: string;
    description: string;
    longDescription?: string;
    color: string; // Hex Farbcode (z. B. "#8b5cf6")
    glowColor?: string; // Abwärtskompatibilität
    isFeatured?: boolean; // Kennzeichnung als App des Monats / Spotlight App
    githubRepo?: string; // z. B. "dPandl/griddly-csv" für auto-release fetch
    openUrl?: string;
    downloadUrl?: string;
    downloadFilename?: string;
    downloadUrls?: {
        windows?: string;
        linux?: string;
        mac?: string;
        android?: string;
    };
    status?: string;
    category: ProjectCategory;
    version: string;
    releaseDate: string;
    updatedDate: string;
    supportedPlatforms?: PlatformSupport; // 'mobile' (nur Smartphone), 'desktop' (nur PC), 'both' (beide)
    mobileCompatible?: boolean; // Abwärtskompatibilität
    /**
     * Bild: Dateiname im App-Ordner (z. B. "icon.ab12cd34ef.png"), Daten-URL (neu hochgeladen, noch nicht
     * veröffentlicht), externe URL oder Text-/Emoji-Icon. Zum Anzeigen immer resolveImage() benutzen.
     */
    icon?: string;
    /** Wie icon: Dateinamen (z. B. "screenshots/ab12cd34ef.png"), Daten-URLs oder externe URLs. */
    screenshots?: string[];
    features?: string[];
    developer?: string;
    /** Ordnername unter projects/ (stabil, wird beim ersten Speichern vergeben). */
    folder?: string;
    /** Nur aus index.json geladen: Details (Screenshots, Features, Downloads …) fehlen noch. */
    summaryOnly?: boolean;
}

export const initialProjects: Project[] = [];

// In-Memory-Cache, damit Folgeaufrufe und Komponenten-Wechsel synchron und ohne Re-Fetch sofort verfügbar sind
let cachedProjects: Project[] | null = null;
let fetchPromise: Promise<Project[]> | null = null;
const detailCache = new Map<string, Promise<Project>>();

const PUBLIC_BASE = `${import.meta.env.BASE_URL}projects/`;

// Basis-URL der Projektdateien (Bilder, projekt.json). Öffentlich: eigene Seite;
// Admin: unveränderliche raw-URL des geladenen Commits (Bilder sofort sichtbar, kein CDN-/Pages-Verzug).
let imageBase = PUBLIC_BASE;

// Grund, warum der Admin-Stand nicht von GitHub geladen werden konnte (sonst null)
let adminLoadError: string | null = null;

export function getAdminLoadError(): string | null {
    return adminLoadError;
}

/** Wandelt einen Bildwert eines Projekts in eine anzeigbare URL um. */
export function resolveImage(project: Pick<Project, 'folder'>, value?: string): string {
    if (!value) return '';
    if (!isImageFileRef(value)) return value;
    if (value.startsWith('../')) return `${imageBase}${value.slice(3)}`; // noch nicht veröffentlichte App mit Bildern einer anderen App
    if (!project.folder) return value; // Daten-URL, externe URL, Text-/Emoji-Icon
    return `${imageBase}${project.folder}/${value}`;
}

/** Kopie des Projekts mit eingebetteten Daten-URLs statt Dateiverweisen (für JSON-Export / KI-Austausch). */
export async function embedImages(project: Project): Promise<Project> {
    const toDataUrl = async (value: string): Promise<string> => {
        if (!value || isDataUrl(value) || !isImageFileRef(value)) return value;
        try {
            const res = await fetch(resolveImage(project, value));
            if (!res.ok) return value;
            const blob = await res.blob();
            return await new Promise<string>((resolve, reject) => {
                const reader = new FileReader();
                reader.onload = () => resolve(reader.result as string);
                reader.onerror = () => reject(reader.error);
                reader.readAsDataURL(blob);
            });
        } catch {
            return value;
        }
    };
    const copy: Project = { ...project };
    delete copy.folder;
    delete copy.summaryOnly;
    if (copy.icon) copy.icon = await toDataUrl(copy.icon);
    if (copy.screenshots) copy.screenshots = await Promise.all(copy.screenshots.map(toDataUrl));
    return copy;
}

// Cache for GitHub release info to prevent hitting the 60 requests/hour IP rate limit
const releaseCache = new Map<string, { data: any; timestamp: number }>();

// Helper to enrich projects with live GitHub release details if githubRepo is specified
async function enrichWithGitHubReleases(projectsList: Project[]): Promise<Project[]> {
    return Promise.all(
        projectsList.map(async (project) => {
            if (!project.githubRepo) return project;
            try {
                // Clean input: remove https://github.com/ and trailing slashes
                const cleanRepo = project.githubRepo
                    .replace(/^https?:\/\/github\.com\//i, '')
                    .trim()
                    .replace(/\/+$/, '');

                if (!cleanRepo) return project;

                // Check cache first (valid for 1 hour)
                let release: any = null;
                const cached = releaseCache.get(cleanRepo);
                if (cached && Date.now() - cached.timestamp < 1000 * 60 * 60) {
                    release = cached.data;
                } else {
                    const res = await fetch(`https://api.github.com/repos/${cleanRepo}/releases/latest`);
                    if (res.ok) {
                        release = await res.json();
                        releaseCache.set(cleanRepo, { data: release, timestamp: Date.now() });
                    }
                }

                if (release) {
                    const version = release.tag_name ? release.tag_name.replace(/^v/, '') : project.version;

                    let downloadUrl = project.downloadUrl;
                    let downloadFilename = project.downloadFilename;
                    const autoDownloadUrls = { ...project.downloadUrls };

                    if (release.assets && release.assets.length > 0) {
                        release.assets.forEach((asset: any) => {
                            const name = (asset.name || '').toLowerCase();
                            const url = asset.browser_download_url;

                            if (name.includes('.exe') || name.includes('-win') || name.includes('.msi')) {
                                autoDownloadUrls.windows = url;
                            } else if (name.includes('.apk')) {
                                autoDownloadUrls.android = url;
                            } else if (name.includes('.dmg') || name.includes('-mac') || name.includes('.pkg')) {
                                autoDownloadUrls.mac = url;
                            } else if (name.includes('.appimage') || name.includes('.deb') || name.includes('-linux') || name.includes('.rpm') || (name.includes('linux') && name.includes('.zip'))) {
                                autoDownloadUrls.linux = url;
                            }
                        });

                        // Default fallback asset
                        if (!downloadUrl && release.assets[0]) {
                            downloadUrl = release.assets[0].browser_download_url;
                            downloadFilename = release.assets[0].name;
                        }
                    }

                    return {
                        ...project,
                        version: version || project.version,
                        downloadUrl: downloadUrl,
                        downloadFilename: downloadFilename,
                        downloadUrls: autoDownloadUrls
                    };
                }
            } catch (e) {
                console.warn(`Could not fetch latest release for ${project.githubRepo}:`, e);
            }
            return project;
        })
    );
}

export function invalidateProjectsCache() {
    cachedProjects = null;
    fetchPromise = null;
    detailCache.clear();
}

async function fetchJson(url: string): Promise<any> {
    const response = await fetch(url, { cache: 'no-cache' });
    if (!response.ok) throw new Error(`HTTP ${response.status} bei ${url}`);
    return response.json();
}

function parseIndex(json: any): Project[] {
    if (!json || !Array.isArray(json.projects)) {
        throw new Error('index.json hat ein unerwartetes Format.');
    }
    return json.projects.map((p: any) => ({ ...p, id: p.id || p.folder, summaryOnly: true }) as Project);
}

/** Öffentlicher Stand: nur index.json (klein). Details werden erst auf der Detailseite nachgeladen. */
async function loadPublicIndex(): Promise<Project[]> {
    try {
        const projects = parseIndex(await fetchJson(`${PUBLIC_BASE}index.json`));
        imageBase = PUBLIC_BASE;
        return projects;
    } catch (e) {
        console.warn('Lokale index.json konnte nicht geladen werden, versuche GitHub:', e);
        // Fallback: roher Branch-Stand auf GitHub (im Testmodus ausschließlich der Testbranch)
        const branch = getAdminTestBranch() || 'main';
        const rawBase = `https://raw.githubusercontent.com/dPandl/dPandl.github.io/${branch}/public/projects/`;
        const projects = parseIndex(await fetchJson(`${rawBase}index.json`));
        imageBase = rawBase;
        return projects;
    }
}

export async function fetchProjects(forceRefresh = false): Promise<Project[]> {
    if (!forceRefresh && cachedProjects && cachedProjects.length > 0) {
        return cachedProjects;
    }

    if (!forceRefresh && fetchPromise) {
        return fetchPromise;
    }

    const promise = (async () => {
        adminLoadError = null;

        // 0. Mit Admin-Token: aktuellen, vollständigen Stand direkt von GitHub (Git Data API)
        const adminToken = localStorage.getItem('by_dp_github_token');
        if (adminToken) {
            try {
                const snapshot = await loadAdminSnapshot({ token: adminToken }, getAdminTargets()[0]);
                imageBase = snapshot.imageBase;
                const enriched = await enrichWithGitHubReleases(snapshot.projects);
                cachedProjects = enriched;
                return enriched;
            } catch (err: any) {
                adminLoadError = err?.message || 'Unbekannter Fehler';
                console.warn('Admin-Stand konnte nicht von GitHub geladen werden, nutze öffentlichen Stand:', err);
            }
        }

        // 1. Öffentlich: nur index.json
        const index = await loadPublicIndex();
        const enriched = await enrichWithGitHubReleases(index);
        cachedProjects = enriched;
        return enriched;
    })();

    fetchPromise = promise;
    // Fehlgeschlagene Ladeversuche nicht dauerhaft merken (Wiederholen muss möglich sein)
    promise.catch(() => {
        if (fetchPromise === promise) fetchPromise = null;
    });
    return promise;
}

/** Lädt die vollständigen Daten einer App (projekt.json). Bereits vollständige Apps kommen direkt zurück. */
export function fetchProjectDetail(project: Project): Promise<Project> {
    if (!project.summaryOnly) return Promise.resolve(project);
    const folder = project.folder;
    if (!folder) return Promise.reject(new Error('Für diese App ist kein Ordner bekannt.'));

    const key = `${imageBase}${folder}`;
    const cached = detailCache.get(key);
    if (cached) return cached;

    const promise = (async () => {
        const json = await fetchJson(`${imageBase}${folder}/projekt.json`);
        if (!json || typeof json !== 'object' || Array.isArray(json)) {
            throw new Error(`${folder}/projekt.json hat ein unerwartetes Format.`);
        }
        const merged: Project = { ...project, ...json, id: project.id, folder };
        delete merged.summaryOnly;
        const [enriched] = await enrichWithGitHubReleases([merged]);
        return enriched;
    })();
    detailCache.set(key, promise);
    promise.catch(() => detailCache.delete(key));
    return promise;
}

export const projects = initialProjects;
