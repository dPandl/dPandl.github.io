import React, { useState, useEffect } from 'react';
import Header from './components/Header';
import HomePage from './pages/HomePage';
import AppsPage from './pages/AppsPage';
import AppDetailPage from './pages/AppDetailPage';
import Modal from './components/Modal';
import ImpressumContent from './pages/ImpressumContent';
import DatenschutzContent from './pages/DatenschutzContent';
import CookieBanner from './components/CookieBanner';
import Footer from './components/Footer';
import AdminLoginModal from './components/AdminLoginModal';
import ProjectFormModal from './components/ProjectFormModal';
import ConfirmDeleteModal from './components/ConfirmDeleteModal';
import AdminPublishBar from './components/AdminPublishBar';
import ReviewChangesModal from './components/ReviewChangesModal';
import { initialProjects, fetchProjects, invalidateProjectsCache, getAdminLoadError, Project } from './data/projects';
import {
    isAdminLoggedIn,
    getAdminToken,
    getLastSnapshot,
    prepareChanges,
    publishChanges,
    PreparedChange
} from './services/githubAdminService';
import { getAdminTargets, getAdminTestBranch } from './services/adminConfig';
import { saveDraft, loadDraft, clearDraft, getDraftConflicts } from './utils/drafts';

type ModalType = 'impressum' | 'datenschutz' | 'adminLogin' | 'projectForm' | 'confirmDelete' | null;
export type PageType = 'home' | 'apps';

interface RouteState {
    page: PageType;
    selectedAppId: string | null;
}

const parseHash = (): RouteState => {
    const hash = window.location.hash;
    if (hash.startsWith('#app/')) {
        const appId = hash.replace('#app/', '').split('?')[0];
        return { page: 'apps', selectedAppId: appId };
    }
    if (hash.startsWith('#apps')) {
        return { page: 'apps', selectedAppId: null };
    }
    return { page: 'home', selectedAppId: null };
};

