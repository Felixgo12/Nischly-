# Nischly – Weboberfläche

Eine kleine Web-App (Next.js), damit du ohne Terminal arbeiten kannst:

- **Login** – nur Konten aus `ALLOWED_EMAILS` kommen rein.
- **YouTube-Suche** – Suchbegriff + Nische + Land, dann „Vorschau“ (speichert nichts)
  oder „Suchen & speichern“. Aus einer Vorschau kannst du die Treffer danach
  mit einem Klick speichern, ohne neu zu suchen (kostet kaum Quota).
- **Abo-Schieberegler** – bei der Suche und in der Tabelle: Bereich frei von 1 bis „unbegrenzt“
  (logarithmisch, damit kleine und große Zahlen gleich fein gehen), dazu Zahlenfelder für genaue Werte.
  Neue Suchen starten mit 1.000–10.000.
- **Creator-Tabelle** – Filter nach Nische, Status, Land, Abonnenten, Name.
  Den Status kannst du direkt in der Tabelle ändern.
- **Ordner** – links in der Seitenleiste. Beim Speichern einer Suche einen Ordner wählen
  oder neu anlegen („Tech-YouTuber“ …). Creator in der Tabelle anhaken und in einen Ordner
  legen oder herausnehmen. Ein Creator kann in mehreren Ordnern liegen; einen Ordner löschen
  entfernt nur den Ordner, nicht die Creator.
- **Stats für Unternehmen** – Button „📊 Stats für … laden“ über der Tabelle. Holt für die
  angehakten Creator (oder, wenn keiner angehakt ist, für alle in der Liste/im Ordner) frisch von YouTube:
  Ø und Median Aufrufe der letzten 12 Videos, Reichweite (Aufrufe ÷ Abos), Engagement
  ((Likes + Kommentare) ÷ Aufrufe), Ø Likes/Kommentare, Uploads pro Monat, letztes Video.
  Kostet etwa 2 Quota pro Creator (50 Creator ≈ 100). Anzeige im Reiter „Stats für Unternehmen“,
  sortierbar per Klick auf die Spalte; steckt auch im Excel/CSV-Export. Jeder Abruf wird als
  Tages-Stand gespeichert, so entsteht nebenbei ein Verlauf.
- **Export** – Excel (.xlsx) oder CSV (öffnet sauber in deutschem Excel),
  immer mit den gerade gesetzten Filtern.

## Wie die Keys geschützt sind

| Key | Wo er liegt | Sieht der Browser ihn? |
|---|---|---|
| `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` | Vercel | ja – ist dafür gedacht, kann ohne Login nichts lesen |
| `SUPABASE_SECRET_KEY`, `YOUTUBE_API_KEY` | Vercel | **nein** – nur der Server benutzt sie |

Alle Daten laufen über `app/api/*`. Jede dieser Routen prüft zuerst,
ob du eingeloggt bist und deine E-Mail freigeschaltet ist (`lib/auth.ts`).

## Einrichtung (einmalig)

### 1. Supabase: Login vorbereiten
1. Supabase → **Authentication → Sign In / Providers**: „Allow new users to sign up“ **ausschalten**
   (dann kann sich niemand selbst registrieren).
2. **Authentication → Users → Add user → Create new user**: deine E-Mail + ein gutes Passwort,
   Haken bei „Auto Confirm User“.

### 2. Vercel: Seite online stellen
1. Auf <https://vercel.com> mit GitHub einloggen (Hobby-Plan, kostenlos).
2. **Add New → Project** → Repo `Nischly-` importieren.
3. **Root Directory** auf `web` stellen (wichtig!). Framework erkennt Vercel selbst (Next.js).
4. Unter **Environment Variables** die fünf Werte aus `.env.example` eintragen.
   Die Keys findest du in Supabase unter **Project Settings → API Keys**.
5. **Deploy** klicken. Danach bekommst du eine Adresse wie `nischly-xyz.vercel.app`.

Ab jetzt baut Vercel die Seite bei jedem Merge in `main` automatisch neu.
Eigene Domain später: Vercel → Project → **Settings → Domains** → `nischly.de` eintragen
und den angezeigten DNS-Eintrag bei deinem Domain-Anbieter setzen.

## Lokal starten (optional, für Entwickler)
```bash
cd web
cp .env.example .env.local   # Werte eintragen
npm install
npm run dev                  # -> http://localhost:3000
```
