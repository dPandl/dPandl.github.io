/// <reference types="vite/client" />

interface ImportMetaEnv {
    /** Test-Modus: Branch, auf den der Web-Admin ausschließlich liest und schreibt (z. B. test/projekt-ordner). */
    readonly VITE_ADMIN_TEST_BRANCH?: string;
}

interface ImportMeta {
    readonly env: ImportMetaEnv;
}
