# Projektregeln by-dp.de

Website und App-Launcher von by-dp.de. Stack: React 18, TypeScript, Vite 6, Tailwind 3.

## Befehle
- `npm run dev` – Entwicklungsserver (Vite); baut vorher `public/projects/index.json` neu
- `npm run dev:test` – Entwicklungsserver im Testmodus (Web-Admin nutzt nur den Branch `test/projekt-ordner`, siehe unten)
- `npm run build` – Produktions-Build nach `dist/`; baut vorher `index.json` neu
- `npm run build:index` – nur `public/projects/index.json` aus den App-Ordnern neu bauen (`-- --check` prüft nur)
- `npm run migrate [-- quelle.json]` – wiederholbare Migration `projects.json` -> App-Ordner mit Bilddateien (prüft bytegleich)
- `npm run lint` – Typprüfung (`tsc`, kein ESLint)
- `npm test` – Tests (`node --test`): Admin-Speicherlogik mit gemocktem `fetch`, Entwürfe, Index-Skript
- `npm run deploy` – `gh-pages -d dist`; `predeploy` bricht ab, wenn `public/projects` nicht dem Stand von `origin/main` entspricht, und baut dann neu

## Struktur `src/`
- `App.tsx` – Einstieg und Hash-Navigation: `#apps` (Übersicht), `#app/<id>` (Detailseite), leerer Hash = Startseite
- `pages/` – Seiten (Home, Apps, AppDetail, Impressum, Datenschutz)
- `components/` – UI-Bausteine, Admin-Modals, `Icons.tsx`
- `contexts/ThemeContext.tsx` – Hell-/Dunkelmodus
- `services/githubAdminService.ts` – Web-Admin: lädt und schreibt per GitHub Git Data API (ein Commit je Branch); `services/adminConfig.ts` liest den Testbranch aus der Env
- `shared/projectModel.js` – reine Hilfsfunktionen, die App UND Node-Skripte teilen (Slug, Dateinamen/Hash, Index-Eintrag)
- `utils/drafts.ts` – Entwürfe im localStorage (nur Geändertes; altes Format wird weiter gelesen)
- `data/`, `hooks/`, `utils/` – Daten, Hooks, Hilfsfunktionen

## Veröffentlichung
- `main` = Quellcode, `gh-pages` = Live-Seite.
- `npm run deploy` und `git push` nur nach ausdrücklicher Freigabe des Nutzers.
- Deploy nur mit aktuellem Stand: `public/projects` muss `origin/main` entsprechen (Prüfung in `predeploy`).

## App-Daten (`public/projects/`)
- Einzige Quelle auf `main`. Vite kopiert `public/`, auf `gh-pages` liegt es unter `projects/…`.
```
public/projects/
  index.json                 GENERIERT (nicht von Hand bearbeiten): Reihenfolge + Felder für Start-/Übersichtsseite, Suche, Filter
  <ordner>/projekt.json      vollständige Daten einer App; Bilder als relative Dateinamen
  <ordner>/icon.<hash>.<ext>
  <ordner>/screenshots/<hash>.<ext>
```
- Ordnername = Slug, bleibt bei Titeländerung stabil, eindeutig. App-ID (`#app/<id>`) steht in `projekt.json` und ist unabhängig vom Ordner.
- Bildwert in `icon`/`screenshots`: Dateiname (Endung png/jpg/webp/gif/svg/avif/ico/bmp, ohne Leerzeichen), sonst unverändert (externe URL, Emoji-/Text-Icon, Daten-URL). Anzeige immer über `resolveImage()`.
- Der Dateiname enthält einen Inhalts-Hash, damit ersetzte Bilder nicht im Browser-Cache hängen bleiben.
- Besucher laden nur `index.json`; `projekt.json` und Screenshots erst auf der Detailseite.
- Von Hand/KI angelegte Ordner: `projekt.json` (+ Bilder) anlegen, dann `npm run build:index` (bricht bei ungültigem JSON, fehlenden Bildern oder doppelten IDs mit Meldung ab).
- Der Web-Admin schreibt pro Branch einen Commit direkt auf `main` (`public/projects/…`) und `gh-pages` (`projects/…`). Vor Arbeiten daran immer pullen, nie mit älterem Stand überschreiben.
- Neue Bilder liegen bis zum Veröffentlichen als Daten-URL im Entwurf (localStorage) und werden beim Veröffentlichen zu Dateien.
- Alte `projects.json` im Stamm: Altbestand, wird von der bisherigen Live-Seite noch genutzt; die neue App liest sie nicht mehr.

## Testmodus des Web-Admins
- `npm run dev:test` startet Vite mit `.env.test` (`VITE_ADMIN_TEST_BRANCH=test/projekt-ordner`). Dann wird ausschließlich dieser Branch gelesen und beschrieben (nie `main`/`gh-pages`); die Admin-Leiste zeigt „Testmodus“.
- Der Testbranch muss vorher auf GitHub existieren (Kopie von `main` mit `public/projects/`).

## Icons
- Lucide (`lucide-react`), ersatzweise Heroicons. Keine Emojis oder Textzeichen als Icons.
- Fehlt ein passendes Icon, erst fragen.
- `src/components/Icons.tsx` ist Altbestand; eine Umstellung ist noch nicht entschieden.

## UI
- Texte auf Deutsch.
- Hell- und Dunkelmodus berücksichtigen.

## Nie committen
`node_modules`, `dist`, `.t3/`, Tokens und Secrets.
