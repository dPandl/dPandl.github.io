// Entwürfe des Web-Admins im localStorage.
//
// Neues Format (v2): nur geänderte/neue Apps + gelöschte IDs + Reihenfolge. Unveränderte Apps (und ihre
// Bilddateien) stehen nicht im Entwurf, dadurch bleibt er klein. Neue Bilder liegen bis zum Veröffentlichen
// als Daten-URL im Entwurf.
// Altes Format: komplette App-Liste mit Base64-Bildern – wird weiter gelesen.

import type { Project } from '../data/projects';
import { contentHash, iconFileName, isDataUrl, isImageFileRef, parseDataUrl, sameProject, screenshotFileName } from '../shared/projectModel.js';

export const DRAFT_STORAGE_KEY = 'by_dp_admin_draft_projects';

interface DraftV2 {
    v: 2;
    order: string[];
    changed: Project[];
    deleted: string[];
}

const withoutMarker = (p: Project): Project => {
    const copy: Project = { ...p };
    delete copy.summaryOnly;
    return copy;
};

export function buildDraft(list: Project[], original: Project[]): DraftV2 {
    const origById = new Map(original.map((o) => [o.id, o]));
    return {
        v: 2,
        order: list.map((p) => p.id),
        changed: list.filter((p) => !origById.has(p.id) || !sameProject(withoutMarker(origById.get(p.id)!), withoutMarker(p))).map(withoutMarker),
        deleted: original.filter((o) => !list.some((p) => p.id === o.id)).map((o) => o.id)
    };
}

export interface SaveDraftResult {
    ok: boolean;
    error?: string;
}

/** Speichert den Entwurf. Schlägt das fehl (z. B. Speicher voll), wird das gemeldet – nie still verschluckt. */
export function saveDraft(list: Project[], original: Project[]): SaveDraftResult {
    const draft = buildDraft(list, original);
    try {
        if (draft.changed.length === 0 && draft.deleted.length === 0) {
            localStorage.removeItem(DRAFT_STORAGE_KEY);
        } else {
            localStorage.setItem(DRAFT_STORAGE_KEY, JSON.stringify(draft));
        }
        return { ok: true };
    } catch (err: any) {
        return { ok: false, error: err?.message || 'Der lokale Speicher des Browsers ist voll.' };
    }
}

export function clearDraft(): void {
    try {
        localStorage.removeItem(DRAFT_STORAGE_KEY);
    } catch {
        /* ignorieren */
    }
}

/** Im alten Format stehen alle Bilder als Daten-URL. Bilder, die der Datei im Ordner entsprechen, werden wieder auf den Dateinamen zurückgeführt. */
async function normalizeLegacyApp(draftApp: Project, orig: Project | undefined): Promise<Project> {
    if (!orig) return draftApp;
    const existing = new Set([orig.icon, ...(orig.screenshots || [])].filter((v): v is string => typeof v === 'string' && isImageFileRef(v)));
    const toRef = async (value: string, kind: 'icon' | 'screenshot'): Promise<string> => {
        if (!isDataUrl(value)) return value;
        const parsed = parseDataUrl(value);
        if (!parsed || !parsed.ext) return value;
        const hash = await contentHash(parsed.bytes);
        const name = kind === 'icon' ? iconFileName(hash, parsed.ext) : screenshotFileName(hash, parsed.ext);
        return existing.has(name) ? name : value;
    };
    const copy: Project = { ...draftApp, folder: orig.folder };
    if (typeof copy.icon === 'string' && copy.icon) copy.icon = await toRef(copy.icon, 'icon');
    if (Array.isArray(copy.screenshots)) {
        copy.screenshots = await Promise.all(copy.screenshots.map((s) => (typeof s === 'string' && s ? toRef(s, 'screenshot') : s)));
    }
    return copy;
}

/** Stellt den Entwurf auf Basis des aktuell geladenen Stands wieder her (null = kein/ungültiger Entwurf). */
export async function loadDraft(original: Project[]): Promise<Project[] | null> {
    let raw: string | null = null;
    try {
        raw = localStorage.getItem(DRAFT_STORAGE_KEY);
    } catch {
        return null;
    }
    if (!raw) return null;

    try {
        const parsed = JSON.parse(raw);
        const origById = new Map(original.map((o) => [o.id, o]));

        if (Array.isArray(parsed)) {
            // Altes Format: komplette Liste
            if (parsed.length === 0) return null;
            return await Promise.all((parsed as Project[]).map((p) => normalizeLegacyApp(p, origById.get(p.id))));
        }

        if (parsed && parsed.v === 2 && Array.isArray(parsed.changed) && Array.isArray(parsed.deleted) && Array.isArray(parsed.order)) {
            const draft = parsed as DraftV2;
            const byId = new Map<string, Project>(original.map((o) => [o.id, o]));
            draft.changed.forEach((c) => byId.set(c.id, c));
            draft.deleted.forEach((id) => byId.delete(id));
            const list: Project[] = [];
            draft.order.forEach((id) => {
                const p = byId.get(id);
                if (p) {
                    list.push(p);
                    byId.delete(id);
                }
            });
            byId.forEach((p) => list.push(p)); // inzwischen neu auf GitHub hinzugekommene Apps
            return list;
        }
    } catch (e) {
        console.warn('Fehler beim Laden des Admin-Entwurfs:', e);
    }
    return null;
}
