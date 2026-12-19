// Gemeinsame, reine Hilfsfunktionen für die Projekt-Ordner-Struktur.
// Werden von den Node-Skripten (scripts/*.js) UND von der App (src/) benutzt,
// damit Migration, Index-Skript und Web-Admin exakt dasselbe Ergebnis erzeugen.
// Keine Node- oder DOM-spezifischen APIs verwenden (nur atob/btoa, TextEncoder, crypto.subtle).

/** Felder, die in index.json stehen (alles, was Start-/Übersichtsseite, Suche und Filter brauchen). */
export const INDEX_FIELDS = [
    'id',
    'folder',
    'title',
    'tagline',
    'description',
    'longDescription',
    'color',
    'glowColor',
    'isFeatured',
    'githubRepo',
    'status',
    'category',
    'version',
    'releaseDate',
    'updatedDate',
    'supportedPlatforms',
    'mobileCompatible',
    'icon'
];

export const INDEX_SCHEMA = 1;

const FILE_REF_RE = /^(?!\/)[^\s:\\?#]+\.(png|jpe?g|webp|gif|svg|avif|ico|bmp)$/i;

/** true, wenn der Wert ein Verweis auf eine Bilddatei im App-Ordner ist (z. B. "icon.ab12.png", "screenshots/x.webp"). */
export function isImageFileRef(value) {
    return typeof value === 'string' && FILE_REF_RE.test(value);
}

export function isDataUrl(value) {
    return typeof value === 'string' && value.startsWith('data:');
}

const MIME_TO_EXT = {
    'image/png': 'png',
    'image/jpeg': 'jpg',
    'image/jpg': 'jpg',
    'image/webp': 'webp',
    'image/gif': 'gif',
    'image/svg+xml': 'svg',
    'image/avif': 'avif',
    'image/bmp': 'bmp',
    'image/x-icon': 'ico',
    'image/vnd.microsoft.icon': 'ico'
};

export function base64ToBytes(b64) {
    const binary = atob(b64.replace(/\s/g, ''));
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    return bytes;
}

export function bytesToBase64(bytes) {
    let binary = '';
    const chunk = 0x8000;
    for (let i = 0; i < bytes.length; i += chunk) {
        binary += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
    }
    return btoa(binary);
}

/**
 * Zerlegt eine Daten-URL verlustfrei in Bytes.
 * @returns {{ mime: string, ext: string | null, bytes: Uint8Array } | null}
 */
export function parseDataUrl(url) {
    const match = /^data:([^;,]*)((?:;[^;,]*)*),([\s\S]*)$/.exec(url);
    if (!match) return null;
    const mime = (match[1] || '').trim().toLowerCase();
    const isBase64 = /;base64/i.test(match[2] || '');
    let bytes;
    try {
        bytes = isBase64
            ? base64ToBytes(match[3])
            : new TextEncoder().encode(decodeURIComponent(match[3]));
    } catch {
        return null;
    }
    return { mime, ext: MIME_TO_EXT[mime] || null, bytes };
}

function toHex(buffer) {
    return Array.from(new Uint8Array(buffer), (b) => b.toString(16).padStart(2, '0')).join('');
}

/** Kurzer Inhalts-Hash (10 Hex-Zeichen von SHA-256) für Dateinamen. */
export async function contentHash(bytes) {
    const digest = await globalThis.crypto.subtle.digest('SHA-256', bytes);
    return toHex(digest).slice(0, 10);
}

/** Git-Blob-SHA-1 (wie `git hash-object`), um unveränderte Dateien nicht erneut hochzuladen. */
export async function gitBlobSha(bytes) {
    const header = new TextEncoder().encode(`blob ${bytes.length}\0`);
    const all = new Uint8Array(header.length + bytes.length);
    all.set(header, 0);
    all.set(bytes, header.length);
    const digest = await globalThis.crypto.subtle.digest('SHA-1', all);
    return toHex(digest);
}

export function iconFileName(hash, ext) {
    return `icon.${hash}.${ext}`;
}

export function screenshotFileName(hash, ext) {
    return `screenshots/${hash}.${ext}`;
}

const RESERVED_NAMES = new Set([
    'con', 'prn', 'aux', 'nul', 'index',
    'com1', 'com2', 'com3', 'com4', 'com5', 'com6', 'com7', 'com8', 'com9',
    'lpt1', 'lpt2', 'lpt3', 'lpt4', 'lpt5', 'lpt6', 'lpt7', 'lpt8', 'lpt9'
]);

/** Lesbarer, dateisystemsicherer Slug (a-z, 0-9, Bindestrich). */
export function slugify(text) {
    const slug = String(text || '')
        .toLowerCase()
        .replace(/ä/g, 'ae')
        .replace(/ö/g, 'oe')
        .replace(/ü/g, 'ue')
        .replace(/ß/g, 'ss')
        .normalize('NFKD')
        .replace(/[\u0300-\u036f]/g, '')
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '')
        .slice(0, 60)
        .replace(/-+$/g, '');
    return slug;
}

/** Basisname für den Ordner einer neuen App (automatische Platzhalter-IDs "app-1234" ignorieren). */
export function folderBaseName(project) {
    const id = String(project.id || '');
    const base = /^app-\d+$/.test(id) ? slugify(project.title) || slugify(id) : slugify(id) || slugify(project.title);
    const name = base || 'app';
    return RESERVED_NAMES.has(name) ? `${name}-app` : name;
}

/** Liefert einen noch nicht vergebenen Ordnernamen (Vergleich ohne Groß-/Kleinschreibung). */
export function uniqueFolderName(base, taken) {
    const lowerTaken = new Set(Array.from(taken, (t) => String(t).toLowerCase()));
    if (!lowerTaken.has(base)) return base;
    for (let i = 2; i < 10000; i++) {
        const candidate = `${base}-${i}`;
        if (!lowerTaken.has(candidate)) return candidate;
    }
    throw new Error(`Kein freier Ordnername für "${base}" gefunden.`);
}

/** Schlüssel-unabhängiger JSON-Vergleichsstring. */
export function stableStringify(value) {
    return JSON.stringify(value, (_key, val) => {
        if (val && typeof val === 'object' && !Array.isArray(val)) {
            const sorted = {};
            for (const k of Object.keys(val).sort()) sorted[k] = val[k];
            return sorted;
        }
        return val;
    });
}

export function sameProject(a, b) {
    return stableStringify(a) === stableStringify(b);
}

/** Baut den schlanken Eintrag für index.json aus den vollständigen App-Daten. */
export function toIndexEntry(project, folder) {
    const source = { ...project, folder };
    const entry = {};
    for (const key of INDEX_FIELDS) {
        const value = source[key];
        if (value !== undefined && value !== null) entry[key] = value;
    }
    if (!entry.id) entry.id = folder;
    return entry;
}

export function serializeIndex(entries) {
    return JSON.stringify({ schema: INDEX_SCHEMA, projects: entries }, null, 2) + '\n';
}

export function serializeProject(project) {
    return JSON.stringify(project, null, 2) + '\n';
}

/** Alle Bildwerte (Icon + Screenshots) einer App als [Feld, Index, Wert]. */
export function listImageValues(project) {
    const result = [];
    if (project.icon) result.push({ field: 'icon', index: -1, value: project.icon });
    (project.screenshots || []).forEach((value, index) => {
        if (value) result.push({ field: 'screenshots', index, value });
    });
    return result;
}
