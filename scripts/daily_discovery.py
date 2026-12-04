"""
Nischly – tägliche Creator-Suche
--------------------------------
Läuft einmal am Tag automatisch über GitHub Actions (.github/workflows/daily-discovery.yml),
kann aber auch lokal gestartet werden:

    python scripts/daily_discovery.py                 # normaler Lauf
    python scripts/daily_discovery.py --dry-run       # nur anzeigen, nichts speichern
    python scripts/daily_discovery.py --budget 1000   # nur 1.000 Quota-Einheiten verbrauchen

Ablauf:
  1. Stichworte aus scripts/keywords.yml laden. Dran sind die, die am längsten
     nicht gesucht wurden (noch nie gesuchte zuerst).
  2. Pro Stichwort YouTube nach VIDEOS der letzten 60 Tage durchsuchen (Deutsch,
     Region DE). Die Sortierung wechselt pro Runde: relevance -> date -> viewCount.
  3. Kanäle überspringen, die schon gespeichert, in der Prüfliste oder in den
     letzten 90 Tagen abgelehnt worden sind.
  4. Pflichtprüfung (siehe check_required). Wer durchfällt -> channel_rejections.
  5. Score 0–100 aus den letzten Videos (siehe score). Ab SCORE_DIRECT direkt in die
     Datenbank, darunter in die Prüfliste channel_review.

Quota (YouTube, 10.000 Einheiten pro Tag, Reset um Mitternacht US-Westküste = 9 Uhr deutscher Zeit):
  Suche = 100, Kanal-Details = 1 pro 50 Kanäle, Upload-Liste = 1 pro Kanal,
  Video-Statistiken = 1 pro 50 Videos. Der Job hört auf, wenn sein Budget verbraucht ist
  oder YouTube "quotaExceeded" meldet.
"""
import argparse
import os
import re
import statistics
import sys
from datetime import date, datetime, timedelta, timezone
from pathlib import Path

import requests
import yaml
from dotenv import load_dotenv

load_dotenv()
YT_KEY = os.environ.get("YOUTUBE_API_KEY")
SB_URL = os.environ.get("SUPABASE_URL", "").rstrip("/")
SB_KEY = os.environ.get("SUPABASE_SECRET_KEY") or os.environ.get("SUPABASE_SERVICE_ROLE_KEY")
YT_API = "https://www.googleapis.com/youtube/v3"
KEYWORDS_FILE = Path(__file__).with_name("keywords.yml")

# ---------------------------------------------------------------- Regeln
MIN_SUBS, MAX_SUBS = 1_000, 10_000
MIN_VIDEOS = 5                 # auch junge Kanäle sollen eine Chance haben
MAX_DAYS_SINCE_UPLOAD = 60
DACH = {"DE", "AT", "CH"}
SEARCH_WINDOW_DAYS = 60        # nur Videos aus diesem Zeitraum suchen
RECHECK_REJECTED_DAYS = 90     # abgelehnte Kanäle danach erneut prüfen
VIDEOS_ANALYZED = 10           # so viele der neuesten Videos fließen in den Score
MIN_VIDEO_AGE_DAYS = 3         # ganz neue Videos haben noch nicht "fertig" Aufrufe gesammelt
ORDERS = ["relevance", "date", "viewCount"]

# Score: vier Teile mit je 25 Punkten. Ziel erreicht = volle Punkte, darunter anteilig.
TARGET_VIEWS_PER_SUB = 0.10    # Ø Aufrufe pro Abonnent
TARGET_ENGAGEMENT = 0.02       # (Likes + Kommentare) / Aufrufe
TARGET_UPLOADS_PER_MONTH = 1
TARGET_NICHE_HITS = 3          # so viele der letzten Videotitel sollen zum Stichwort passen
SCORE_DIRECT = 75              # ab hier direkt in die Datenbank, sonst Prüfliste

DEFAULT_BUDGET = 9_500         # Quota-Einheiten pro Lauf (Rest als Puffer)
SEARCH_COST = 100

