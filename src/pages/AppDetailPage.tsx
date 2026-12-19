import React, { useState } from 'react';
import ReactDOM from 'react-dom';
import { Project, resolveImage, embedImages } from '../data/projects';
import { useProjectDetail } from '../hooks/useProjectDetail';
import { useDeviceType } from '../hooks/useDeviceType';
import { getHexGradient } from '../utils/colorUtils';

interface AppDetailPageProps {
    app: Project;
    onBack: () => void;
    isAdmin?: boolean;
    onEditApp?: (app: Project) => void;
    onDeleteApp?: (app: Project) => void;
}

const AppDetailPage: React.FC<AppDetailPageProps> = ({ app: appSummary, onBack, isAdmin, onEditApp, onDeleteApp }) => {
    // Aus index.json stammende Apps werden hier um die Details (Screenshots, Downloads …) ergänzt
    const { project: app, status: detailStatus, error: detailError, retry: retryDetail } = useProjectDetail(appSummary);
    const detailsLoading = detailStatus === 'loading';
    const { isMobile } = useDeviceType();
    const [selectedScreenshotIndex, setSelectedScreenshotIndex] = useState<number | null>(null);
    const [copiedJson, setCopiedJson] = useState<boolean>(false);

    // Export mit eingebetteten Bildern (Daten-URLs), damit das JSON eigenständig an eine KI weitergegeben werden kann
    const handleCopyAppJson = async () => {
        const jsonStr = JSON.stringify(await embedImages(app), null, 2);
        try {
            await navigator.clipboard.writeText(jsonStr);
            setCopiedJson(true);
            setTimeout(() => setCopiedJson(false), 2500);
        } catch (err) {
            console.warn('Kopieren in die Zwischenablage fehlgeschlagen:', err);
        }
    };

    const handleDownloadAppJson = async () => {
        const jsonStr = JSON.stringify(await embedImages(app), null, 2);
        const blob = new Blob([jsonStr], { type: 'application/json' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `${app.id || 'app'}.json`;
        a.click();
        URL.revokeObjectURL(url);
    };

    const screenshots = app.screenshots || [];

    const handlePrevScreenshot = (e?: React.MouseEvent) => {
        if (e) e.stopPropagation();
        if (selectedScreenshotIndex !== null && screenshots.length > 0) {
            setSelectedScreenshotIndex((selectedScreenshotIndex - 1 + screenshots.length) % screenshots.length);
        }
    };

    const handleNextScreenshot = (e?: React.MouseEvent) => {
        if (e) e.stopPropagation();
        if (selectedScreenshotIndex !== null && screenshots.length > 0) {
            setSelectedScreenshotIndex((selectedScreenshotIndex + 1) % screenshots.length);
        }
    };

    React.useEffect(() => {
        const handleKeyDown = (e: KeyboardEvent) => {
            if (selectedScreenshotIndex === null) return;
            if (e.key === 'ArrowRight') {
                handleNextScreenshot();
            } else if (e.key === 'ArrowLeft') {
                handlePrevScreenshot();
            } else if (e.key === 'Escape') {
                setSelectedScreenshotIndex(null);
            }
        };

        if (selectedScreenshotIndex !== null) {
            document.body.style.overflow = 'hidden';
            window.addEventListener('keydown', handleKeyDown);
        } else {
            document.body.style.overflow = '';
        }

        return () => {
            document.body.style.overflow = '';
            window.removeEventListener('keydown', handleKeyDown);
        };
    }, [selectedScreenshotIndex, screenshots.length]);

    const appHex = app.color || '#06b6d4';
    const backgroundGradient = getHexGradient(appHex, 0.25);

    return (
        <div className="container mx-auto px-4 py-8 sm:py-12 max-w-5xl animate-reveal">
            {/* Back Button */}
            <button
                onClick={onBack}
                className="inline-flex items-center gap-2 mb-8 px-4 py-2 rounded-xl bg-white dark:bg-gray-800 text-gray-700 dark:text-gray-200 border border-gray-200 dark:border-gray-700 hover:bg-gray-50 dark:hover:bg-gray-700 transition-all font-medium text-sm shadow-sm"
            >
                <svg xmlns="http://www.w3.org/2000/svg" className="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M10 19l-7-7m0 0l7-7m-7 7h18" />
                </svg>
                Zurück zum App Hub
            </button>

            {/* Main Header / Card */}
            <div className="bg-white dark:bg-gray-800/80 backdrop-blur-xl border border-gray-200 dark:border-gray-700/80 rounded-3xl p-6 sm:p-10 shadow-xl mb-10">
                <div className="flex flex-col md:flex-row gap-6 sm:gap-8 items-start md:items-center">
                    {/* App Icon */}
                    <div 
                        style={{ background: backgroundGradient }}
                        className="w-28 h-28 sm:w-36 sm:h-36 rounded-3xl flex items-center justify-center text-white text-4xl sm:text-5xl font-extrabold shadow-lg shrink-0 overflow-hidden"
                    >
                        {app.icon ? (
                            <img src={resolveImage(app, app.icon)} alt={app.title} className="w-full h-full object-cover rounded-3xl" />
                        ) : (
                            app.title.substring(0, 2).toUpperCase()
                        )}
                    </div>

                    {/* App Header Info */}
                    <div className="flex-grow space-y-3">
                        <div className="flex flex-wrap items-center gap-3">
                            <span className="px-3 py-1 text-xs font-semibold rounded-full bg-cyan-500/10 text-cyan-600 dark:text-cyan-400 border border-cyan-500/20">
                                {app.category}
                            </span>
                            {app.status && (
                                <span className="px-3 py-1 text-xs font-semibold rounded-full bg-amber-500/10 text-amber-600 dark:text-amber-400 border border-amber-500/20">
                                    {app.status}
                                </span>
                            )}
                        </div>

                        <h1 className="text-3xl sm:text-4xl font-extrabold text-gray-900 dark:text-white tracking-tight">
                            {app.title}
                        </h1>

                        <p className="text-base sm:text-lg text-gray-600 dark:text-gray-300 font-medium">
                            {app.tagline || app.description}
                        </p>

                        <p className="text-xs text-gray-400 dark:text-gray-500">
                            Entwickelt von <span className="font-semibold text-gray-700 dark:text-gray-300">{app.developer || 'by-dp'}</span>
                        </p>
                    </div>

                    {/* Action Buttons ("Öffnen", "Herunterladen") & Admin Buttons */}
                    <div className="flex flex-col gap-3 w-full md:w-auto shrink-0 pt-4 md:pt-0 border-t md:border-t-0 border-gray-100 dark:border-gray-700 items-stretch md:items-end">
                        {isAdmin && (
                            <div className="flex flex-col gap-2 mb-2 w-full">
                                <div className="flex items-center gap-2 w-full">
                                    <button
                                        onClick={() => onEditApp && onEditApp(app)}
                                        disabled={detailStatus !== 'ready'}
                                        className="flex-1 px-4 py-2 bg-amber-500/10 hover:bg-amber-500/20 text-amber-600 dark:text-amber-400 border border-amber-500/30 rounded-xl text-xs font-bold transition-all flex items-center justify-center gap-1.5"
                                    >
                                        <svg xmlns="http://www.w3.org/2000/svg" className="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                                            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M11 5H6a2 2 0 00-2 2v11a2 2 0 002 2h11a2 2 0 002-2v-5m-1.414-9.414a2 2 0 112.828 2.828L11.828 15H9v-2.828l8.586-8.586z" />
                                        </svg>
                                        Bearbeiten
                                    </button>

                                    <button
                                        onClick={() => onDeleteApp && onDeleteApp(app)}
                                        disabled={detailStatus !== 'ready'}
                                        className="px-3 py-2 bg-rose-500/10 hover:bg-rose-500/20 text-rose-600 dark:text-rose-400 border border-rose-500/30 rounded-xl text-xs font-bold transition-all flex items-center justify-center gap-1.5"
                                    >
                                        <svg xmlns="http://www.w3.org/2000/svg" className="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                                            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16" />
                                        </svg>
                                        Entfernen
                                    </button>
                                </div>

                                <div className="flex items-center gap-2 w-full">
                                    <button
                                        onClick={handleCopyAppJson}
                                        className="flex-1 px-3 py-2 bg-cyan-500/10 hover:bg-cyan-500/20 text-cyan-700 dark:text-cyan-300 border border-cyan-500/30 rounded-xl text-xs font-bold transition-all flex items-center justify-center gap-1.5"
                                        title="Kopiert das komplette JSON dieser App in die Zwischenablage für deine Coding-KI"
                                    >
                                        <svg xmlns="http://www.w3.org/2000/svg" className="h-4 w-4 text-cyan-600 dark:text-cyan-400" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                                            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M8 16H6a2 2 0 01-2-2V6a2 2 0 012-2h8a2 2 0 012 2v2m-6 12h8a2 2 0 002-2v-8a2 2 0 00-2-2h-8a2 2 0 00-2 2v8a2 2 0 002 2z" />
                                        </svg>
                                        {copiedJson ? 'Kopiert! ✓' : 'JSON für KI kopieren'}
                                    </button>

                                    <button
                                        onClick={handleDownloadAppJson}
                                        className="px-3 py-2 bg-gray-100 dark:bg-gray-800 hover:bg-gray-200 dark:hover:bg-gray-700 text-gray-700 dark:text-gray-300 border border-gray-200 dark:border-gray-700 rounded-xl text-xs font-bold transition-all flex items-center justify-center gap-1.5"
                                        title="App als .json Datei herunterladen"
                                    >
                                        <svg xmlns="http://www.w3.org/2000/svg" className="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                                            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 16v1a3 3 0 003 3h10a3 3 0 003-3v-1m-4-4l-4 4m0 0l-4-4m4 4V4" />
                                        </svg>
                                        .json
                                    </button>
                                </div>
                            </div>
                        )}

                        {detailsLoading && (
                            <div className="h-[52px] w-full md:w-48 rounded-2xl bg-gray-200 dark:bg-gray-700 animate-pulse" aria-label="Links werden geladen" />
                        )}

                        {!detailsLoading && app.openUrl && (
                            <a
                                href={app.openUrl}
                                className="px-8 py-3.5 bg-gradient-to-r from-cyan-500 to-blue-600 hover:from-cyan-600 hover:to-blue-700 text-white font-bold rounded-2xl shadow-lg shadow-cyan-500/25 transition-all text-center flex items-center justify-center gap-2 hover:scale-[1.02]"
                            >
                                <svg xmlns="http://www.w3.org/2000/svg" className="h-5 w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M10 6H6a2 2 0 00-2 2v10a2 2 0 002 2h10a2 2 0 002-2v-4M14 4h6m0 0v6m0-6L10 14" />
                                </svg>
                                App Öffnen
                            </a>
                        )}

                        {!detailsLoading && (() => {
                            // Smart OS detection for best download link & icon
                            const ua = navigator.userAgent.toLowerCase();
                            let activeDownloadUrl = app.downloadUrl;
                            let osName = 'Desktop';

                            if (app.downloadUrls) {
                                if (ua.includes('win') && app.downloadUrls.windows) {
                                    activeDownloadUrl = app.downloadUrls.windows;
                                    osName = 'windows';
                                } else if (ua.includes('android') && app.downloadUrls.android) {
                                    activeDownloadUrl = app.downloadUrls.android;
                                    osName = 'android';
                                } else if (ua.includes('mac') && app.downloadUrls.mac) {
                                    activeDownloadUrl = app.downloadUrls.mac;
                                    osName = 'mac';
                                } else if (ua.includes('linux') && app.downloadUrls.linux) {
                                    activeDownloadUrl = app.downloadUrls.linux;
                                    osName = 'linux';
                                }
                            }

                            if (!activeDownloadUrl) return null;

                            // OS Icons
                            const renderOsIcon = () => {
                                switch (osName) {
                                    case 'windows':
                                        return (
                                            <svg className="h-4 w-4 fill-current" viewBox="0 0 24 24">
                                                <path d="M0 3.449L9.75 2.1v9.451H0m10.95-9.6L24 0v11.4H10.95M0 12.6h9.75v9.451L0 20.699M10.95 12.6H24V24l-13.05-1.8" />
                                            </svg>
                                        );
                                    case 'android':
                                        return (
                                            <svg className="h-4.5 w-4.5 fill-current" viewBox="0 0 24 24">
                                                <path d="M17.523 15.3414c-.5511 0-.9993-.4486-.9993-.9997s.4482-.9993.9993-.9993c.5511 0 .9993.4482.9993.9993s-.4482.9997-.9993.9997m-11.046 0c-.5511 0-.9993-.4486-.9993-.9997s.4482-.9993.9993-.9993c.5511 0 .9993.4482.9993.9993s-.4482.9997-.9993.9997m11.4045-6.02l1.9973-3.4592a.416.416 0 00-.1522-.5676.416.416 0 00-.5676.1522l-2.0223 3.5028C15.5902 8.3585 13.8531 8 12 8s-3.5902.3585-5.1367.9501L4.841 5.4473a.416.416 0 00-.5676-.1522.416.416 0 00-.1522.5676l1.9973 3.4592C2.6889 11.0867.348 14.3415.0042 18.27h23.9916c-.3438-3.9285-2.6847-7.1833-6.1143-8.9486" />
                                            </svg>
                                        );
                                    case 'mac':
                                        return (
                                            <svg className="h-4.5 w-4.5 fill-current" viewBox="0 0 24 24">
                                                <path d="M18.71 19.5c-.83 1.24-1.71 2.45-3.05 2.47-1.34.03-1.77-.79-3.29-.79-1.53 0-2 .77-3.27.82-1.31.05-2.3-1.32-3.14-2.53C4.25 17 2.94 12.45 4.7 9.39c.87-1.52 2.43-2.48 4.12-2.51 1.28-.02 2.5.87 3.29.87.78 0 2.26-1.07 3.81-.91.65.03 2.47.26 3.64 1.98-.09.06-2.17 1.28-2.15 3.81.03 3.02 2.65 4.03 2.68 4.04-.03.07-.42 1.44-1.38 2.83M15.97 4.32c.67-.82 1.12-1.95.99-3.08-1 .04-2.16.67-2.86 1.48-.62.72-1.16 1.87-1.01 2.99 1.11.09 2.22-.57 2.88-1.39z" />
                                            </svg>
                                        );
                                    case 'linux':
                                        return (
                                            <svg className="h-4.5 w-4.5 fill-current" viewBox="0 0 24 24">
                                                <path d="M12.002 0c-2.82 0-5.109 2.289-5.109 5.11 0 1.258.46 2.408 1.22 3.303a11.233 11.233 0 00-4.088 8.653c0 .248.016.492.046.732a3.864 3.864 0 00-1.783 3.256c0 1.625 1.002 2.946 2.238 2.946.99 0 1.833-.846 2.14-2.025a15.82 15.82 0 005.336.925c1.88 0 3.666-.328 5.336-.925.307 1.179 1.15 2.025 2.14 2.025 1.236 0 2.238-1.321 2.238-2.946 0-1.428-.775-2.64-1.783-3.256.03-.24.046-.484.046-.732a11.233 11.233 0 00-4.088-8.653c.76-.895 1.22-2.045 1.22-3.303C17.11 2.289 14.822 0 12.002 0z" />
                                            </svg>
                                        );
                                    default:
                                        return null;
                                }
                            };

                            return (
                                <a
                                    href={activeDownloadUrl}
                                    download={app.downloadFilename || true}
                                    className="px-8 py-3.5 bg-gray-900 hover:bg-black dark:bg-gray-700/90 dark:hover:bg-gray-600 text-white font-bold rounded-2xl shadow-lg shadow-gray-900/20 transition-all text-center flex items-center justify-center gap-2.5 hover:scale-[1.02] border border-gray-700/50"
                                >
                                    <svg xmlns="http://www.w3.org/2000/svg" className="h-5 w-5 text-cyan-400" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 16v1a3 3 0 003 3h10a3 3 0 003-3v-1m-4-4l-4 4m0 0l-4-4m4 4V4" />
                                    </svg>
                                    <span>Herunterladen</span>
                                    {renderOsIcon() && (
                                        <span className="ml-0.5 p-1 rounded-md bg-white/10 flex items-center justify-center text-gray-200">
                                            {renderOsIcon()}
                                        </span>
                                    )}
                                </a>
                            );
                        })()}

                        {!detailsLoading && !app.openUrl && !app.downloadUrl && (!app.downloadUrls || !Object.values(app.downloadUrls).some(Boolean)) && (
                            <span className="px-6 py-3 bg-gray-100 dark:bg-gray-700 text-gray-500 dark:text-gray-400 rounded-2xl text-sm font-semibold text-center">
                                Bald verfügbar
                            </span>
                        )}

                        {/* Device Compatibility Status Badge directly under Action Buttons */}
                        {(() => {
                            const platform = app.supportedPlatforms || (app.mobileCompatible ? 'both' : 'desktop');
                            const isSupportedOnCurrentDevice = 
                                platform === 'both' || 
                                (platform === 'mobile' && isMobile) || 
                                (platform === 'desktop' && !isMobile);

                            // Desktop Symbol SVG
                            const DesktopIcon = (
                                <svg xmlns="http://www.w3.org/2000/svg" className="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9.75 17L9 20l-1 1h8l-1-1-.75-3M3 13h18M5 17h14a2 2 0 002-2V5a2 2 0 00-2-2H5a2 2 0 00-2 2v10a2 2 0 002 2z" />
                                </svg>
                            );

                            // Smartphone/Phone Symbol SVG
                            const PhoneIcon = (
                                <svg xmlns="http://www.w3.org/2000/svg" className="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 18h.01M8 21h8a2 2 0 002-2V5a2 2 0 00-2-2H8a2 2 0 00-2 2v14a2 2 0 002 2z" />
                                </svg>
                            );

                            const currentDeviceIcon = isMobile ? PhoneIcon : DesktopIcon;

                            if (isSupportedOnCurrentDevice) {
                                return (
                                    <div className="mt-1 px-4 py-2 rounded-xl bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border border-emerald-500/20 text-xs font-bold flex items-center justify-center gap-2 shadow-sm">
                                        {currentDeviceIcon}
                                        <span>Unterstützt</span>
                                    </div>
                                );
                            } else {
                                return (
                                    <div className="mt-1 px-4 py-2 rounded-xl bg-rose-500/10 text-rose-600 dark:text-rose-400 border border-rose-500/20 text-xs font-bold flex items-center justify-center gap-2 shadow-sm">
                                        {currentDeviceIcon}
                                        <span>Nicht unterstützt</span>
                                    </div>
                                );
                            }
                        })()}
                    </div>
                </div>

                {/* Metadata Stats Bar */}
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 mt-8 pt-8 border-t border-gray-100 dark:border-gray-700/60 text-center">
                    <div className="p-3 rounded-2xl bg-gray-50 dark:bg-gray-900/40">
                        <span className="block text-xs uppercase tracking-wider text-gray-400 font-semibold mb-1">Version</span>
                        <span className="text-base font-bold text-gray-900 dark:text-white">{app.version}</span>
                    </div>
                    <div className="p-3 rounded-2xl bg-gray-50 dark:bg-gray-900/40">
                        <span className="block text-xs uppercase tracking-wider text-gray-400 font-semibold mb-1">Kategorie</span>
                        <span className="text-base font-bold text-gray-900 dark:text-white">{app.category}</span>
                    </div>
                    <div className="p-3 rounded-2xl bg-gray-50 dark:bg-gray-900/40">
                        <span className="block text-xs uppercase tracking-wider text-gray-400 font-semibold mb-1">Veröffentlichung</span>
                        <span className="text-base font-bold text-gray-900 dark:text-white">{app.releaseDate}</span>
                    </div>
                    <div className="p-3 rounded-2xl bg-gray-50 dark:bg-gray-900/40">
                        <span className="block text-xs uppercase tracking-wider text-gray-400 font-semibold mb-1">Letztes Update</span>
                        <span className="text-base font-bold text-gray-900 dark:text-white">{app.updatedDate}</span>
                    </div>
                </div>
            </div>

            {/* Ladezustand / Fehler der Detaildaten */}
            {detailsLoading && (
                <div className="mb-12" aria-busy="true">
                    <div className="h-8 w-64 rounded-lg bg-gray-200 dark:bg-gray-700 animate-pulse mb-6" />
                    <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-4">
                        {[1, 2, 3, 4].map((i) => (
                            <div key={i} className="h-48 rounded-2xl bg-gray-200 dark:bg-gray-700 animate-pulse" />
                        ))}
                    </div>
                </div>
            )}
            {detailStatus === 'error' && (
                <div className="mb-12 p-5 rounded-2xl bg-rose-500/10 border border-rose-500/20 text-rose-700 dark:text-rose-300 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <span className="text-sm font-semibold">
                        Die Details dieser App (Screenshots, Downloads) konnten nicht geladen werden{detailError ? `: ${detailError}` : '.'}
                    </span>
                    <button
                        type="button"
                        onClick={retryDetail}
                        className="px-4 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-sm font-bold shrink-0"
                    >
                        Erneut versuchen
                    </button>
                </div>
            )}

            {/* Screenshots Grid Gallery */}
            {screenshots.length > 0 && (
                <div className="mb-12">
                    <h2 className="text-2xl font-bold text-gray-900 dark:text-white mb-6">Vorschau & Screenshots</h2>
                    <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-4">
                        {screenshots.map((src, idx) => (
                            <div
                                key={idx}
                                onClick={() => setSelectedScreenshotIndex(idx)}
                                className="group relative rounded-2xl overflow-hidden border border-gray-200 dark:border-gray-700 shadow-md cursor-pointer bg-gray-100 dark:bg-gray-800 transition-all hover:scale-[1.02]"
                            >
                                <img
                                    src={resolveImage(app, src)}
                                    loading="lazy"
                                    decoding="async"
                                    alt={`${app.title} Screenshot ${idx + 1}`}
                                    className="w-full h-48 object-cover object-top transition-transform duration-300 group-hover:scale-105"
                                />
                                <div className="absolute inset-0 bg-black/30 opacity-0 group-hover:opacity-100 transition-opacity flex items-center justify-center text-white font-semibold text-sm gap-2">
                                    <svg xmlns="http://www.w3.org/2000/svg" className="h-5 w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0zM10 7v6m3-3H7" />
                                    </svg>
                                    Vergrößern
                                </div>
                            </div>
                        ))}
                    </div>
                </div>
            )}

            {/* App Description & Features Grid */}
            <div className="grid grid-cols-1 lg:grid-cols-3 gap-8">
                {/* Long Description */}
                <div className="lg:col-span-2 bg-white dark:bg-gray-800/80 backdrop-blur-xl border border-gray-200 dark:border-gray-700/80 rounded-3xl p-8 shadow-md">
                    <h2 className="text-2xl font-bold text-gray-900 dark:text-white mb-4">Über diese App</h2>
                    <p className="text-gray-600 dark:text-gray-300 leading-relaxed whitespace-pre-line text-base">
                        {app.longDescription || app.description}
                    </p>
                </div>

                {/* Features Highlights */}
                {app.features && app.features.length > 0 && (
                    <div className="bg-white dark:bg-gray-800/80 backdrop-blur-xl border border-gray-200 dark:border-gray-700/80 rounded-3xl p-8 shadow-md">
                        <div className="flex items-center gap-2 mb-6">
                            <span className="w-8 h-8 rounded-xl bg-cyan-500/10 text-cyan-600 dark:text-cyan-400 flex items-center justify-center font-bold text-sm border border-cyan-500/20">
                                ★
                            </span>
                            <h2 className="text-2xl font-bold text-gray-900 dark:text-white">Highlights</h2>
                        </div>
                        <ul className="space-y-3">
                            {app.features.map((feat, idx) => (
                                <li key={idx} className="flex items-start gap-3 p-3.5 rounded-2xl bg-gray-50/80 dark:bg-gray-900/50 border border-gray-100 dark:border-gray-800/80 text-gray-700 dark:text-gray-300 text-sm leading-relaxed">
                                    <span className="w-5 h-5 rounded-full bg-cyan-500/15 text-cyan-600 dark:text-cyan-400 flex items-center justify-center shrink-0 mt-0.5 text-xs font-bold">
                                        ✓
                                    </span>
                                    <span className="font-medium">{feat}</span>
                                </li>
                            ))}
                        </ul>
                    </div>
                )}
            </div>

            {/* Fullscreen Lightbox for Screenshot Preview with Navigation */}
            {selectedScreenshotIndex !== null && screenshots[selectedScreenshotIndex] && ReactDOM.createPortal(
                <div
                    className="fixed inset-0 z-[99999] bg-black/95 backdrop-blur-2xl flex flex-col items-center justify-center p-4 animate-reveal"
                    onClick={() => setSelectedScreenshotIndex(null)}
                >
                    {/* Top Bar: Counter & Close Button */}
                    <div className="fixed top-6 left-6 right-6 z-[100001] flex justify-between items-center pointer-events-none">
                        <span className="px-4 py-2 rounded-full bg-white/10 backdrop-blur-md text-white text-xs font-bold border border-white/20">
                            Screenshot {selectedScreenshotIndex + 1} von {screenshots.length}
                        </span>
                        <button
                            onClick={() => setSelectedScreenshotIndex(null)}
                            className="pointer-events-auto px-5 py-2.5 rounded-full bg-white/20 hover:bg-white/30 text-white text-sm font-bold border border-white/30 backdrop-blur-md shadow-2xl transition-all hover:scale-105 flex items-center gap-2 cursor-pointer"
                        >
                            <svg xmlns="http://www.w3.org/2000/svg" className="h-5 w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.5} d="M6 18L18 6M6 6l12 12" />
                            </svg>
                            Schließen
                        </button>
                    </div>

                    {/* Previous Button (Left Arrow) */}
                    {screenshots.length > 1 && (
                        <button
                            onClick={handlePrevScreenshot}
                            className="fixed left-4 sm:left-8 top-1/2 -translate-y-1/2 z-[100001] p-4 rounded-full bg-white/10 hover:bg-white/25 text-white border border-white/20 backdrop-blur-md shadow-2xl transition-all hover:scale-110 cursor-pointer"
                            aria-label="Vorheriger Screenshot"
                        >
                            <svg xmlns="http://www.w3.org/2000/svg" className="h-8 w-8" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.5} d="M15 19l-7-7 7-7" />
                            </svg>
                        </button>
                    )}

                    {/* Next Button (Right Arrow) */}
                    {screenshots.length > 1 && (
                        <button
                            onClick={handleNextScreenshot}
                            className="fixed right-4 sm:right-8 top-1/2 -translate-y-1/2 z-[100001] p-4 rounded-full bg-white/10 hover:bg-white/25 text-white border border-white/20 backdrop-blur-md shadow-2xl transition-all hover:scale-110 cursor-pointer"
                            aria-label="Nächster Screenshot"
                        >
                            <svg xmlns="http://www.w3.org/2000/svg" className="h-8 w-8" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.5} d="M9 5l7 7-7 7" />
                            </svg>
                        </button>
                    )}

                    {/* Fullscreen Image Container */}
                    <div 
                        className="relative w-full h-full flex items-center justify-center p-2 sm:p-8"
                        onClick={(e) => e.stopPropagation()}
                    >
                        <img
                            key={selectedScreenshotIndex}
                            src={resolveImage(app, screenshots[selectedScreenshotIndex])}
                            alt={`Screenshot ${selectedScreenshotIndex + 1}`}
                            className="max-w-[92vw] max-h-[88vh] object-contain rounded-2xl shadow-2xl animate-reveal"
                        />
                    </div>
                </div>,
                document.body
            )}
        </div>
    );
};

export default AppDetailPage;
