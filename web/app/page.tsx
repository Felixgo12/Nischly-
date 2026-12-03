"use client";
import { useCallback, useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { supabaseBrowser } from "@/lib/supabase/browser";
import RangeSlider from "@/components/RangeSlider";
import { STATUSES, type CreatorRow, type Folder, type Hit, type Niche, type Rejected } from "@/lib/types";

const fmt = new Intl.NumberFormat("de-DE");
const pctFmt = new Intl.NumberFormat("de-DE", { style: "percent", minimumFractionDigits: 1, maximumFractionDigits: 1 });
const n = (v: number | null | undefined) => (v == null ? "–" : fmt.format(v));
const pct = (v: number | null | undefined) => (v == null ? "–" : pctFmt.format(Number(v)));
const day = (v: string | null | undefined) => (v ? new Date(v).toLocaleDateString("de-DE") : "–");
/** Ø Aufrufe der letzten Videos im Verhältnis zu den Abos (0.25 = 25 %). */
const reach = (r: CreatorRow) =>
  r.avg_views_recent != null && r.followers_current ? r.avg_views_recent / r.followers_current : null;

/** Spalten der Ansicht „Stats für Unternehmen“ – Klick auf die Überschrift sortiert. */
type StatKey =
  | "followers_current"
  | "avg_views_recent"
  | "median_views_recent"
  | "reach"
  | "engagement_rate"
  | "avg_likes_recent"
  | "avg_comments_recent"
  | "uploads_per_month"
  | "last_upload_at";
const STAT_COLS: { key: StatKey; label: string; title: string; show: (r: CreatorRow) => string }[] = [
  { key: "followers_current", label: "Abos", title: "Abonnenten", show: (r) => n(r.followers_current) },
  {
    key: "avg_views_recent",
    label: "Ø Aufrufe",
    title: "Durchschnittliche Aufrufe der letzten 12 Videos",
    show: (r) => n(r.avg_views_recent),
  },
  {
    key: "median_views_recent",
    label: "Median Aufrufe",
    title: "Typische Aufrufe pro Video – ein einzelner Ausreißer-Hit verfälscht diesen Wert nicht",
    show: (r) => n(r.median_views_recent),
  },
  {
    key: "reach",
    label: "Reichweite",
    title: "Ø Aufrufe ÷ Abos: wie viel Prozent der Abonnenten ein Video im Schnitt erreicht",
    show: (r) => pct(reach(r)),
  },
  {
    key: "engagement_rate",
    label: "Engagement",
    title: "(Likes + Kommentare) ÷ Aufrufe der letzten Videos",
    show: (r) => pct(r.engagement_rate),
  },
  { key: "avg_likes_recent", label: "Ø Likes", title: "Ø Likes pro Video", show: (r) => n(r.avg_likes_recent) },
  {
    key: "avg_comments_recent",
    label: "Ø Komm.",
    title: "Ø Kommentare pro Video",
    show: (r) => n(r.avg_comments_recent),
  },
  {
    key: "uploads_per_month",
    label: "Uploads/Monat",
    title: "Neue Videos pro Monat (Schnitt der letzten 90 Tage)",
    show: (r) => (r.uploads_per_month == null ? "–" : fmt.format(Number(r.uploads_per_month))),
  },
  {
    key: "last_upload_at",
    label: "Letztes Video",
    title: "Datum des neuesten Videos",
    show: (r) => day(r.last_upload_at),
  },
];
const statValue = (r: CreatorRow, k: StatKey): number | null => {
  if (k === "reach") return reach(r);
  if (k === "last_upload_at") return r.last_upload_at ? Date.parse(r.last_upload_at) : null;
  const v = r[k];
  return v == null ? null : Number(v);
};
// Voreinstellung für neue Suchen (Mikro-Influencer). Am Regler frei änderbar.
const SEARCH_DEFAULT: [number, number | null] = [1_000, 10_000];

type SearchResult = {
  found: number;
  hits: Hit[];
  rejected?: Rejected[];
  nextPageToken?: string | null;
  saved: { created: number; updated: number; folderId: string | null } | null;
  quota: number;
  range?: { min: number; max: number | null };
};

/** Ein Block Suchergebnisse, z.B. "Seite 2" oder "Seite 3–5". */
type Batch = {
  from: number;
  to: number;
  found: number;
  hits: Hit[];
  rejected: Rejected[];
  range?: { min: number; max: number | null };
};

async function api<T>(url: string, init?: RequestInit): Promise<T> {
  const r = await fetch(url, init);
  const data = await r.json().catch(() => ({}));
  if (r.status === 401) window.location.href = "/login";
  if (!r.ok) throw new Error(data.error ?? `Fehler ${r.status}`);
  return data as T;
}

export default function Home() {
  const router = useRouter();
  // Anzahl offener Kanäle in der Prüfliste (für den Link oben)
  const [reviewOpen, setReviewOpen] = useState(0);
  useEffect(() => {
    api<{ open: number }>("/api/review?count=1")
      .then((r) => setReviewOpen(r.open))
      .catch(() => {});
  }, []);
  const [niches, setNiches] = useState<Niche[]>([]);
  const [folders, setFolders] = useState<Folder[]>([]);

  // ---------- Suche ----------
  const [query, setQuery] = useState("");
  const [niche, setNiche] = useState("");
  const [pages, setPages] = useState(1);
  const [region, setRegion] = useState("DE");
  const [strict, setStrict] = useState(false);
  const [mode, setMode] = useState<"channel" | "video">("channel");
  const [order, setOrder] = useState<"relevance" | "date" | "viewCount">("relevance");
  const [hideKnown, setHideKnown] = useState(true);
  // Wo die letzte Suche aufgehört hat – für "Weitersuchen"
  const [cursor, setCursor] = useState<{ key: string; token: string | null; pagesDone: number } | null>(null);
  const [searchSubs, setSearchSubs] = useState<[number, number | null]>(SEARCH_DEFAULT);
  const [saveFolder, setSaveFolder] = useState(""); // "" = kein Ordner, "__new" = neuer Ordner, sonst ID
  const [newFolderName, setNewFolderName] = useState("");
  const [busy, setBusy] = useState(false);
  // Ergebnisse aller Suchseiten dieser Suche – "Weitersuchen" hängt neue Seiten unten an
  const [batches, setBatches] = useState<Batch[]>([]);
  const [savedIds, setSavedIds] = useState<Set<string>>(new Set()); // in dieser Sitzung gespeichert
  const [picked, setPicked] = useState<Set<string>>(new Set()); // angehakte Treffer, die gespeichert werden sollen
  const [saveInfo, setSaveInfo] = useState<{ created: number; updated: number; folderId: string | null } | null>(
    null,
  );
  const [searchError, setSearchError] = useState("");

  // ---------- Tabelle ----------
  const [filters, setFilters] = useState({
    folder: "",
    niche: "",
    status: "",
    country: "",
    minSubs: "",
    maxSubs: "",
    q: "",
  });
  const [selected, setSelected] = useState<Set<string>>(new Set()); // creator_ids
  const [moveTo, setMoveTo] = useState("");
  const [rows, setRows] = useState<CreatorRow[]>([]);
  const [loading, setLoading] = useState(false);
  const [tableError, setTableError] = useState("");

  // ---------- Stats für Unternehmen ----------
  const [view, setView] = useState<"basis" | "stats">("basis");
  const [statsBusy, setStatsBusy] = useState(false);
  const [statsMsg, setStatsMsg] = useState("");
  const [statsFailed, setStatsFailed] = useState<{ name: string; reason: string }[]>([]);
  const [sortKey, setSortKey] = useState<StatKey>("engagement_rate");

  const filterQuery = useMemo(() => {
    const p = new URLSearchParams();
    for (const [k, v] of Object.entries(filters)) if (v) p.set(k, v);
    return p.toString();
  }, [filters]);

  const loadRows = useCallback(async () => {
    setLoading(true);
    setTableError("");
    try {
      setRows(await api<CreatorRow[]>(`/api/creators?${filterQuery}`));
    } catch (e) {
      setTableError((e as Error).message);
    } finally {
      setLoading(false);
    }
  }, [filterQuery]);

  const loadFolders = useCallback(async () => {
    try {
      setFolders(await api<Folder[]>("/api/folders"));
    } catch (e) {
      setTableError((e as Error).message);
    }
  }, []);

  useEffect(() => {
    api<Niche[]>("/api/niches")
      .then(setNiches)
      .catch((e) => setTableError(e.message));
    loadFolders();
  }, [loadFolders]);

  useEffect(() => setSelected(new Set()), [filterQuery]);

  const currentFolder = folders.find((x) => x.id === filters.folder) ?? null;
  const folderName = (id: string) => folders.find((x) => x.id === id)?.name ?? "";
  const openFolder = (id: string) => setFilters((old) => ({ ...old, folder: id }));

  async function newFolder() {
    const name = window.prompt("Name für den neuen Ordner (z.B. Tech-YouTuber):")?.trim();
    if (!name) return;
    try {
      const f = await api<{ id: string }>("/api/folders", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name }),
      });
      await loadFolders();
      openFolder(f.id);
    } catch (e) {
      setTableError((e as Error).message);
    }
  }

  async function renameCurrent() {
    if (!currentFolder) return;
    const name = window.prompt("Neuer Name für den Ordner:", currentFolder.name)?.trim();
    if (!name || name === currentFolder.name) return;
    try {
      await api(`/api/folders/${currentFolder.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name }),
      });
      loadFolders();
    } catch (e) {
      setTableError((e as Error).message);
    }
  }

  async function deleteCurrent() {
    if (!currentFolder) return;
    const ok = window.confirm(
      `Ordner „${currentFolder.name}“ löschen?\nDie Creator bleiben in der Datenbank, nur der Ordner verschwindet.`,
    );
    if (!ok) return;
    try {
      await api(`/api/folders/${currentFolder.id}`, { method: "DELETE" });
      openFolder("");
      loadFolders();
    } catch (e) {
      setTableError((e as Error).message);
    }
  }

  async function moveSelected(folderId: string, remove = false) {
    if (!folderId || selected.size === 0) return;
    try {
      // „+ Neuer Ordner …“: erst nach dem Namen fragen und den Ordner anlegen
      if (folderId === "__new") {
        const name = window.prompt("Name für den neuen Ordner (z.B. Tech-YouTuber):")?.trim();
        if (!name) return;
        folderId = (
          await api<{ id: string }>("/api/folders", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ name }),
          })
        ).id;
      }
      await api(`/api/folders/${folderId}/creators`, {
        method: remove ? "DELETE" : "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ creatorIds: [...selected] }),
      });
      setMoveTo("");
      setSelected(new Set());
      loadFolders();
      loadRows();
    } catch (e) {
      setTableError((e as Error).message);
    }
  }

  function toggle(id: string) {
    setSelected((old) => {
      const next = new Set(old);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  useEffect(() => {
    const t = setTimeout(loadRows, 300); // kurz warten, während man tippt
    return () => clearTimeout(t);
  }, [loadRows]);

  // Gleiche Suche = gleicher Begriff + gleiche Einstellungen. Nur dann kann man weitersuchen.
  const searchKey = JSON.stringify([query.trim(), region, mode, order, strict, searchSubs]);
  const allHits = batches.flatMap((b) => b.hits);
  const knownCount = allHits.filter((h) => h.known).length;
  const shownHits = (b: Batch) => (hideKnown ? b.hits.filter((h) => !h.known) : b.hits);
  const unsaved = (hits: Hit[]) => hits.filter((h) => !savedIds.has(h.id));
  const allUnsaved = unsaved(batches.flatMap(shownHits));
  const pickedHits = allUnsaved.filter((h) => picked.has(h.id));
  const allPicked = (hits: Hit[]) => hits.length > 0 && hits.every((h) => picked.has(h.id));
  /** Hakt die Treffer an – oder, wenn schon alle angehakt sind, wieder ab. */
  function pickAll(hits: Hit[]) {
    const on = !allPicked(hits);
    setPicked((old) => {
      const next = new Set(old);
      for (const h of hits) {
        if (on) next.add(h.id);
        else next.delete(h.id);
      }
      return next;
    });
  }
  const pickOne = (id: string) => pickAll(allUnsaved.filter((h) => h.id === id));
  const lastRange = batches.length ? batches[batches.length - 1].range : undefined;
  const pageLabel = (from: number, to: number) => (from === to ? `Seite ${from}` : `Seite ${from}–${to}`);
  const canContinue = !!cursor && cursor.key === searchKey && !!cursor.token;
  const exhausted = !!cursor && cursor.key === searchKey && !cursor.token;
  const saveBlocked = busy || !niche || (saveFolder === "__new" && !newFolderName.trim());

  /** Nach dem Speichern: Ordner merken, Liste und Ordner neu laden. */
  async function afterSave(info: { created: number; updated: number; folderId: string | null }) {
    setSaveInfo(info);
    if (info.folderId) {
      await loadFolders();
      setSaveFolder(info.folderId); // nächster Speichervorgang landet im selben Ordner
      setNewFolderName("");
      openFolder(info.folderId);
    } else {
      loadFolders();
      loadRows();
    }
  }

  /** Sucht auf YouTube (nur Vorschau, speichert nichts). Bei "Weitersuchen" werden die neuen Seiten unter die bisherigen gehängt. */
  async function runSearch(continueSearch = false) {
    setBusy(true);
    setSearchError("");
    try {
      const res = await api<SearchResult>("/api/search", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          query,
          niche,
          pages,
          region,
          language: "de",
          strictCountry: strict,
          mode,
          order,
          pageToken: continueSearch && cursor ? cursor.token : undefined,
          minSubs: searchSubs[0],
          maxSubs: searchSubs[1], // null = unbegrenzt
          dryRun: true, // Suche speichert nie direkt – gespeichert wird erst über die Buttons unten
          folderId: saveFolder !== "__new" ? saveFolder : "",
          newFolder: saveFolder === "__new" ? newFolderName : "",
        }),
      });
      const keep = continueSearch && cursor ? batches : [];
      const from = continueSearch && cursor ? cursor.pagesDone + 1 : 1;
      // Kanäle, die schon auf einer früheren Seite standen, nicht doppelt zeigen
      const seen = new Set(keep.flatMap((b) => [...b.hits, ...b.rejected].map((h) => h.id)));
      const batch: Batch = {
        from,
        to: from + pages - 1,
        found: res.found,
        hits: res.hits.filter((h) => !seen.has(h.id)),
        rejected: (res.rejected ?? []).filter((h) => !seen.has(h.id)),
        range: res.range,
      };
      setBatches([...keep, batch]);
      setCursor({ key: searchKey, token: res.nextPageToken ?? null, pagesDone: batch.to });
      if (!continueSearch) {
        setSavedIds(new Set());
        setPicked(new Set());
      }
      setSaveInfo(null);
    } catch (e) {
      setSearchError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  /** Speichert Treffer aus der Vorschau (ohne neu zu suchen). Große Mengen in Paketen zu 250. */
  async function saveHits(hits: Hit[]) {
    const ids = hits.map((h) => h.id);
    if (!ids.length) return;
    setBusy(true);
    setSearchError("");
    let folderId = saveFolder !== "__new" ? saveFolder : "";
    let newFolder = saveFolder === "__new" ? newFolderName : "";
    const total = { created: 0, updated: 0, folderId: (folderId || null) as string | null };
    try {
      for (let i = 0; i < ids.length; i += 250) {
        const chunk = ids.slice(i, i + 250);
        const res = await api<SearchResult>("/api/search", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            niche,
            minSubs: searchSubs[0],
            maxSubs: searchSubs[1],
            channelIds: chunk,
            folderId,
            newFolder,
          }),
        });
        if (res.saved) {
          total.created += res.saved.created;
          total.updated += res.saved.updated;
          total.folderId = res.saved.folderId;
          // ein neu angelegter Ordner wird für die weiteren Pakete wiederverwendet
          if (res.saved.folderId) {
            folderId = res.saved.folderId;
            newFolder = "";
          }
        }
        setSavedIds((old) => new Set([...old, ...chunk]));
        setPicked((old) => new Set([...old].filter((id) => !chunk.includes(id))));
      }
      await afterSave(total);
    } catch (e) {
      setSearchError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  /** Holt die Stats für die ausgewählten Creator – oder, wenn keiner angehakt ist, für alle in der Liste. */
  async function loadStats(onlyMissing = false) {
    const target = rows.filter(
      (r) =>
        r.platform === "youtube" &&
        (onlyMissing ? !r.stats_fetched_at : selected.size === 0 || selected.has(r.creator_id)),
    );
    if (!target.length) return;
    if (
      target.length > 100 &&
      !window.confirm(
        `Stats für ${target.length} Creator laden?\nDas kostet etwa ${target.length * 2} von 10.000 YouTube-Quota pro Tag.`,
      )
    )
      return;
    setStatsBusy(true);
    setStatsFailed([]);
    setTableError("");
    let done = 0;
    let quota = 0;
    const failed: { name: string; reason: string }[] = [];
    try {
      for (let i = 0; i < target.length; i += 50) {
        setStatsMsg(`Lade Stats … ${done} von ${target.length}`);
        const res = await api<{ updated: number; failed: typeof failed; quota: number }>("/api/stats", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ accountIds: target.slice(i, i + 50).map((r) => r.account_id) }),
        });
        done += Math.min(50, target.length - i);
        quota += res.quota;
        failed.push(...res.failed);
      }
      setStatsMsg(
        `Stats für ${target.length - failed.length} Creator aktualisiert (≈ ${quota} YouTube-Quota verbraucht).`,
      );
      setView("stats");
    } catch (e) {
      setStatsMsg("");
      setTableError((e as Error).message);
    } finally {
      setStatsFailed(failed);
      setStatsBusy(false);
      loadRows();
    }
  }

  // In der Stats-Ansicht: sortiert nach der gewählten Spalte, höchster Wert oben, ohne Stats ganz unten
  const shownRows = useMemo(() => {
    if (view !== "stats") return rows;
    return [...rows].sort((a, b) => {
      const x = statValue(a, sortKey);
      const y = statValue(b, sortKey);
      if (x == null) return y == null ? 0 : 1;
      if (y == null) return -1;
      return y - x;
    });
  }, [rows, view, sortKey]);
  const withStats = rows.filter((r) => r.stats_fetched_at).length;

  async function setStatus(row: CreatorRow, status: string) {
    try {
      await api(`/api/creators/${row.creator_id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ status }),
      });
      setRows((rs) =>
        rs.map((r) => (r.creator_id === row.creator_id ? { ...r, status: status as CreatorRow["status"] } : r)),
      );
    } catch (e) {
      setTableError((e as Error).message);
    }
  }

  /** Nische ändern: ersetzt die bisherige(n) Nische(n) und verschiebt in den passenden Nischen-Ordner. */
  async function setCreatorNiche(row: CreatorRow, slug: string) {
    if (!slug) return;
    try {
      await api(`/api/creators/${row.creator_id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ niche: slug }),
      });
      await Promise.all([loadRows(), loadFolders()]);
    } catch (e) {
      setTableError((e as Error).message);
    }
  }

  async function logout() {
    await supabaseBrowser().auth.signOut();
    router.replace("/login");
    router.refresh();
  }

  const f = (k: keyof typeof filters) => ({
    value: filters[k],
    onChange: (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) =>
      setFilters((old) => ({ ...old, [k]: e.target.value })),
  });

  return (
    <main className="page">
      <header className="top">
        <h1>Nischly</h1>
        <div className="actions" style={{ alignItems: "center" }}>
          <Link href="/pruefliste">
            Prüfliste{reviewOpen ? ` (${fmt.format(reviewOpen)})` : ""}
          </Link>
          <button className="link" onClick={logout}>
            Ausloggen
          </button>
        </div>
      </header>

      <div className="layout">
        {/* ---------------- Ordner ---------------- */}
        <aside className="card folders">
          <h2>Ordner</h2>
          <ul>
            <li>
              <button className={filters.folder === "" ? "folder active" : "folder"} onClick={() => openFolder("")}>
                <span>Alle Creator</span>
              </button>
            </li>
            {folders.map((x) => (
              <li key={x.id}>
                <button
                  className={filters.folder === x.id ? "folder active" : "folder"}
                  onClick={() => openFolder(x.id)}
                >
                  <span>📁 {x.name}</span>
                  <span className="muted">{x.count}</span>
                </button>
              </li>
            ))}
          </ul>
          <button className="link" onClick={newFolder}>
            + Neuer Ordner
          </button>
        </aside>

        <div className="maincol">
          {/* ---------------- YouTube-Suche ---------------- */}
          <section className="card">
            <h2>Neue Creator auf YouTube finden</h2>
            <form
              className="grid search"
              onSubmit={(e) => {
                e.preventDefault();
                runSearch();
              }}
            >
              <label className="wide">
                Suchbegriff
                <input
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="z.B. fitness training"
                  required
                />
              </label>
              <label>
                Nische
                <select value={niche} onChange={(e) => setNiche(e.target.value)}>
                  <option value="">– bitte wählen –</option>
                  {niches.map((n) => (
                    <option key={n.slug} value={n.slug}>
                      {n.name}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                Land
                <select value={region} onChange={(e) => setRegion(e.target.value)}>
                  <option value="DE">Deutschland</option>
                  <option value="AT">Österreich</option>
                  <option value="CH">Schweiz</option>
                </select>
              </label>
              <label>
                Suchart
                <select value={mode} onChange={(e) => setMode(e.target.value as "channel" | "video")}>
                  <option value="channel">Kanäle</option>
                  <option value="video">Videos (mehr kleine Kanäle)</option>
                </select>
              </label>
              <label>
                Sortierung
                <select value={order} onChange={(e) => setOrder(e.target.value as typeof order)}>
                  <option value="relevance">Relevanz</option>
                  <option value="date">Neueste zuerst</option>
                  <option value="viewCount">Meiste Aufrufe</option>
                </select>
              </label>
              <label>
                Suchseiten (je 50 Treffer)
                <select value={pages} onChange={(e) => setPages(Number(e.target.value))}>
                  {[1, 2, 3, 4, 5].map((n) => (
                    <option key={n} value={n}>
                      {n} (≈ {n * 100 + n} Quota)
                    </option>
                  ))}
                </select>
              </label>
              <div className="wide">
                <RangeSlider label="Abonnenten" value={searchSubs} onChange={setSearchSubs} />
              </div>
              <label className="check">
                <input type="checkbox" checked={hideKnown} onChange={(e) => setHideKnown(e.target.checked)} />
                Schon gespeicherte Kanäle ausblenden
              </label>
              <label className="check">
                <input type="checkbox" checked={strict} onChange={(e) => setStrict(e.target.checked)} />
                Nur Kanäle, die das Land ausdrücklich angeben
              </label>
              <div className="actions wide">
                <button className="primary" disabled={busy || !query}>
                  {busy ? "Suche läuft …" : "Suchen"}
                </button>
                <span className="muted small">
                  Es wird noch nichts gespeichert – du entscheidest danach, welche Treffer du speicherst.
                </span>
              </div>
            </form>
            <p className="muted small">
              Gratis-Kontingent bei YouTube: 10.000 Quota pro Tag. Eine Suchseite kostet etwa 100.
            </p>
            {searchError && <p className="error">{searchError}</p>}

            {batches.length > 0 && (
              <div className="result">
                <p>
                  <strong>{batches.reduce((s, b) => s + b.found, 0)}</strong> Kanäle gefunden,{" "}
                  <strong>{allHits.length}</strong> davon mit{" "}
                  {lastRange
                    ? `${fmt.format(lastRange.min)}–${lastRange.max == null ? "unbegrenzt" : fmt.format(lastRange.max)}`
                    : ""}{" "}
                  Abos.
                  {knownCount > 0 && (
                    <>
                      {" "}
                      {knownCount} davon {knownCount === 1 ? "war" : "waren"} schon in deiner Datenbank
                      {hideKnown ? " und ausgeblendet" : ""}.
                    </>
                  )}
                  {cursor && cursor.key === searchKey && <> Durchsucht: {pageLabel(1, cursor.pagesDone)}.</>}
                  {saveInfo && (
                    <>
                      {" "}
                      Gespeichert: {saveInfo.created} neu, {saveInfo.updated} aktualisiert.
                      {saveInfo.folderId && <> Liegt jetzt im Ordner „{folderName(saveInfo.folderId)}“.</>}
                    </>
                  )}
                </p>
                {allUnsaved.length > 0 && (
                  <div className="savebar">
                    <button disabled={busy} onClick={() => pickAll(allUnsaved)}>
                      {allPicked(allUnsaved)
                        ? "Alle abhaken"
                        : batches.length > 1
                          ? `Alle anhaken (${pageLabel(1, batches[batches.length - 1].to)})`
                          : "Alle anhaken"}
                    </button>
                    <label>
                      In Ordner
                      <select value={saveFolder} onChange={(e) => setSaveFolder(e.target.value)}>
                        <option value="">– kein Ordner –</option>
                        {folders.map((x) => (
                          <option key={x.id} value={x.id}>
                            📁 {x.name}
                          </option>
                        ))}
                        <option value="__new">+ Neuer Ordner …</option>
                      </select>
                    </label>
                    {saveFolder === "__new" && (
                      <label>
                        Name des neuen Ordners
                        <input
                          value={newFolderName}
                          onChange={(e) => setNewFolderName(e.target.value)}
                          placeholder="z.B. Tech-YouTuber"
                          autoFocus
                        />
                      </label>
                    )}
                    <button
                      className="primary"
                      disabled={saveBlocked || pickedHits.length === 0}
                      onClick={() => saveHits(pickedHits)}
                      title={niche ? "" : "Erst eine Nische auswählen"}
                    >
                      {pickedHits.length === 0 ? "Angehakte speichern" : `${pickedHits.length} angehakte speichern`}
                    </button>
                    {!niche && <span className="muted small">Zum Speichern oben erst eine Nische auswählen.</span>}
                    {niche && saveFolder === "__new" && !newFolderName.trim() && (
                      <span className="muted small">Bitte einen Namen für den neuen Ordner eingeben.</span>
                    )}
                  </div>
                )}
                <div className="actions">
                  {canContinue && (
                    <>
                      <button disabled={busy} onClick={() => runSearch(true)}>
                        Weitersuchen: {pageLabel(cursor!.pagesDone + 1, cursor!.pagesDone + pages)}
                      </button>
                    </>
                  )}
                  {exhausted && (
                    <span className="muted small">
                      YouTube liefert für diese Suche keine weiteren Treffer. Probier einen anderen Begriff, die Suchart
                      „Videos“ oder eine andere Sortierung.
                    </span>
                  )}
                </div>

                {batches.map((b) => {
                  const hits = shownHits(b);
                  const open = unsaved(hits);
                  return (
                    <details key={b.from} className="batch" open>
                      <summary>
                        <strong>{pageLabel(b.from, b.to)}</strong>{" "}
                        <span className="muted">
                          – {hits.length} Treffer
                          {hits.length > 0 && open.length === 0 && " · alle gespeichert ✓"}
                        </span>
                      </summary>
                      {hits.length === 0 ? (
                        <p className="muted small">Auf dieser Seite keine neuen passenden Kanäle.</p>
                      ) : (
                        <div className="tablewrap">
                          <table>
                            <thead>
                              <tr>
                                <th className="cb">
                                  <input
                                    type="checkbox"
                                    aria-label={`Alle auf ${pageLabel(b.from, b.to)} anhaken`}
                                    title={`Alle auf ${pageLabel(b.from, b.to)} anhaken`}
                                    disabled={open.length === 0}
                                    checked={allPicked(open)}
                                    onChange={() => pickAll(open)}
                                  />
                                </th>
                                <th>Kanal</th>
                                <th className="num">Abos</th>
                                <th className="num">Videos</th>
                                <th>Land</th>
                              </tr>
                            </thead>
                            <tbody>
                              {hits.map((h) => (
                                <tr
                                  key={h.id}
                                  className={
                                    savedIds.has(h.id) ? "known" : picked.has(h.id) ? "sel" : h.known ? "known" : ""
                                  }
                                >
                                  <td className="cb">
                                    <input
                                      type="checkbox"
                                      aria-label={`${h.title} anhaken`}
                                      disabled={savedIds.has(h.id)}
                                      checked={savedIds.has(h.id) || picked.has(h.id)}
                                      onChange={() => pickOne(h.id)}
                                    />
                                  </td>
                                  <td>
                                    <a href={h.url} target="_blank" rel="noreferrer">
                                      {h.title}
                                    </a>{" "}
                                    <span className="muted">{h.handle}</span>
                                    {savedIds.has(h.id) ? (
                                      <span className="badge">gespeichert ✓</span>
                                    ) : (
                                      h.known && <span className="badge">schon gespeichert</span>
                                    )}
                                  </td>
                                  <td className="num">{fmt.format(h.subscribers)}</td>
                                  <td className="num">{fmt.format(h.videos)}</td>
                                  <td>{h.country ?? "–"}</td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                      )}
                      {b.rejected.length > 0 && (
                        <details className="rejected">
                          <summary>
                            {b.rejected.length} gefunden, aber aussortiert – warum? (zum Aufklappen klicken)
                          </summary>
                          <div className="tablewrap">
                            <table>
                              <thead>
                                <tr>
                                  <th>Kanal</th>
                                  <th className="num">Abos</th>
                                  <th>Land</th>
                                  <th>Grund</th>
                                </tr>
                              </thead>
                              <tbody>
                                {b.rejected.map((h) => (
                                  <tr key={h.id}>
                                    <td>
                                      <a href={h.url} target="_blank" rel="noreferrer">
                                        {h.title}
                                      </a>{" "}
                                      <span className="muted">{h.handle}</span>
                                    </td>
                                    <td className="num">{fmt.format(h.subscribers)}</td>
                                    <td>{h.country ?? "–"}</td>
                                    <td className="muted">{h.reason}</td>
                                  </tr>
                                ))}
                              </tbody>
                            </table>
                          </div>
                        </details>
                      )}
                    </details>
                  );
                })}
              </div>
            )}
          </section>

          {/* ---------------- Datenbank ---------------- */}
          <section className="card">
            <div className="row-between">
              <h2>
                {currentFolder ? <>📁 {currentFolder.name}</> : "Alle Creator"}
                {currentFolder && (
                  <span className="folder-actions">
                    <button className="link" onClick={renameCurrent}>
                      umbenennen
                    </button>
                    <button className="link danger" onClick={deleteCurrent}>
                      löschen
                    </button>
                  </span>
                )}
              </h2>
              <div className="actions">
                <button
                  className="primary"
                  disabled={statsBusy || loading || rows.length === 0}
                  onClick={() => loadStats()}
                  title="Holt Aufrufe, Engagement, Upload-Rhythmus usw. frisch von YouTube (≈ 2 Quota pro Creator)"
                >
                  {statsBusy
                    ? "Lade Stats …"
                    : selected.size > 0
                      ? `📊 Stats für ${selected.size} ausgewählte laden`
                      : `📊 Stats für ${rows.length} Creator laden`}
                </button>
                <a className="button" href={`/api/export?format=xlsx&${filterQuery}`}>
                  Excel herunterladen
                </a>
                <a className="button" href={`/api/export?format=csv&${filterQuery}`}>
                  CSV herunterladen
                </a>
              </div>
            </div>
            <div className="grid filters">
              <label className="wide">
                Name / Handle
                <input {...f("q")} placeholder="suchen …" />
              </label>
              <label>
                Nische
                <select {...f("niche")}>
                  <option value="">alle</option>
                  {niches.map((n) => (
                    <option key={n.slug} value={n.slug}>
                      {n.name}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                Status
                <select {...f("status")}>
                  <option value="">alle</option>
                  {STATUSES.map((s) => (
                    <option key={s}>{s}</option>
                  ))}
                </select>
              </label>
              <label>
                Land
                <select {...f("country")}>
                  <option value="">alle</option>
                  <option value="DE">DE</option>
                  <option value="AT">AT</option>
                  <option value="CH">CH</option>
                  <option value="none">ohne Angabe</option>
                </select>
              </label>
              <div className="span2">
                <RangeSlider
                  label="Abonnenten"
                  value={[Number(filters.minSubs) || 1, filters.maxSubs ? Number(filters.maxSubs) : null]}
                  onChange={([lo, hi]) =>
                    // 1 bzw. "unbegrenzt" = kein Filter
                    setFilters((old) => ({
                      ...old,
                      minSubs: lo > 1 ? String(lo) : "",
                      maxSubs: hi == null ? "" : String(hi),
                    }))
                  }
                />
              </div>
            </div>
            {tableError && <p className="error">{tableError}</p>}
            {selected.size > 0 && (
              <div className="bulk">
                <strong>{selected.size} ausgewählt</strong>
                <select value={moveTo} onChange={(e) => setMoveTo(e.target.value)}>
                  <option value="">In Ordner legen …</option>
                  {folders
                    .filter((x) => x.id !== filters.folder)
                    .map((x) => (
                      <option key={x.id} value={x.id}>
                        {x.name}
                      </option>
                    ))}
                  <option value="__new">+ Neuer Ordner …</option>
                </select>
                <button disabled={!moveTo} onClick={() => moveSelected(moveTo)}>
                  Hinzufügen
                </button>
                {currentFolder && (
                  <button className="danger" onClick={() => moveSelected(currentFolder.id, true)}>
                    Aus diesem Ordner entfernen
                  </button>
                )}
                <button className="link" onClick={() => setSelected(new Set())}>
                  Auswahl aufheben
                </button>
              </div>
            )}
            <div className="tabs" role="tablist">
              <button
                role="tab"
                aria-selected={view === "basis"}
                className={view === "basis" ? "tab active" : "tab"}
                onClick={() => setView("basis")}
              >
                Übersicht
              </button>
              <button
                role="tab"
                aria-selected={view === "stats"}
                className={view === "stats" ? "tab active" : "tab"}
                onClick={() => setView("stats")}
              >
                📊 Stats für Unternehmen{" "}
                <span className="muted">
                  ({withStats}/{rows.length})
                </span>
              </button>
            </div>
            {statsMsg && <p className="small">{statsMsg}</p>}
            {statsFailed.length > 0 && (
              <details className="rejected">
                <summary>{statsFailed.length} Creator konnten nicht geladen werden – warum?</summary>
                <ul className="small">
                  {statsFailed.map((x, i) => (
                    <li key={i}>
                      {x.name}: <span className="muted">{x.reason}</span>
                    </li>
                  ))}
                </ul>
              </details>
            )}
            {view === "stats" && !loading && !statsBusy && withStats < rows.length && (
              <div className="bulk">
                <span>
                  {withStats === 0
                    ? "Für diese Creator wurden noch keine Stats geladen."
                    : `${rows.length - withStats} Creator haben noch keine Stats.`}{" "}
                  Klick auf „Stats laden“ – das holt die Zahlen frisch von YouTube (≈ 2 Quota pro Creator).
                </span>
                <button className="primary" onClick={() => loadStats(true)}>
                  📊 Stats laden
                </button>
              </div>
            )}
            {view === "stats" && (
              <details className="rejected">
                <summary>Was bedeuten die Zahlen? (zum Aufklappen klicken)</summary>
                <ul className="small legend">
                  <li>
                    <strong>Ø Aufrufe / Median Aufrufe</strong> – Aufrufe pro Video, gerechnet über die letzten 12
                    Videos (Videos jünger als 3 Tage zählen nicht, die sammeln noch). Der Median zeigt, was ein{" "}
                    <em>typisches</em> Video schafft – ein einzelner viraler Hit treibt ihn nicht hoch.
                  </li>
                  <li>
                    <strong>Reichweite</strong> – Ø Aufrufe geteilt durch Abos. Zeigt, wie viele der Abonnenten wirklich
                    zuschauen. Bei kleinen Kanälen sind 10–30 % normal, über 50 % sehr stark.
                  </li>
                  <li>
                    <strong>Engagement</strong> – (Likes + Kommentare) geteilt durch Aufrufe. Auf YouTube sind etwa 2–4
                    % üblich, ab 5 % sehr gut. Das ist für Marken meist die wichtigste Zahl.
                  </li>
                  <li>
                    <strong>Uploads/Monat</strong> und <strong>Letztes Video</strong> – ist der Kanal aktiv und
                    regelmäßig? Kanäle ohne Video seit Monaten eignen sich selten für Kooperationen.
                  </li>
                  <li>Klick auf eine Spaltenüberschrift sortiert danach (höchster Wert oben).</li>
                </ul>
              </details>
            )}
            <p className="muted small">
              {loading
                ? "Lade …"
                : `${rows.length} Creator${rows.length === 500 ? " (Anzeige auf 500 begrenzt, Export enthält alle)" : ""}`}
            </p>
            <div className="tablewrap">
              <table>
                <thead>
                  <tr>
                    <th className="cb">
                      <input
                        type="checkbox"
                        aria-label="Alle auswählen"
                        checked={rows.length > 0 && rows.every((r) => selected.has(r.creator_id))}
                        onChange={(e) =>
                          setSelected(e.target.checked ? new Set(rows.map((r) => r.creator_id)) : new Set())
                        }
                      />
                    </th>
                    <th>Name</th>
                    {view === "stats" ? (
                      <>
                        {STAT_COLS.map((c) => (
                          <th
                            key={c.key}
                            className={c.key === "last_upload_at" ? "sortable" : "num sortable"}
                            title={c.title}
                            onClick={() => setSortKey(c.key)}
                            aria-sort={sortKey === c.key ? "descending" : undefined}
                          >
                            {c.label}
                            {sortKey === c.key ? " ▼" : ""}
                          </th>
                        ))}
                        <th>Stats vom</th>
                      </>
                    ) : (
                      <>
                        <th className="num">Abos</th>
                        <th>Nischen</th>
                        <th>Ordner</th>
                        <th>Land</th>
                        <th>Status</th>
                        <th>Geprüft</th>
                      </>
                    )}
                  </tr>
                </thead>
                <tbody>
                  {shownRows.map((r) => (
                    <tr key={r.account_id} className={selected.has(r.creator_id) ? "sel" : ""}>
                      <td className="cb">
                        <input
                          type="checkbox"
                          checked={selected.has(r.creator_id)}
                          onChange={() => toggle(r.creator_id)}
                        />
                      </td>
                      <td>
                        {r.url ? (
                          <a href={r.url} target="_blank" rel="noreferrer">
                            {r.name}
                          </a>
                        ) : (
                          r.name
                        )}{" "}
                        <span className="muted">{r.handle}</span>
                      </td>
                      {view === "stats" ? (
                        <>
                          {STAT_COLS.map((c) => (
                            <td key={c.key} className={c.key === "last_upload_at" ? "" : "num"}>
                              {c.show(r)}
                            </td>
                          ))}
                          <td className="muted">{day(r.stats_fetched_at)}</td>
                        </>
                      ) : (
                        <>
                          <td className="num">{r.followers_current == null ? "–" : fmt.format(r.followers_current)}</td>
                          <td>
                            <select
                              value={r.niche_slugs[0] ?? ""}
                              title={r.niche_names || "Keine Nische"}
                              onChange={(e) => setCreatorNiche(r, e.target.value)}
                            >
                              {!r.niche_slugs.length && <option value="">–</option>}
                              {niches.map((x) => (
                                <option key={x.slug} value={x.slug}>
                                  {x.name}
                                </option>
                              ))}
                            </select>
                          </td>
                          <td>{(r.folder_ids ?? []).map(folderName).filter(Boolean).join(", ")}</td>
                          <td>{r.country ?? "–"}</td>
                          <td>
                            <select value={r.status} onChange={(e) => setStatus(r, e.target.value)}>
                              {STATUSES.map((s) => (
                                <option key={s}>{s}</option>
                              ))}
                            </select>
                          </td>
                          <td>{r.last_checked_at ? new Date(r.last_checked_at).toLocaleDateString("de-DE") : "–"}</td>
                        </>
                      )}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        </div>
      </div>
    </main>
  );
}
