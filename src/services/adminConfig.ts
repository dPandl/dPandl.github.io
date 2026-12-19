import { getTargets, type BranchTarget } from './githubAdminService';

/**
 * Testmodus: Ist VITE_ADMIN_TEST_BRANCH gesetzt (siehe `npm run dev:test`), liest und schreibt
 * der Web-Admin ausschließlich diesen Branch – nie main oder gh-pages.
 */
export function getAdminTestBranch(): string | null {
    const value = import.meta.env.VITE_ADMIN_TEST_BRANCH;
    return value && value.trim() ? value.trim() : null;
}

export function getAdminTargets(): BranchTarget[] {
    return getTargets(getAdminTestBranch());
}