# Firmen-, Medien- und Compilation-Kanäle (im Kanalnamen)
COMPANY_TITLE = re.compile(
    r"\b(gmbh|ug \(haftungsbeschränkt\)|shop|store|onlineshop|news|nachrichten|"
    r"zeitung|magazin|verlag|rundfunk|radio|compilations?|best of|highlights|"
    r"gruppe|group|akademie|academy|agentur|institut|verband|versicherung|bank|"
    r"immobilien gmbh|portal|finanzwissen|holding|e\.\s?v\.)(?!\w)",
    re.I,
)
# Eindeutige Hinweise in der Beschreibung
COMPANY_DESC = re.compile(
    r"(offizielle[rn]? (youtube[- ])?kanal (der|des|von)|official (youtube )?channel of|"
    r"unser (online-?)?shop|nachrichtenportal|tageszeitung|redaktion von)",
    re.I,
)
EMAIL = re.compile(r"[\w.+-]+@[\w-]+\.[\w.-]+")
SOCIAL = re.compile(
    r"(instagram\.com|tiktok\.com|twitter\.com|x\.com/|facebook\.com|linktr\.ee|"
    r"beacons\.ai|linkin\.bio|twitch\.tv|threads\.net|snapchat\.com|"
    r"\binsta(gram)?\s*[:@]|\btiktok\s*[:@]|\bkontakt\b|\bbusiness\s*(anfragen|inquiries))",
    re.I,
)
DE_WORDS = set("und der die das ist ich nicht mit für ein eine auf sich auch es wir du mein meine "
               "dein von zu den dem im wie was aber oder wenn noch nur so mal hier heute neue "
               "neues mehr diese dieser bei nach über einfach meinem meinen euch".split())
EN_WORDS = set("the and you is to of my this with for your what how in it are we on new "
               "best why our day".split())
# Wörter, die beim Nischen-Abgleich nichts aussagen
GENERIC = set("deutsch deutschland tipps tipp vlog für anfänger erfahrung review test ideen "
              "einfach schnell selber machen mit ohne über und alltag lernen".split())


# ---------------------------------------------------------------- YouTube
class QuotaExhausted(Exception):
    pass


class YouTube:
    def __init__(self, key, budget):
        self.key, self.budget, self.used = key, budget, 0

    def can_afford(self, units):
        return self.used + units <= self.budget

    def get(self, path, cost, **params):
        if not self.can_afford(cost):
            raise QuotaExhausted("Budget dieses Laufs erreicht")
        r = requests.get(f"{YT_API}/{path}", params={**params, "key": self.key}, timeout=30)
        self.used += cost
        if r.status_code == 403 and "quotaExceeded" in r.text:
            raise QuotaExhausted("YouTube-Quota für heute aufgebraucht")
        if r.status_code == 404:
            return {"items": []}  # z.B. Kanal ohne Upload-Liste
        r.raise_for_status()
        return r.json()

    def search_videos(self, query, order):
        after = (datetime.now(timezone.utc) - timedelta(days=SEARCH_WINDOW_DAYS))
        data = self.get("search", SEARCH_COST, part="snippet", type="video", q=query, maxResults=50,
                        order=order, regionCode="DE", relevanceLanguage="de",
                        publishedAfter=after.strftime("%Y-%m-%dT%H:%M:%SZ"))
        return list(dict.fromkeys(it["snippet"]["channelId"] for it in data.get("items", [])))

    def channels(self, ids):
        out = []
        for i in range(0, len(ids), 50):
            data = self.get("channels", 1, part="snippet,statistics,contentDetails",
                            id=",".join(ids[i:i + 50]))
            out += data.get("items", [])
        return out

    def uploads(self, playlist_id):
        """Die letzten 50 Uploads, neueste zuerst."""
        data = self.get("playlistItems", 1, part="contentDetails", playlistId=playlist_id, maxResults=50)
        items = [{"id": it["contentDetails"]["videoId"],
                  "published": it["contentDetails"].get("videoPublishedAt")}
                 for it in data.get("items", [])]
        items = [u for u in items if u["published"]]  # geplante/private Videos haben kein Datum
        return sorted(items, key=lambda u: u["published"], reverse=True)

    def videos(self, ids):
        out = {}
        for i in range(0, len(ids), 50):
            data = self.get("videos", 1, part="snippet,statistics", id=",".join(ids[i:i + 50]))
            out.update({v["id"]: v for v in data.get("items", [])})
        return out


