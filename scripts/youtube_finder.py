"""
Nischly – YouTube-Finder
------------------------
Sucht YouTube-Kanäle zu einer Nische, behält nur Kanäle mit
1.000–10.000 Abonnenten und schreibt sie in Supabase.

Aufruf (Beispiele):
    python scripts/youtube_finder.py --niche fitness --query "fitness training"
    python scripts/youtube_finder.py --niche food --query "rezepte kochen" --pages 3

Kosten (YouTube-Quota, 10.000 Einheiten/Tag gratis):
    1 Suchseite (50 Treffer)   = 100 Einheiten
    50 Kanäle Details abrufen  =   1 Einheit
    -> --pages 3 kostet ca. 303 Einheiten.

Nur öffentliche Daten über die offizielle API, kein Scraping.
"""
import argparse
import os
import sys
from datetime import date, datetime, timezone

import requests
from dotenv import load_dotenv

load_dotenv()
YT_KEY = os.environ.get("YOUTUBE_API_KEY")
SB_URL = os.environ.get("SUPABASE_URL", "").rstrip("/")
# Neuer Key (sb_secret_...) oder alter service_role-Key – beides geht.
SB_KEY = os.environ.get("SUPABASE_SECRET_KEY") or os.environ.get("SUPABASE_SERVICE_ROLE_KEY")

YT_API = "https://www.googleapis.com/youtube/v3"
MIN_SUBS, MAX_SUBS = 1_000, 10_000


# ---------------------------------------------------------------- YouTube
def search_channel_ids(query, pages, region, language):
    """Schritt 1: Suche -> Liste von Channel-IDs (100 Einheiten pro Seite)."""
    ids, token = [], None
    for _ in range(pages):
        params = {
            "part": "snippet", "type": "channel", "q": query, "maxResults": 50,
            "regionCode": region, "relevanceLanguage": language, "key": YT_KEY,
        }
        if token:
            params["pageToken"] = token
        r = requests.get(f"{YT_API}/search", params=params, timeout=30)
        r.raise_for_status()
        data = r.json()
        ids += [item["snippet"]["channelId"] for item in data.get("items", [])]
        token = data.get("nextPageToken")
        if not token:
            break
    return list(dict.fromkeys(ids))  # Duplikate raus, Reihenfolge behalten


def channel_details(ids):
    """Schritt 2: Details + Statistiken für bis zu 50 Kanäle (1 Einheit)."""
    out = []
    for i in range(0, len(ids), 50):
        r = requests.get(f"{YT_API}/channels", params={
            "part": "snippet,statistics", "id": ",".join(ids[i:i + 50]), "key": YT_KEY,
        }, timeout=30)
        r.raise_for_status()
        out += r.json().get("items", [])
    return out


def country_ok(ch, country, strict):
    """Land-Filter: Viele Kanäle geben kein Land an.
    Normal: Kanäle ohne Angabe bleiben drin, nur fremde Länder fliegen raus.
    --strict-country: nur Kanäle, die ausdrücklich dieses Land angeben."""
    c = ch["snippet"].get("country")
    if c is None:
        return not strict
    return c.upper() == country.upper()


def in_range(ch):
    s = ch.get("statistics", {})
    if s.get("hiddenSubscriberCount"):
        return False
    return MIN_SUBS <= int(s.get("subscriberCount", 0)) <= MAX_SUBS


# ---------------------------------------------------------------- Supabase
def sb(method, table, **kw):
    """Kleiner Helfer für die Supabase-REST-API (PostgREST)."""
    headers = {
        "apikey": SB_KEY,
        "Content-Type": "application/json", "Prefer": "return=representation",
    }
    if SB_KEY.startswith("eyJ"):  # nur alte JWT-Keys gehören zusätzlich in "Authorization"
        headers["Authorization"] = f"Bearer {SB_KEY}"
    headers.update(kw.pop("headers", {}))
    r = requests.request(method, f"{SB_URL}/rest/v1/{table}", headers=headers, timeout=30, **kw)
    if not r.ok:
        sys.exit(f"Supabase-Fehler bei {table}: {r.status_code} {r.text}")
    return r.json() if r.text else []


