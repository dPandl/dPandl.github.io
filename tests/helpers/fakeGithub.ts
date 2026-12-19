// Minimaler In-Memory-Ersatz für die GitHub Git Data API (nur was der Admin-Service braucht).
import { createHash } from 'node:crypto';

export interface LoggedRequest {
    method: string;
    path: string; // ohne /repos/<owner>/<repo>
    body?: any;
}

interface Commit {
    tree: string;
    parents: string[];
    message: string;
}

const enc = new TextEncoder();

function gitSha(bytes: Uint8Array): string {
    const header = Buffer.from(`blob ${bytes.length}\0`);
    return createHash('sha1').update(header).update(bytes).digest('hex');
}

export class FakeGithub {
    blobs = new Map<string, Uint8Array>();
    trees = new Map<string, Map<string, string>>(); // tree sha -> (path -> blob sha)
    commits = new Map<string, Commit>();
    branches = new Map<string, string>(); // branch -> commit sha
    log: LoggedRequest[] = [];
    private counter = 0;

    /** Wird einmal direkt vor dem Ref-Update (PATCH) des passenden Branches aufgerufen (Konflikt-Simulation). */
    beforePatch: ((branch: string) => void) | null = null;
    /** Liefert für passende Anfragen einen Fehlerstatus. */
    failWhen: ((req: LoggedRequest) => number | null) | null = null;

    addBlob(bytes: Uint8Array | string): string {
        const b = typeof bytes === 'string' ? enc.encode(bytes) : bytes;
        const sha = gitSha(b);
        this.blobs.set(sha, b);
        return sha;
    }

    /** Legt einen Branch mit Dateien an (path -> Inhalt). */
    createBranch(name: string, files: Record<string, Uint8Array | string>): string {
        const tree = new Map<string, string>();
        for (const [p, c] of Object.entries(files)) tree.set(p, this.addBlob(c));
        return this.commitTree(name, tree, [], 'init');
    }

    /** Foreign-Commit: ändert/ergänzt Dateien auf einem Branch (null = löschen). */
    pushFiles(branch: string, files: Record<string, Uint8Array | string | null>, message = 'foreign'): string {
        const head = this.branches.get(branch)!;
        const tree = new Map(this.trees.get(this.commits.get(head)!.tree)!);
        for (const [p, c] of Object.entries(files)) {
            if (c === null) tree.delete(p);
            else tree.set(p, this.addBlob(c));
        }
        return this.commitTree(branch, tree, [head], message);
    }

    private commitTree(branch: string, tree: Map<string, string>, parents: string[], message: string): string {
        const treeSha = this.storeTree(tree);
        const sha = createHash('sha1').update(`commit-${++this.counter}-${treeSha}`).digest('hex');
        this.commits.set(sha, { tree: treeSha, parents, message });
        this.branches.set(branch, sha);
        return sha;
    }

    private storeTree(tree: Map<string, string>): string {
        const sha = createHash('sha1').update(JSON.stringify([...tree].sort())).digest('hex');
        this.trees.set(sha, tree);
        return sha;
    }

    files(branch: string): Map<string, Uint8Array> {
        const tree = this.trees.get(this.commits.get(this.branches.get(branch)!)!.tree)!;
        return new Map([...tree].map(([p, sha]) => [p, this.blobs.get(sha)!]));
    }

    text(branch: string, path: string): string | undefined {
        const f = this.files(branch).get(path);
        return f ? new TextDecoder().decode(f) : undefined;
    }

    commitCount(branch: string): number {
        let n = 0;
        let sha: string | undefined = this.branches.get(branch);
        while (sha) {
            n++;
            sha = this.commits.get(sha)!.parents[0];
        }
        return n;
    }

    requests(method?: string, pathPrefix?: string): LoggedRequest[] {
        return this.log.filter((r) => (!method || r.method === method) && (!pathPrefix || r.path.startsWith(pathPrefix)));
    }

