"""
Nischly – monatlicher Aktivitäts-Check
--------------------------------------
Prüft alle gespeicherten YouTube-Kanäle: Wann kam das letzte Video?

  - Kein Video in den letzten 60 Tagen (oder gar keins) -> inaktiv:
    accounts.inactive_since wird gesetzt und der Creator aus den Nischen-Ordnern
    genommen. Er bleibt in der Datenbank, eigene (manuelle) Ordner bleiben unberührt.
  - Wieder aktiv -> inactive_since wird geleert, der Creator kommt zurück in seine
    Nischen-Ordner.
  - Nebenbei wird die Abo-Zahl aktualisiert.

Läuft am 1. jedes Monats über GitHub Actions (.github/workflows/activity-check.yml),
lokal:  python scripts/activity_check.py [--dry-run] [--budget 3000]

Quota: 1 Einheit pro 50 Kanäle (Details) + 1 Einheit pro Kanal (Upload-Liste).
"""
import argparse
import os
import sys
from datetime import datetime, timezone

import requests

sys.path.insert(0, os.path.dirname(__file__))
import daily_discovery as dd  # noqa: E402  (gleiche YouTube-/Supabase-Helfer und Regeln)

PAGE = 500


def all_accounts():
    rows, offset = [], 0
    while True:
        page = dd.sb("GET", "accounts", params={
            "platform": "eq.youtube", "select": "id,creator_id,platform_id,inactive_since",
            "order": "last_checked_at.asc.nullsfirst", "limit": PAGE, "offset": offset})
        rows += page
        if len(page) < PAGE:
            return rows
        offset += PAGE


def remove_from_niche_folders(creator_ids, niche_folders):
    for i in range(0, len(creator_ids), 100):
        dd.sb("DELETE", "creator_folders", headers={"Prefer": "return=minimal"}, params={
            "creator_id": f"in.({','.join(creator_ids[i:i + 100])})",
            "folder_id": f"in.({','.join(niche_folders.values())})"})


def add_to_niche_folders(creator_ids, niche_folders):
    rows = []
    for i in range(0, len(creator_ids), 100):
        links = dd.sb("GET", "creator_niches", params={
            "creator_id": f"in.({','.join(creator_ids[i:i + 100])})", "select": "creator_id,niche_id"})
        rows += [{"creator_id": l["creator_id"], "folder_id": niche_folders[l["niche_id"]]}
                 for l in links if l["niche_id"] in niche_folders]
    dd.upsert("creator_folders", rows, "creator_id,folder_id", ignore=True)


def main():
    p = argparse.ArgumentParser(description="Alle gespeicherten Kanäle auf Aktivität prüfen")
    p.add_argument("--budget", type=int, default=int(os.environ.get("QUOTA_BUDGET", 5000)))
    p.add_argument("--dry-run", action="store_true", help="nur anzeigen, nichts ändern")
    a = p.parse_args()
    if not (dd.YT_KEY and dd.SB_URL and dd.SB_KEY):
        sys.exit("Fehlt: YOUTUBE_API_KEY, SUPABASE_URL oder SUPABASE_SECRET_KEY")

    yt = dd.YouTube(dd.YT_KEY, a.budget)
    now = datetime.now(timezone.utc).isoformat()
    log = {"checked": 0, "now_inactive": 0, "reactivated": 0}
    run_id = None if a.dry_run else dd.sb("POST", "activity_checks", json={})[0]["id"]
    niche_folders = {f["niche_id"]: f["id"] for f in dd.sb("GET", "folders", params={
        "niche_id": "not.is.null", "select": "id,niche_id"})}
    stop, error = "alle Kanäle geprüft", None
    went_inactive, came_back = [], []

    try:
        accounts = all_accounts()  # am längsten nicht geprüfte zuerst
        print(f"{len(accounts)} gespeicherte YouTube-Kanäle")
        for i in range(0, len(accounts), 50):
            batch = accounts[i:i + 50]
            if not yt.can_afford(1 + len(batch)):
                stop = "Budget erreicht"
                break
            channels = {c["id"]: c for c in yt.channels([b["platform_id"] for b in batch])}
            for acc in batch:
                ch = channels.get(acc["platform_id"])
                upd = {"last_checked_at": now}
                if ch is None:  # gelöscht oder gesperrt
                    last, reason = None, "Kanal nicht mehr gefunden"
                else:
                    playlist = ch.get("contentDetails", {}).get("relatedPlaylists", {}).get("uploads")
                    uploads = yt.uploads(playlist) if playlist else []
                    last = uploads[0]["published"] if uploads else None
                    st = ch.get("statistics", {})
                    if not st.get("hiddenSubscriberCount"):
                        upd["followers_current"] = int(st.get("subscriberCount", 0))
                    reason = None if last and dd.days_ago(last) <= dd.MAX_DAYS_SINCE_UPLOAD else (
                        f"letztes Video vor {dd.days_ago(last)} Tagen" if last else "keine Videos")
                upd["last_upload_at"] = last
                log["checked"] += 1
                if reason and not acc["inactive_since"]:
                    upd["inactive_since"] = now
                    went_inactive.append(acc["creator_id"])
                    log["now_inactive"] += 1
                    print(f"  inaktiv: {ch['snippet']['title'] if ch else acc['platform_id']} ({reason})")
                elif not reason and acc["inactive_since"]:
                    upd["inactive_since"] = None
                    came_back.append(acc["creator_id"])
                    log["reactivated"] += 1
                    print(f"  wieder aktiv: {ch['snippet']['title']}")
                if not a.dry_run:
                    dd.sb("PATCH", "accounts", params={"id": f"eq.{acc['id']}"},
                          headers={"Prefer": "return=minimal"}, json=upd)
    except dd.QuotaExhausted as e:
        stop = str(e)
    except Exception as e:
        stop, error = "Fehler", f"{type(e).__name__}: {e}"

    if not a.dry_run and niche_folders:
        if went_inactive:
            remove_from_niche_folders(list(set(went_inactive)), niche_folders)
        if came_back:
            add_to_niche_folders(list(set(came_back)), niche_folders)

    print(f"\nFertig ({stop}): {log['checked']} geprüft, {log['now_inactive']} neu inaktiv, "
          f"{log['reactivated']} wieder aktiv, {yt.used} Quota-Einheiten.")
    if run_id:
        dd.sb("PATCH", "activity_checks", params={"id": f"eq.{run_id}"}, headers={"Prefer": "return=minimal"},
              json={**log, "quota_used": yt.used, "stop_reason": stop, "error": error,
                    "finished_at": datetime.now(timezone.utc).isoformat()})
    if error:
        sys.exit(error)


if __name__ == "__main__":
    main()