# ---------------------------------------------------------------- Supabase
def sb(method, table, **kw):
    headers = {"apikey": SB_KEY, "Content-Type": "application/json", "Prefer": "return=representation"}
    if SB_KEY.startswith("eyJ"):  # nur alte JWT-Keys gehören zusätzlich in "Authorization"
        headers["Authorization"] = f"Bearer {SB_KEY}"
    headers.update(kw.pop("headers", {}))
    r = requests.request(method, f"{SB_URL}/rest/v1/{table}", headers=headers, timeout=30, **kw)
    if not r.ok:
        raise RuntimeError(f"Supabase-Fehler bei {table}: {r.status_code} {r.text}")
    return r.json() if r.text else []


def upsert(table, rows, conflict, ignore=False):
    if not rows:
        return
    mode = "ignore-duplicates" if ignore else "merge-duplicates"
    sb("POST", table, params={"on_conflict": conflict}, json=rows,
       headers={"Prefer": f"resolution={mode},return=minimal"})


def known_ids(ids):
    """Kanäle, die übersprungen werden: gespeichert, in der Prüfliste oder kürzlich abgelehnt."""
    if not ids:
        return set()
    known = set()
    for i in range(0, len(ids), 100):
        chunk = ",".join(ids[i:i + 100])
        known |= {r["platform_id"] for r in sb("GET", "accounts", params={
            "platform": "eq.youtube", "platform_id": f"in.({chunk})", "select": "platform_id"})}
        known |= {r["platform_id"] for r in sb("GET", "channel_review", params={
            "platform_id": f"in.({chunk})", "select": "platform_id"})}
        since = (datetime.now(timezone.utc) - timedelta(days=RECHECK_REJECTED_DAYS)).isoformat()
        known |= {r["platform_id"] for r in sb("GET", "channel_rejections", params={
            "platform_id": f"in.({chunk})", "checked_at": f"gte.{since}", "select": "platform_id"})}
    return known


# ---------------------------------------------------------------- Stichworte
def load_keywords():
    data = yaml.safe_load(KEYWORDS_FILE.read_text(encoding="utf-8")) or {}
    return [(kw.strip(), niche) for niche, kws in data.items() for kw in (kws or []) if kw.strip()]


def due_keywords(dry_run):
    """Stichworte aus der Datei mit der Tabelle abgleichen, die am längsten nicht gesuchten zuerst."""
    pairs = load_keywords()
    if dry_run:
        return [{"keyword": k, "niche_slug": n, "runs": 0} for k, n in pairs]
    upsert("search_keywords", [{"keyword": k, "niche_slug": n} for k, n in pairs], "keyword", ignore=True)
    wanted = {k for k, _ in pairs}
    rows = sb("GET", "search_keywords", params={
        "select": "keyword,niche_slug,runs,found_total", "order": "last_run_at.asc.nullsfirst,keyword.asc"})
    return [r for r in rows if r["keyword"] in wanted]


# ---------------------------------------------------------------- Prüfung
def days_ago(iso):
    return (datetime.now(timezone.utc) - datetime.fromisoformat(iso.replace("Z", "+00:00"))).days


def german_share(texts):
    words = re.findall(r"[a-zäöüß]+", " ".join(texts).lower())
    de = sum(w in DE_WORDS for w in words) + sum(1 for w in words if re.search("[äöüß]", w))
    en = sum(w in EN_WORDS for w in words)
    return de, en


def has_contact(description):
    return bool(EMAIL.search(description or "") or SOCIAL.search(description or ""))


def check_basic(ch):
    """Pflichtprüfung mit den Kanal-Details (kostet nichts extra). Gibt Ablehnungsgrund oder None."""
    st, sn = ch.get("statistics", {}), ch["snippet"]
    if st.get("hiddenSubscriberCount"):
        return "Abo-Zahl ausgeblendet"
    subs = int(st.get("subscriberCount", 0))
    if subs < MIN_SUBS:
        return f"zu wenige Abos ({subs:,})".replace(",", ".")
    if subs > MAX_SUBS:
        return f"zu viele Abos ({subs:,})".replace(",", ".")
    if int(st.get("videoCount", 0)) < MIN_VIDEOS:
        return f"weniger als {MIN_VIDEOS} Videos"
    country = (sn.get("country") or "").upper()
    if country and country not in DACH:
        return f"Land {country}"
    if COMPANY_TITLE.search(sn["title"]) or COMPANY_DESC.search(sn.get("description", "")):
        return "Firmen-, Medien- oder Compilation-Kanal"
    return None


