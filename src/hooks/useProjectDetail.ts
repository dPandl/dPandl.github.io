import { useEffect, useState } from 'react';
import { Project, fetchProjectDetail } from '../data/projects';

export interface ProjectDetailState {
    project: Project;
    status: 'loading' | 'ready' | 'error';
    error: string | null;
    retry: () => void;
}

/** Liefert die vollständigen Daten einer App; aus index.json stammende Einträge werden per projekt.json ergänzt. */
export function useProjectDetail(summary: Project): ProjectDetailState {
    const [attempt, setAttempt] = useState(0);
    const [state, setState] = useState<{ project: Project; status: 'loading' | 'ready' | 'error'; error: string | null }>(() => ({
        project: summary,
        status: summary.summaryOnly ? 'loading' : 'ready',
        error: null
    }));

    useEffect(() => {
        if (!summary.summaryOnly) {
            setState({ project: summary, status: 'ready', error: null });
            return;
        }
        let alive = true;
        setState({ project: summary, status: 'loading', error: null });
        fetchProjectDetail(summary)
            .then((full) => {
                if (alive) setState({ project: full, status: 'ready', error: null });
            })
            .catch((err: any) => {
                if (alive) setState({ project: summary, status: 'error', error: err?.message || 'Details konnten nicht geladen werden.' });
            });
        return () => {
            alive = false;
        };
    }, [summary, attempt]);

    return { ...state, retry: () => setAttempt((n) => n + 1) };
}
