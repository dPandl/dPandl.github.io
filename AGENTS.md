# Projektregeln by-dp.de

Website und App-Launcher von by-dp.de. Stack: React 18, TypeScript, Vite 6, Tailwind 3.

## Befehle
- `npm run dev` – Entwicklungsserver (Vite)
- `npm run build` – Produktions-Build nach `dist/`
- `npm run lint` – Typprüfung (`tsc`, kein ESLint)
- `npm run deploy` – `gh-pages -d dist`; `predeploy` holt vorher `projects.json` und baut neu

## Struktur `src/`
- `App.tsx` – Einstieg und Hash-Navigation: `#apps` (Übersicht), `#app/<id>` (Detailseite), leerer Hash = Startseite
- `pages/` – Seiten (Home, Apps, AppDetail, Impressum, Datenschutz)
- `components/` – UI-Bausteine, Admin-Modals, `Icons.tsx`
- `contexts/ThemeContext.tsx` – Hell-/Dunkelmodus
- `services/githubAdminService.ts` – Web-Admin, schreibt per GitHub-API
- `data/`, `hooks/`, `utils/` – Daten, Hooks, Hilfsfunktionen

## Veröffentlichung
- `main` = Quellcode, `gh-pages` = Live-Seite.
- `npm run deploy` und `git push` nur nach ausdrücklicher Freigabe des Nutzers.

## projects.json
- Der Web-Admin schreibt `projects.json` direkt auf `main` und `gh-pages`. Vor Arbeiten daran immer pullen, nie mit älterem Stand überschreiben.
- `public/projects.json` ist eine Kopie; `scripts/syncProjects.js` holt sie vor dem Deploy von GitHub.

## Icons
- Lucide (`lucide-react`), ersatzweise Heroicons. Keine Emojis oder Textzeichen als Icons.
- Fehlt ein passendes Icon, erst fragen.
- `src/components/Icons.tsx` ist Altbestand; eine Umstellung ist noch nicht entschieden.

## UI
- Texte auf Deutsch.
- Hell- und Dunkelmodus berücksichtigen.

## Nie committen
`node_modules`, `dist`, `.t3/`, Tokens und Secrets.
