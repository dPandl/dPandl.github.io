import React from 'react';

interface AdminPublishBarProps {
    pendingCount: number;
    isPublishing: boolean;
    publishError: string | null;
    publishSuccess: boolean;
    onPublish: () => void;
    onDiscard: () => void;
    onOpenReview: () => void;
    /** Testmodus: Name des Branches, auf den ausschließlich gelesen und geschrieben wird */
    testBranch?: string | null;
    /** Warnung, z. B. wenn der Entwurf nicht lokal gesichert werden konnte oder der GitHub-Stand fehlt */
    warning?: string | null;
    /** Veröffentlichung war nur teilweise erfolgreich und kann wiederholt werden */
    incomplete?: boolean;
}

const AdminPublishBar: React.FC<AdminPublishBarProps> = ({
    pendingCount,
    isPublishing,
    publishError,
    publishSuccess,
    onPublish,
    onDiscard,
    onOpenReview,
    testBranch,
    warning,
    incomplete
}) => {
    const showMainBar = pendingCount > 0 || publishSuccess || Boolean(publishError) || Boolean(warning) || Boolean(incomplete);
    if (!showMainBar && !testBranch) {
        return null;
    }

    return (
        <div className="sticky top-0 z-40 w-full">
        {testBranch && (
            <div role="status" className="w-full bg-fuchsia-700 text-white border-b border-fuchsia-300/40 shadow-md">
                <div className="max-w-7xl mx-auto px-4 sm:px-6 py-2 flex flex-wrap items-center justify-center gap-x-3 gap-y-1 text-xs sm:text-sm text-center">
                    <span className="px-2.5 py-0.5 rounded-md bg-white text-fuchsia-800 font-extrabold uppercase tracking-wider">Testmodus</span>
                    <span>
                        Der Admin liest und schreibt ausschließlich den Branch <strong className="font-mono">{testBranch}</strong> – nicht main oder gh-pages.
                    </span>
                </div>
            </div>
        )}
        {showMainBar && (
        <aside 
            aria-label="Admin Statusleiste für ungespeicherte Änderungen"
            className="w-full bg-gradient-to-r from-amber-500/95 via-orange-500/95 to-amber-600/95 text-white shadow-xl backdrop-blur-md border-b border-amber-300/30 transition-all duration-300"
        >
            <div className="max-w-7xl mx-auto px-4 sm:px-6 py-3 flex flex-col sm:flex-row items-center justify-between gap-3">
                <div className="flex items-center gap-3 text-center sm:text-left">
                    <div className="w-9 h-9 rounded-xl bg-white/20 backdrop-blur-sm flex items-center justify-center shrink-0 shadow-inner">
                        {publishSuccess ? (
                            <svg xmlns="http://www.w3.org/2000/svg" className="h-5 w-5 text-white" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.5} d="M5 13l4 4L19 7" />
                            </svg>
                        ) : (
                            <span className="text-lg">⚡</span>
                        )}
                    </div>
                    <div>
                        {publishSuccess ? (
                            <p className="font-bold text-sm sm:text-base text-white">
                                {testBranch
                                    ? `Alle Änderungen wurden erfolgreich auf den Testbranch ${testBranch} committet!`
                                    : 'Alle Änderungen wurden erfolgreich auf GitHub committet (main und gh-pages)!'}
                            </p>
                        ) : (
                            <>
                                <p className="font-bold text-sm sm:text-base leading-tight">
                                    {incomplete && pendingCount === 0
                                        ? 'Veröffentlichung unvollständig'
                                        : `${pendingCount} ungespeicherte ${pendingCount === 1 ? 'Änderung' : 'Änderungen'} im Entwurf`}
                                </p>
                                <p className="text-xs text-amber-100 opacity-90">
                                    {incomplete && pendingCount === 0
                                        ? 'Klicke auf Veröffentlichen, um den fehlgeschlagenen Teil zu wiederholen.'
                                        : 'Änderungen sind sofort sichtbar. Klicke auf Veröffentlichen, um sie als einen Commit auf GitHub zu sichern.'}
                                </p>
                            </>
                        )}
                        {warning && (
                            <p className="text-xs text-white font-semibold mt-0.5 bg-black/30 px-2 py-0.5 rounded">
                                Hinweis: {warning}
                            </p>
                        )}
                        {publishError && (
                            <p className="text-xs text-red-100 font-semibold mt-0.5 bg-red-900/40 px-2 py-0.5 rounded">
                                Fehler: {publishError}
                            </p>
                        )}
                    </div>
                </div>

                <div className="flex flex-wrap items-center gap-2 w-full sm:w-auto justify-end">
                    {!publishSuccess && (
                        <>
                            <button
                                onClick={onOpenReview}
                                disabled={isPublishing}
                                className="px-3.5 py-1.5 text-xs sm:text-sm font-semibold text-white bg-black/25 hover:bg-black/35 rounded-xl border border-white/20 transition-all flex items-center gap-1.5"
                                title="Genaue Liste aller geänderten Apps und Felder anzeigen"
                            >
                                <svg xmlns="http://www.w3.org/2000/svg" className="h-4 w-4 text-amber-200" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 12a3 3 0 11-6 0 3 3 0 016 0z" />
                                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M2.458 12C3.732 7.943 7.523 5 12 5c4.478 0 8.268 2.943 9.542 7-1.274 4.057-5.064 7-9.542 7-4.477 0-8.268-2.943-9.542-7z" />
                                </svg>
                                Änderungen ansehen ({pendingCount})
                            </button>

                            <button
                                onClick={onDiscard}
                                disabled={isPublishing}
                                className="px-3 py-1.5 text-xs sm:text-sm font-semibold text-white/80 hover:text-white bg-black/20 hover:bg-black/30 rounded-xl transition-all disabled:opacity-50"
                                title="Entwürfe verwerfen und Stand von GitHub wiederherstellen"
                            >
                                Verwerfen
                            </button>
                        </>
                    )}
                    
                    {!publishSuccess && (
                        <button
                            onClick={onPublish}
                            disabled={isPublishing}
                            className="px-4 py-2 text-xs sm:text-sm font-bold bg-white text-orange-600 hover:bg-orange-50 rounded-xl shadow-md shadow-black/10 hover:shadow-lg transition-all flex items-center gap-2 disabled:opacity-60 active:scale-95"
                        >
                            {isPublishing ? (
                                <>
                                    <svg className="animate-spin h-4 w-4 text-orange-600" xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24">
                                        <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4"></circle>
                                        <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z"></path>
                                    </svg>
                                    Veröffentliche auf GitHub...
                                </>
                            ) : (
                                <>
                                    <svg xmlns="http://www.w3.org/2000/svg" className="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.5} d="M4 16v1a3 3 0 003 3h10a3 3 0 003-3v-1m-4-8l-4-4m0 0L8 8m4-4v12" />
                                    </svg>
                                    Auf GitHub veröffentlichen
                                </>
                            )}
                        </button>
                    )}
                </div>
            </div>
        </aside>
        )}
        </div>
    );
};

export default AdminPublishBar;