def niche_id(slug):
    rows = sb("GET", "niches", params={"slug": f"eq.{slug}", "select": "id"})
    if not rows:
        sys.exit(f"Nische '{slug}' gibt es nicht in der Tabelle niches.")
    return rows[0]["id"]


def save(channels, nid):
    now = datetime.now(timezone.utc).isoformat()
    ids = [c["id"] for c in channels]
    existing = sb("GET", "accounts", params={
        "platform": "eq.youtube", "platform_id": f"in.({','.join(ids)})",
        "select": "id,platform_id,creator_id",
    })
    known = {a["platform_id"]: a for a in existing}
    new_count = 0

    for ch in channels:
        sn, st = ch["snippet"], ch["statistics"]
        subs = int(st.get("subscriberCount", 0))
        acc = known.get(ch["id"])

        if acc is None:
            # Neuer Kanal: erst Creator anlegen, dann Account
            creator = sb("POST", "creators", json={
                "name": sn["title"], "language": sn.get("defaultLanguage", "de")[:2],
            })[0]
            acc = sb("POST", "accounts", json={
                "creator_id": creator["id"], "platform": "youtube",
                "platform_id": ch["id"], "handle": sn.get("customUrl"),
                "url": f"https://www.youtube.com/channel/{ch['id']}",
                "description": sn.get("description", "")[:2000],
                "country": sn.get("country"),
                "followers_current": subs, "last_checked_at": now,
            })[0]
            new_count += 1
        else:
            sb("PATCH", "accounts", params={"id": f"eq.{acc['id']}"},
               json={"followers_current": subs, "last_checked_at": now})

        # Nische verknüpfen (doppelt wird ignoriert)
        sb("POST", "creator_niches", params={"on_conflict": "creator_id,niche_id"},
           headers={"Prefer": "resolution=ignore-duplicates,return=minimal"},
           json={"creator_id": acc["creator_id"], "niche_id": nid})

        # Tages-Snapshot in stats (am selben Tag wird überschrieben)
        sb("POST", "stats", params={"on_conflict": "account_id,captured_on"},
           headers={"Prefer": "resolution=merge-duplicates,return=minimal"},
           json={"account_id": acc["id"], "captured_on": date.today().isoformat(),
                 "followers": subs, "total_views": int(st.get("viewCount", 0)),
                 "video_count": int(st.get("videoCount", 0))})
    return new_count


# ---------------------------------------------------------------- Main
def main():
    p = argparse.ArgumentParser(description="YouTube-Kanäle einer Nische finden")
    p.add_argument("--niche", required=True, help="slug aus Tabelle niches, z.B. fitness")
    p.add_argument("--query", required=True, help="Suchbegriff(e) für YouTube")
    p.add_argument("--pages", type=int, default=1, help="Suchseiten à 50 (je 100 Quota)")
    p.add_argument("--region", default="DE", help="Land, z.B. DE, AT, CH")
    p.add_argument("--strict-country", action="store_true",
                   help="nur Kanäle, die das Land ausdrücklich angeben")
    p.add_argument("--language", default="de")
    p.add_argument("--dry-run", action="store_true", help="nur anzeigen, nichts speichern")
    a = p.parse_args()

    missing = [n for n, v in [("YOUTUBE_API_KEY", YT_KEY), ("SUPABASE_URL", SB_URL),
                              ("SUPABASE_SECRET_KEY", SB_KEY)] if not v]
    if missing and not (a.dry_run and YT_KEY):
        sys.exit(f"Fehlt in .env: {', '.join(missing)}")

    ids = search_channel_ids(a.query, a.pages, a.region, a.language)
    print(f"{len(ids)} Kanäle gefunden, lade Details …")
    hits = [c for c in channel_details(ids)
            if in_range(c) and country_ok(c, a.region, a.strict_country)]
    print(f"{len(hits)} davon haben {MIN_SUBS:,}–{MAX_SUBS:,} Abos:")
    for c in hits:
        land = c["snippet"].get("country", "??")
        print(f"  {int(c['statistics']['subscriberCount']):>6}  [{land}]  {c['snippet']['title']}")

    if a.dry_run or not hits:
        return
    new = save(hits, niche_id(a.niche))
    print(f"Gespeichert: {new} neu, {len(hits) - new} aktualisiert.")


if __name__ == "__main__":
    main()