const App: React.FC = () => {
    const [activeModal, setActiveModal] = useState<ModalType>(null);
    const [route, setRoute] = useState<RouteState>(parseHash());
    const [projectList, setProjectList] = useState<Project[]>(initialProjects);
    const [originalProjects, setOriginalProjects] = useState<Project[]>(initialProjects);
    const [isLoading, setIsLoading] = useState<boolean>(true);
    const [isAdmin, setIsAdmin] = useState<boolean>(isAdminLoggedIn());
    const [editingProject, setEditingProject] = useState<Project | null>(null);
    const [deletingProject, setDeletingProject] = useState<Project | null>(null);
    const [isPublishing, setIsPublishing] = useState<boolean>(false);
    const [publishError, setPublishError] = useState<string | null>(null);
    const [publishSuccess, setPublishSuccess] = useState<boolean>(false);
    const [isReviewOpen, setIsReviewOpen] = useState<boolean>(false);
    const [loadError, setLoadError] = useState<string | null>(null);
    const [adminWarning, setAdminWarning] = useState<string | null>(null);
    const [draftWarning, setDraftWarning] = useState<string | null>(null);
    const [incompletePublish, setIncompletePublish] = useState<boolean>(false);
    const savedScrollPos = React.useRef<number>(0);
    // Änderungen, die nur auf main, aber nicht auf gh-pages angekommen sind (für einen erneuten Versuch)
    const retryChangesRef = React.useRef<PreparedChange[] | null>(null);
    const testBranch = getAdminTestBranch();

    // Lädt die App-Liste (öffentlich: nur index.json, als Admin: vollständiger Stand von GitHub)
    // und stellt bei Bedarf den Entwurf wieder her.
    const loadAll = async (options: { force: boolean; restoreDraft: boolean }): Promise<boolean> => {
        try {
            if (options.force) invalidateProjectsCache();
            const data = await fetchProjects(options.force);
            setOriginalProjects(data);
            setAdminWarning(isAdminLoggedIn() ? getAdminLoadError() : null);
            const restored = options.restoreDraft && isAdminLoggedIn() ? await loadDraft(data) : null;
            setProjectList(restored ?? data);
            const conflicts = restored ? getDraftConflicts() : [];
            if (conflicts.length > 0) {
                setDraftWarning(`Der Entwurf für ${conflicts.map(c => `„${c}“`).join(', ')} wurde verworfen, weil die App inzwischen auf GitHub geändert wurde. Es gilt der Stand von GitHub.`);
            }
            setLoadError(null);
            return true;
        } catch (err: any) {
            setLoadError(err?.message || 'Die Apps konnten nicht geladen werden.');
            return false;
        }
    };

    const retryLoad = async () => {
        setIsLoading(true);
        await loadAll({ force: true, restoreDraft: true });
        setIsLoading(false);
    };

    useEffect(() => {
        let isMounted = true;
        setIsLoading(true);
        loadAll({ force: false, restoreDraft: true }).finally(() => {
            if (isMounted) setIsLoading(false);
        });
        return () => { isMounted = false; };
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    useEffect(() => {
        const handleHashChange = () => {
            const newRoute = parseHash();
            
            // Wenn man vom App Hub auf eine Detailseite klickt, Scroll-Position merken
            if (!route.selectedAppId && newRoute.selectedAppId) {
                savedScrollPos.current = window.scrollY;
            }

            setRoute(newRoute);

            // Wenn man von der Detailseite ZURÜCK zum Hub geht, gemerkte Scroll-Position wiederherstellen
            if (route.selectedAppId && !newRoute.selectedAppId) {
                setTimeout(() => {
                    window.scrollTo({ top: savedScrollPos.current, behavior: 'instant' });
                }, 0);
            } else if (!route.selectedAppId && newRoute.selectedAppId) {
                // Bei Öffnen einer Detailseite nach oben scrollen
                window.scrollTo({ top: 0, behavior: 'smooth' });
            } else if (newRoute.page === 'home') {
                window.scrollTo({ top: 0, behavior: 'smooth' });
            }
        };

        window.addEventListener('hashchange', handleHashChange);
        return () => {
            window.removeEventListener('hashchange', handleHashChange);
        };
    }, [route.selectedAppId]);

    // Dynamischer Seitentitel für Browser-Tab & Lesezeichen
    useEffect(() => {
        if (route.selectedAppId) {
            const current = projectList.find(p => p.id === route.selectedAppId);
            if (current) {
                document.title = `${current.title} | by-dp.de`;
                return;
            }
        }
        if (route.page === 'apps') {
            document.title = 'App Hub | by-dp.de';
        } else {
            document.title = 'by-dp.de - Digitale Lösungen';
        }
    }, [route, projectList]);

    const openModal = (modal: ModalType) => setActiveModal(modal);
    const closeModal = () => {
        setActiveModal(null);
        setEditingProject(null);
        setDeletingProject(null);
    };
    
    const navigateTo = (targetPage: PageType) => {
        if (targetPage === 'home') {
            window.location.hash = '';
        } else {
            window.location.hash = '#apps';
        }
    };

    // Berechne Anzahl der ungespeicherten Entwurfs-Änderungen
    const pendingCount = React.useMemo(() => {
        if (!isAdmin) return 0;
        let count = 0;
        projectList.forEach(p => {
            const orig = originalProjects.find(o => o.id === p.id);
            if (!orig || JSON.stringify(orig) !== JSON.stringify(p)) {
                count++;
            }
        });
        originalProjects.forEach(o => {
            if (!projectList.some(p => p.id === o.id)) {
                count++;
            }
        });
        return count;
    }, [projectList, originalProjects, isAdmin]);

    // Vor unbeabsichtigtem Schließen/Neuladen des Tabs warnen
    useEffect(() => {
        const handleBeforeUnload = (e: BeforeUnloadEvent) => {
            if (pendingCount > 0 && isAdmin) {
                e.preventDefault();
                e.returnValue = '';
            }
        };
        window.addEventListener('beforeunload', handleBeforeUnload);
        return () => window.removeEventListener('beforeunload', handleBeforeUnload);
    }, [pendingCount, isAdmin]);

    // Entwurf sichern. Ein volles localStorage darf Änderungen nicht still verlieren: dann Warnung anzeigen.
    const persistDraft = (list: Project[]) => {
        const result = saveDraft(list, originalProjects);
        setDraftWarning(
            result.ok
                ? null
                : 'Der Entwurf konnte nicht lokal gesichert werden (Browser-Speicher voll). Änderungen bleiben nur bis zum Schließen oder Neuladen der Seite erhalten – bitte jetzt veröffentlichen.'
        );
    };

    // Admin Handlers (Sofortige lokale Speicherung ohne Netzwerkblockade)
    const handleSaveProject = (projectToSave: Project) => {
        try {
            let updatedList: Project[] = [];
            
            // Wenn isFeatured aktiv ist, bei allen anderen Projekten deaktivieren (immutables Kopieren)
            const currentList = projectList.map(p => ({
                ...p,
                isFeatured: projectToSave.isFeatured ? false : p.isFeatured
            }));

            const existingIdx = currentList.findIndex(p => p.id === projectToSave.id);
            if (existingIdx >= 0) {
                updatedList = [...currentList];
                updatedList[existingIdx] = projectToSave;
            } else {
                updatedList = [projectToSave, ...currentList];
            }

            setProjectList(updatedList);
            persistDraft(updatedList);
            setPublishError(null);
            setPublishSuccess(false);
            closeModal();
        } catch (err: any) {
            console.error('Fehler beim lokalen Speichern:', err);
            closeModal();
        }
    };

    const handleDeleteProject = () => {
        if (!deletingProject) return;
        const updatedList = projectList.filter(p => p.id !== deletingProject.id);
        setProjectList(updatedList);
        persistDraft(updatedList);
        setPublishError(null);
        setPublishSuccess(false);
        closeModal();
        if (route.selectedAppId === deletingProject.id) {
            window.location.hash = '#apps';
        }
    };

    const handleRevertSingleApp = (appId: string) => {
        const orig = originalProjects.find(o => o.id === appId);
        let updatedList: Project[] = [];
        if (!orig) {
            // App war neu hinzugefügt -> wieder entfernen
            updatedList = projectList.filter(p => p.id !== appId);
        } else {
            // App war geändert oder gelöscht -> auf orig zurücksetzen
            const idx = projectList.findIndex(p => p.id === appId);
            if (idx >= 0) {
                updatedList = [...projectList];
                updatedList[idx] = orig;
            } else {
                // war gelöscht, wieder anfügen
                updatedList = [...projectList, orig];
            }
        }
        setProjectList(updatedList);
        persistDraft(updatedList);
    };

    const handlePublishToGitHub = async () => {
        setIsPublishing(true);
        setPublishError(null);
        setPublishSuccess(false);
        try {
            const token = getAdminToken();
            if (!token) throw new Error('Kein Admin Access Token vorhanden. Bitte melde dich an.');
            const snapshot = getLastSnapshot();
            if (!snapshot) {
                throw new Error(
                    `Der aktuelle Stand konnte nicht von GitHub geladen werden${adminWarning ? ` (${adminWarning})` : ''}. ` +
                    'Veröffentlichen ist erst nach erfolgreichem „Neu laden“ möglich.'
                );
            }

            // Neue Änderungen + ggf. noch ausstehender Teil einer früheren, unvollständigen Veröffentlichung
            const fresh = await prepareChanges(originalProjects, projectList, snapshot.baseShas);
            const pending = (retryChangesRef.current || []).filter(c => !fresh.some(f => f.id === c.id));
            const changes = [...pending, ...fresh];
            if (changes.length === 0) {
                setPublishError('Es gibt keine Änderungen zum Veröffentlichen.');
                return;
            }

            const names = changes.map(c => (c.kind === 'delete' ? `Entfernt: ${c.title}` : c.isNew ? `Neu: ${c.title}` : `Update: ${c.title}`));
            const summary = names.slice(0, 3).join(', ') + (names.length > 3 ? ` (+${names.length - 3})` : '');
            const commitMessage = `Web Admin: ${summary}`;

            const result = await publishChanges({ token }, getAdminTargets(), changes, commitMessage);
            retryChangesRef.current = result.ok ? null : changes;
            setIncompletePublish(!result.ok);

            // Danach den tatsächlichen Stand von GitHub laden (Bilder sind jetzt echte Dateien, sofort sichtbar)
            clearDraft();
            setDraftWarning(null);
            const reloaded = await loadAll({ force: true, restoreDraft: false });

            const failed = result.results.filter(r => r.status === 'error');
            if (failed.length > 0) {
                setPublishError(
                    `Nur teilweise veröffentlicht: Auf „${result.results[0].branch}“ gespeichert, aber NICHT auf ` +
                    `${failed.map(f => `„${f.branch}“ (${f.error})`).join(', ')}. ` +
                    'Die Live-Seite ist noch nicht aktualisiert. Erneut auf „Auf GitHub veröffentlichen“ klicken, um es zu wiederholen ' +
                    '(sonst zieht der nächste Deploy gh-pages aus main nach).'
                );
            } else if (!reloaded) {
                setPublishError('Veröffentlicht, aber der neue Stand konnte nicht geladen werden. Bitte „Neu laden“ klicken.');
            } else {
                setPublishSuccess(true);
                setTimeout(() => setPublishSuccess(false), 5000);
            }
        } catch (err: any) {
            setPublishError(err.message || 'Veröffentlichung auf GitHub fehlgeschlagen.');
        } finally {
            setIsPublishing(false);
        }
    };

    const handleDiscardChanges = () => {
        if (window.confirm('Möchtest du wirklich alle ungespeicherten Entwurfs-Änderungen verwerfen? Alle Apps werden auf den Stand von GitHub zurückgesetzt.')) {
            setProjectList(originalProjects);
            clearDraft();
            setDraftWarning(null);
            setPublishError(null);
            setPublishSuccess(false);
            setIsReviewOpen(false);
        }
    };

    const handleReloadProjects = async () => {
        if (pendingCount > 0) {
            const confirmed = window.confirm('Du hast noch ungespeicherte Entwürfe. Wenn du die Daten von GitHub neu lädst, gehen diese verloren. Fortfahren?');
            if (!confirmed) return;
        }
        retryChangesRef.current = null;
        setIncompletePublish(false);
        clearDraft();
        setDraftWarning(null);
        await loadAll({ force: true, restoreDraft: false });
        setPublishError(null);
        setIsReviewOpen(false);
    };

    // Nach An-/Abmelden den passenden Datenstand laden (Admin: vollständig von GitHub, sonst öffentlicher Index)
    const handleAuthChange = async (loggedIn: boolean) => {
        setIsAdmin(loggedIn);
        setIsLoading(true);
        await loadAll({ force: true, restoreDraft: loggedIn });
        setIsLoading(false);
    };

    const selectedApp: Project | undefined = route.selectedAppId 
        ? projectList.find(p => p.id === route.selectedAppId)
        : undefined;

    return (
        <div className="bg-gray-50 dark:bg-gray-900 text-gray-900 dark:text-white min-h-screen flex flex-col font-sans transition-colors duration-300">
            <Header
                onNavigate={navigateTo}
                activePage={route.page}
            />

            {isAdmin && (
                <AdminPublishBar
                    pendingCount={pendingCount}
                    isPublishing={isPublishing}
                    publishError={publishError}
                    publishSuccess={publishSuccess}
                    onPublish={handlePublishToGitHub}
                    onDiscard={handleDiscardChanges}
                    onOpenReview={() => setIsReviewOpen(true)}
                    testBranch={testBranch}
                    warning={draftWarning || adminWarning}
                    incomplete={incompletePublish}
                />
            )}

            <main className="flex-grow">
                {route.page === 'home' && <HomePage />}
                {route.page === 'apps' && !selectedApp && (
                    <AppsPage 
                        projects={projectList}
                        isLoading={isLoading}
                        isAdmin={isAdmin}
                        onAddNewApp={() => {
                            setEditingProject(null);
                            openModal('projectForm');
                        }}
                        onReloadProjects={handleReloadProjects}
                        loadError={loadError}
                        onRetryLoad={retryLoad}
                        onSelectApp={(app) => {
                            window.location.hash = `#app/${app.id}`;
                        }}
                    />
                )}
                {route.page === 'apps' && selectedApp && (
                    <AppDetailPage 
                        app={selectedApp} 
                        isAdmin={isAdmin}
                        onEditApp={(app) => {
                            setEditingProject(app);
                            openModal('projectForm');
                        }}
                        onDeleteApp={(app) => {
                            setDeletingProject(app);
                            openModal('confirmDelete');
                        }}
                        onBack={() => {
                            window.location.hash = '#apps';
                        }}
                    />
                )}
            </main>

            <Footer 
                onImpressumClick={() => openModal('impressum')}
                onDatenschutzClick={() => openModal('datenschutz')}
                onAdminClick={() => openModal('adminLogin')}
                isAdmin={isAdmin}
            />
            
            {/* Modals */}
            <Modal isOpen={activeModal === 'impressum'} onClose={closeModal} title="Impressum">
                <ImpressumContent />
            </Modal>
            <Modal isOpen={activeModal === 'datenschutz'} onClose={closeModal} title="Datenschutzerklärung">
                <DatenschutzContent />
            </Modal>
            <AdminLoginModal
                isOpen={activeModal === 'adminLogin'}
                onClose={closeModal}
                onLoginSuccess={() => handleAuthChange(true)}
                onLogout={() => handleAuthChange(false)}
            />
            <ProjectFormModal
                isOpen={activeModal === 'projectForm'}
                onClose={closeModal}
                onSave={handleSaveProject}
                projectToEdit={editingProject}
            />
            <ConfirmDeleteModal
                isOpen={activeModal === 'confirmDelete'}
                onClose={closeModal}
                onConfirm={handleDeleteProject}
                appTitle={deletingProject?.title || ''}
            />
            <ReviewChangesModal
                isOpen={isReviewOpen}
                onClose={() => setIsReviewOpen(false)}
                originalProjects={originalProjects}
                currentProjects={projectList}
                onPublish={handlePublishToGitHub}
                isPublishing={isPublishing}
                onRevertSingleApp={handleRevertSingleApp}
            />
            <CookieBanner onDatenschutzClick={() => openModal('datenschutz')} />
        </div>
    );
};

export default App;