def check_with_videos(ch, uploads, videos):
    """Pflichtprüfung, die die letzten Videos braucht."""
    if not uploads:
        return "keine öffentlichen Videos"
    if days_ago(uploads[0]["published"]) > MAX_DAYS_SINCE_UPLOAD:
        return f"letztes Video vor {days_ago(uploads[0]['published'])} Tagen"
    sn = ch["snippet"]
    if (sn.get("country") or "").upper() in DACH or (sn.get("defaultLanguage") or "").startswith("de"):
        return None
    audio = [v["snippet"].get("defaultAudioLanguage", "") for v in videos]
    if sum(a.startswith("de") for a in audio) >= max(1, len(audio) // 2):
        return None
    de, en = german_share([sn["title"], sn.get("description", "")] +
                          [v["snippet"]["title"] for v in videos])
    if de >= 3 and de > en:
        return None
    return "nicht deutschsprachig"


def niche_tokens(keyword):
    return [w[:5] for w in re.findall(r"[a-zäöüß]+", keyword.lower()) if w not in GENERIC and len(w) > 2]


def metrics(ch, uploads, videos):
    now = datetime.now(timezone.utc)
    settled = [u for u in uploads if days_ago(u["published"]) >= MIN_VIDEO_AGE_DAYS] or uploads
    vids = [videos[u["id"]] for u in settled[:VIDEOS_ANALYZED] if u["id"] in videos]
    views = [int(v["statistics"].get("viewCount", 0)) for v in vids]
    likes = [int(v["statistics"]["likeCount"]) for v in vids if "likeCount" in v["statistics"]]
    comments = [int(v["statistics"]["commentCount"]) for v in vids if "commentCount" in v["statistics"]]

    # Uploads pro Monat aus den letzten 90 Tagen. Ist der Kanal jünger (ältestes der
    # geladenen Videos jünger als 90 Tage und weniger als 50 Uploads), zählt sein Alter.
    last90 = [u for u in uploads if days_ago(u["published"]) <= 90]
    span = 90
    if len(uploads) < 50 and uploads:
        span = min(90, max(30, days_ago(uploads[-1]["published"])))
    st = ch["statistics"]
    total = sum(views)
    return {
        "total_views": int(st.get("viewCount", 0)),
        "video_count": int(st.get("videoCount", 0)),
        "avg_views_recent": round(statistics.mean(views)) if views else None,
        "median_views_recent": round(statistics.median(views)) if views else None,
        "avg_likes_recent": round(statistics.mean(likes)) if likes else None,
        "avg_comments_recent": round(statistics.mean(comments)) if comments else None,
        "engagement_rate": round(min((sum(likes) + sum(comments)) / total, 99), 4) if total else None,
        "uploads_per_month": round(len(last90) / (span / 30), 2),
        "last_upload_at": uploads[0]["published"],
        "videos_analyzed": len(vids),
        "fetched_at": now.isoformat(),
        "_titles": [v["snippet"]["title"] for v in vids],
    }


def score(ch, m, keyword):
    subs = int(ch["statistics"].get("subscriberCount", 0)) or 1
    vps = (m["avg_views_recent"] or 0) / subs
    eng = m["engagement_rate"] or 0
    tokens = niche_tokens(keyword)
    titles = [t.lower() for t in m["_titles"]]
    channel_text = (ch["snippet"]["title"] + " " + ch["snippet"].get("description", "")).lower()
    if tokens:
        hits = sum(any(t in title for t in tokens) for title in titles)
        niche = min(1, hits / TARGET_NICHE_HITS)
        if any(t in channel_text for t in tokens):
            niche = max(niche, 0.6)
    else:
        niche = 1  # Stichwort ohne aussagekräftige Wörter: Treffer der Suche reicht
    parts = {
        "aufrufe_pro_abo": round(25 * min(1, vps / TARGET_VIEWS_PER_SUB)),
        "engagement": round(25 * min(1, eng / TARGET_ENGAGEMENT)),
        "regelmaessigkeit": round(25 * min(1, m["uploads_per_month"] / TARGET_UPLOADS_PER_MONTH)),
        "nische": round(25 * niche),
    }
    details = {**parts, "aufrufe_pro_abo_wert": round(vps, 3), "engagement_wert": eng,
               "uploads_pro_monat": m["uploads_per_month"]}
    return sum(parts.values()), details


# ---------------------------------------------------------------- Speichern
def save_direct(ch, m, kw, niche_id, total_score, contact):
    sn, subs = ch["snippet"], int(ch["statistics"]["subscriberCount"])
    country = (sn.get("country") or "").upper() or None
    creator = sb("POST", "creators", json={
        "name": sn["title"], "language": "de", "region_code": country if country in DACH else None,
    })[0]
    acc = sb("POST", "accounts", json={
        "creator_id": creator["id"], "platform": "youtube", "platform_id": ch["id"],
        "handle": sn.get("customUrl"), "url": f"https://www.youtube.com/channel/{ch['id']}",
        "description": sn.get("description", "")[:2000], "country": country,
        "followers_current": subs, "last_checked_at": m["fetched_at"],
        "has_contact": contact, "quality_score": total_score, "discovered_via": kw["keyword"],
    })[0]
    sb("POST", "creator_niches", params={"on_conflict": "creator_id,niche_id"},
       headers={"Prefer": "resolution=ignore-duplicates,return=minimal"},
       json={"creator_id": creator["id"], "niche_id": niche_id})
    upsert("stats", [{"account_id": acc["id"], "captured_on": date.today().isoformat(),
                      "followers": subs, **{k: v for k, v in m.items() if not k.startswith("_")}}],
           "account_id,captured_on")


def save_review(ch, m, kw, total_score, details, contact):
    sn = ch["snippet"]
    sb("POST", "channel_review", headers={"Prefer": "resolution=ignore-duplicates,return=minimal"},
       params={"on_conflict": "platform_id"}, json={
           "platform_id": ch["id"], "name": sn["title"],
           "url": f"https://www.youtube.com/channel/{ch['id']}", "handle": sn.get("customUrl"),
           "description": sn.get("description", "")[:2000],
           "country": (sn.get("country") or "").upper() or None,
           "followers": int(ch["statistics"]["subscriberCount"]), "niche_slug": kw["niche_slug"],
           "keyword": kw["keyword"], "quality_score": total_score, "score_details": details,
           "metrics": {k: v for k, v in m.items() if not k.startswith("_")}, "has_contact": contact,
       })


# ---------------------------------------------------------------- Ablauf
def process_keyword(yt, kw, niche_ids, run, seen, dry_run):
    order = ORDERS[kw["runs"] % len(ORDERS)]
    ids = [i for i in yt.search_videos(kw["keyword"], order) if i not in seen]
    run["searches"] += 1
    seen.update(ids)
    skip = set() if dry_run else known_ids(ids)
    new_ids = [i for i in ids if i not in skip]
    print(f"\n[{kw['niche_slug']}] „{kw['keyword']}“ ({order}): {len(ids)} Kanäle, {len(new_ids)} neu")

    rejections = []
    try:
        check_channels(yt, kw, niche_ids, run, new_ids, rejections, dry_run)
    finally:  # auch bei leerer Quota: Ablehnungen merken und Stichwort als gesucht markieren
        if not dry_run:
            upsert("channel_rejections", rejections, "platform_id")
            saved = run["_saved_kw"]
            sb("PATCH", "search_keywords", params={"keyword": f"eq.{kw['keyword']}"},
               headers={"Prefer": "return=minimal"},
               json={"runs": kw["runs"] + 1, "last_run_at": datetime.now(timezone.utc).isoformat(),
                     "last_order": order, "found_total": kw.get("found_total", 0) + saved})


def check_channels(yt, kw, niche_ids, run, new_ids, rejections, dry_run):
    run["_saved_kw"] = 0
    for ch in yt.channels(new_ids):
        run["checked"] += 1
        reason = check_basic(ch)
        uploads = videos = None
        if not reason:
            playlist = ch.get("contentDetails", {}).get("relatedPlaylists", {}).get("uploads")
            uploads = yt.uploads(playlist) if playlist else []
            settled = [u for u in uploads if days_ago(u["published"]) >= MIN_VIDEO_AGE_DAYS] or uploads
            videos = yt.videos([u["id"] for u in settled[:VIDEOS_ANALYZED]]) if uploads else {}
            reason = check_with_videos(ch, uploads, list(videos.values()))
        name = ch["snippet"]["title"]
        if reason:
            run["rejected"] += 1
            rejections.append({"platform_id": ch["id"], "name": name, "reason": reason,
                               "followers": int(ch["statistics"].get("subscriberCount", 0) or 0),
                               "keyword": kw["keyword"],
                               "checked_at": datetime.now(timezone.utc).isoformat()})
            continue

        m = metrics(ch, uploads, videos)
        total, details = score(ch, m, kw["keyword"])
        contact = has_contact(ch["snippet"].get("description"))
        target = "DB" if total >= SCORE_DIRECT else "Prüfliste"
        print(f"  {total:>3} Pkt  {target:<9}  {int(ch['statistics']['subscriberCount']):>6} Abos  "
              f"Kontakt: {'ja' if contact else 'nein'}  {name}")
        if total >= SCORE_DIRECT:
            run["saved"] += 1
            run["_saved_kw"] += 1
            if not dry_run:
                save_direct(ch, m, kw, niche_ids[kw["niche_slug"]], total, contact)
        else:
            run["to_review"] += 1
            if not dry_run:
                save_review(ch, m, kw, total, details, contact)


def main():
    p = argparse.ArgumentParser(description="Tägliche YouTube-Creator-Suche mit Prüfung")
    p.add_argument("--budget", type=int, default=int(os.environ.get("QUOTA_BUDGET", DEFAULT_BUDGET)),
                   help="höchstens so viele YouTube-Quota-Einheiten verbrauchen")
    p.add_argument("--max-keywords", type=int, default=None, help="höchstens so viele Stichworte")
    p.add_argument("--dry-run", action="store_true", help="nur anzeigen, nichts speichern")
    p.add_argument("--once-per-day", action="store_true",
                   help="nichts tun, wenn heute (UTC) schon ein Lauf mit Suchen stattgefunden hat")
    a = p.parse_args()

    if a.once_per_day and SB_URL and SB_KEY:
        today = datetime.now(timezone.utc).strftime("%Y-%m-%dT00:00:00+00:00")
        done = sb("GET", "discovery_runs", params={
            "started_at": f"gte.{today}", "searches": "gt.0", "select": "id", "limit": 1})
        if done:
            print("Heute lief die Suche schon, nichts zu tun.")
            return

    missing = [n for n, v in [("YOUTUBE_API_KEY", YT_KEY), ("SUPABASE_URL", SB_URL),
                              ("SUPABASE_SECRET_KEY", SB_KEY)] if not v]
    if missing and not (a.dry_run and YT_KEY):
        sys.exit(f"Fehlt: {', '.join(missing)}")

    yt = YouTube(YT_KEY, a.budget)
    run = {"searches": 0, "checked": 0, "saved": 0, "to_review": 0, "rejected": 0}
    run_id = None if a.dry_run else sb("POST", "discovery_runs", json={})[0]["id"]
    niche_ids = {} if a.dry_run else {n["slug"]: n["id"] for n in sb("GET", "niches", params={"select": "id,slug"})}
    stop, error, seen = "alle Stichworte durch", None, set()

    try:
        keywords = due_keywords(a.dry_run)[:a.max_keywords]
        for kw in keywords:
            if kw["niche_slug"] not in niche_ids and not a.dry_run:
                print(f"Nische '{kw['niche_slug']}' fehlt in der Tabelle niches, überspringe „{kw['keyword']}“")
                continue
            # Platz für eine Suche plus Prüfung von ~30 Kanälen (je ~2 Einheiten) lassen
            if not yt.can_afford(SEARCH_COST + 60):
                stop = "Budget erreicht"
                break
            try:
                process_keyword(yt, kw, niche_ids, run, seen, a.dry_run)
            except requests.HTTPError as e:  # ein kaputtes Stichwort soll nicht den ganzen Lauf stoppen
                print(f"  YouTube-Fehler bei „{kw['keyword']}“: {e}")
    except QuotaExhausted as e:
        stop = str(e)
    except Exception as e:  # Protokoll trotzdem schreiben, dann Fehler melden
        stop, error = "Fehler", f"{type(e).__name__}: {e}"

    print(f"\nFertig ({stop}): {run['searches']} Suchen, {run['checked']} Kanäle geprüft, "
          f"{run['saved']} gespeichert, {run['to_review']} in der Prüfliste, "
          f"{run['rejected']} abgelehnt, {yt.used} Quota-Einheiten.")
    if run_id:
        sb("PATCH", "discovery_runs", params={"id": f"eq.{run_id}"}, headers={"Prefer": "return=minimal"},
           json={**{k: v for k, v in run.items() if not k.startswith("_")}, "quota_used": yt.used, "stop_reason": stop, "error": error,
                 "finished_at": datetime.now(timezone.utc).isoformat()})
    if error:
        sys.exit(error)


if __name__ == "__main__":
    main()
