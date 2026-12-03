# Nischly-

Datenbank für Mikro-Influencer (1.000–10.000 Follower).

- `supabase/migrations/` – Datenbank-Schema (wird bei Merge automatisch in Supabase eingespielt)
- `scripts/youtube_finder.py` – YouTube-Suche im Terminal
- `scripts/daily_discovery.py` – tägliche automatische Suche mit Prüfung (läuft über GitHub Actions, siehe unten)
- `scripts/keywords.yml` – Stichworte pro Nische für die tägliche Suche
- `landing/` – öffentliche Landingpage für nischly.de (siehe [landing/README.md](landing/README.md))
- `web/` – Weboberfläche (Login, Suche, Tabelle, Export). Einrichtung: siehe [web/README.md](web/README.md)

## Tägliche Creator-Suche

Läuft jeden Morgen automatisch in GitHub (`.github/workflows/daily-discovery.yml`).
Einmalig einrichten: Repo → **Settings → Secrets and variables → Actions → New repository secret**
und diese drei Secrets anlegen: `YOUTUBE_API_KEY`, `SUPABASE_URL`, `SUPABASE_SECRET_KEY`.
Von Hand starten: Reiter **Actions → Tägliche Creator-Suche → Run workflow**.

Ablauf pro Stichwort:
1. YouTube nach Videos der letzten 60 Tage durchsuchen (Deutsch, Region DE). Sortierung wechselt
   pro Runde: relevant → neueste → meiste Aufrufe. Dran sind die Stichworte, die am längsten nicht gesucht wurden.
2. Bekannte Kanäle überspringen (gespeichert, in der Prüfliste oder in den letzten 90 Tagen abgelehnt).
3. Pflichtprüfung: 1.000–10.000 sichtbare Abos, mind. 5 Videos, letztes Video höchstens 60 Tage alt,
   deutschsprachig bzw. DACH, kein Firmen-/Medien-/Compilation-Kanal. Sonst → `channel_rejections`.
4. Score 0–100 (je 25 Punkte): Ø-Aufrufe pro Abo (Ziel 10 %), Engagement (Ziel 2 %),
   Uploads pro Monat (Ziel 1, bei jungen Kanälen ab dem ersten Video gerechnet), Passung zur Nische.
5. Ab 75 Punkten direkt in die Datenbank, darunter in die Prüfliste `channel_review`.
   Dort `status` auf `freigegeben` setzen → Kanal wird automatisch übernommen.

„Kontakt vorhanden“ (E-Mail oder Social-Link in der Beschreibung) ist kein Filter, sondern das Feld `has_contact`.
Jeder Lauf wird in `discovery_runs` protokolliert.

## Monatlicher Aktivitäts-Check

`scripts/activity_check.py` läuft am 1. jedes Monats (`.github/workflows/activity-check.yml`, 30 Minuten vor der
täglichen Suche) und prüft alle gespeicherten Kanäle. Kein Video in den letzten 60 Tagen → `accounts.inactive_since`
wird gesetzt und der Creator aus den Nischen-Ordnern genommen (bleibt in der Datenbank, eigene Ordner bleiben).
Wieder aktiv → zurück in die Nischen-Ordner. Von Hand: **Actions → Monatlicher Aktivitäts-Check → Run workflow**.