    fetch = async (input: any, init: any = {}): Promise<Response> => {
        const url = String(input);
        const m = /^https:\/\/api\.github\.com\/repos\/[^/]+\/[^/]+(.*)$/.exec(url);
        if (!m) throw new Error(`Unerwarteter Request außerhalb der API: ${url}`);
        const method = (init.method || 'GET').toUpperCase();
        const path = m[1];
        const body = init.body ? JSON.parse(init.body) : undefined;
        const req: LoggedRequest = { method, path, body };
        this.log.push(req);

        const reply = (status: number, json: unknown) =>
            new Response(JSON.stringify(json), { status, headers: { 'Content-Type': 'application/json' } });

        const forced = this.failWhen?.(req);
        if (forced) return reply(forced, { message: `Simulierter Fehler ${forced}` });

        if (method === 'GET' && path === '') return reply(200, { permissions: { push: true } });

        let mm: RegExpExecArray | null;
        if (method === 'GET' && (mm = /^\/git\/ref\/heads\/(.+)$/.exec(path))) {
            const sha = this.branches.get(decodeURIComponent(mm[1]));
            return sha ? reply(200, { object: { sha } }) : reply(404, { message: 'Not Found' });
        }
        if (method === 'GET' && (mm = /^\/git\/commits\/(.+)$/.exec(path))) {
            const c = this.commits.get(mm[1]);
            return c ? reply(200, { sha: mm[1], tree: { sha: c.tree } }) : reply(404, { message: 'Not Found' });
        }
        if (method === 'GET' && (mm = /^\/git\/trees\/([^?]+)\?recursive=1$/.exec(path))) {
            const t = this.trees.get(mm[1]);
            if (!t) return reply(404, { message: 'Not Found' });
            return reply(200, {
                sha: mm[1],
                truncated: false,
                tree: [...t].map(([p, sha]) => ({ path: p, mode: '100644', type: 'blob', sha }))
            });
        }
        if (method === 'GET' && (mm = /^\/git\/blobs\/(.+)$/.exec(path))) {
            const b = this.blobs.get(mm[1]);
            return b ? reply(200, { content: Buffer.from(b).toString('base64'), encoding: 'base64' }) : reply(404, { message: 'Not Found' });
        }
        if (method === 'POST' && path === '/git/blobs') {
            const bytes = new Uint8Array(Buffer.from(body.content, body.encoding === 'base64' ? 'base64' : 'utf8'));
            return reply(201, { sha: this.addBlob(bytes) });
        }
        if (method === 'POST' && path === '/git/trees') {
            const base = this.trees.get(body.base_tree);
            if (!base) return reply(422, { message: 'base_tree unbekannt' });
            const tree = new Map(base);
            for (const e of body.tree) {
                if (e.sha === null) {
                    if (!tree.has(e.path)) return reply(422, { message: `Löschung eines nicht vorhandenen Pfads: ${e.path}` });
                    tree.delete(e.path);
                } else {
                    if (!this.blobs.has(e.sha)) return reply(422, { message: `Unbekannter Blob ${e.sha}` });
                    tree.set(e.path, e.sha);
                }
            }
            return reply(201, { sha: this.storeTree(tree) });
        }
        if (method === 'POST' && path === '/git/commits') {
            const sha = createHash('sha1').update(`commit-${++this.counter}-${body.tree}`).digest('hex');
            this.commits.set(sha, { tree: body.tree, parents: body.parents, message: body.message });
            return reply(201, { sha });
        }
        if (method === 'PATCH' && (mm = /^\/git\/refs\/heads\/(.+)$/.exec(path))) {
            const branch = decodeURIComponent(mm[1]);
            if (this.beforePatch) {
                const hook = this.beforePatch;
                this.beforePatch = null;
                hook(branch);
            }
            const current = this.branches.get(branch);
            if (!current) return reply(404, { message: 'Not Found' });
            const commit = this.commits.get(body.sha);
            if (!commit) return reply(422, { message: 'Object does not exist' });
            if (!commit.parents.includes(current)) return reply(422, { message: 'Update is not a fast forward' });
            this.branches.set(branch, body.sha);
            return reply(200, { object: { sha: body.sha } });
        }
        return reply(404, { message: `Nicht implementiert: ${method} ${path}` });
    };
}
