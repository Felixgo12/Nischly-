"use client";
import { useCallback, useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { supabaseBrowser } from "@/lib/supabase/browser";
import RangeSlider from "@/components/RangeSlider";
import { STATUSES, type CreatorRow, type Folder, type Hit, type Niche, type Rejected } from "@/lib/types";

const fmt = new Intl.NumberFormat("de-DE");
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

async function api<T>(url: string, init?: RequestInit): Promise<T> {
  const r = await fetch(url, init);
  const data = await r.json().catch(() => ({}));
  if (r.status === 401) window.location.href = "/login";
  if (!r.ok) throw new Error(data.error ?? `Fehler ${r.status}`);
  return data as T;
}

export default function Home() {
  const router = useRouter();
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
  const [result, setResult] = useState<SearchResult | null>(null);
  const [lastWasPreview, setLastWasPreview] = useState(false);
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
  const knownCount = result?.hits.filter((h) => h.known).length ?? 0;
  const visibleHits = result ? (hideKnown ? result.hits.filter((h) => !h.known) : result.hits) : [];
  const canContinue = !!cursor && cursor.key === searchKey && !!cursor.token;
  const exhausted = !!cursor && cursor.key === searchKey && !cursor.token;

  async function runSearch(dryRun: boolean, channelIds?: string[], continueSearch = false) {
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
          dryRun,
          channelIds,
          folderId: saveFolder !== "__new" ? saveFolder : "",
          newFolder: saveFolder === "__new" ? newFolderName : "",
        }),
      });
      setResult(res);
      setLastWasPreview(dryRun);
      if (!channelIds) {
        setCursor({
          key: searchKey,
          token: res.nextPageToken ?? null,
          pagesDone: (continueSearch && cursor ? cursor.pagesDone : 0) + pages,
        });
      }
      if (!dryRun) {
        if (res.saved?.folderId) {
          await loadFolders();
          setSaveFolder(res.saved.folderId); // nächster Speichervorgang landet im selben Ordner
          setNewFolderName("");
          openFolder(res.saved.folderId);
        } else {
          loadFolders();
          loadRows();
        }
      }
    } catch (e) {
      setSearchError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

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
        <button className="link" onClick={logout}>
          Ausloggen
        </button>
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
                runSearch(false);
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
              <label>
                In Ordner speichern
                <select value={saveFolder} onChange={(e) => setSaveFolder(e.target.value)}>
                  <option value="">– kein Ordner –</option>
                  {folders.map((x) => (
                    <option key={x.id} value={x.id}>
                      {x.name}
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
                  />
                </label>
              )}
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
                <button type="button" disabled={busy || !query} onClick={() => runSearch(true)}>
                  Vorschau (nichts speichern)
                </button>
                <button
                  className="primary"
                  disabled={busy || !query || !niche || (saveFolder === "__new" && !newFolderName.trim())}
                >
                  {busy ? "Suche läuft …" : "Suchen & speichern"}
                </button>
              </div>
            </form>
            <p className="muted small">
              Gratis-Kontingent bei YouTube: 10.000 Quota pro Tag. Eine Suchseite kostet etwa 100.
            </p>
            {searchError && <p className="error">{searchError}</p>}

            {result && (
              <div className="result">
                <p>
                  <strong>{result.found}</strong> Kanäle gefunden, <strong>{result.hits.length}</strong> davon mit{" "}
                  {result.range
                    ? `${fmt.format(result.range.min)}–${result.range.max == null ? "unbegrenzt" : fmt.format(result.range.max)}`
                    : ""}{" "}
                  Abos.{" "}
                  {result.saved && (
                    <>
                      Gespeichert: {result.saved.created} neu, {result.saved.updated} aktualisiert.
                    </>
                  )}
                  {result.saved?.folderId && <> Liegt jetzt im Ordner „{folderName(result.saved.folderId)}“.</>}
                  {lastWasPreview && <> (Vorschau – noch nichts gespeichert.)</>}
                  {knownCount > 0 && (
                    <>
                      {" "}
                      {knownCount} davon {knownCount === 1 ? "ist" : "sind"} schon in deiner Datenbank
                      {hideKnown ? " und ausgeblendet" : ""}.
                    </>
                  )}
                  {cursor && cursor.key === searchKey && <> Durchsucht: Seite 1–{cursor.pagesDone}.</>}
                </p>
                {(canContinue || exhausted) && (
                  <div className="actions">
                    {canContinue ? (
                      <>
                        <button disabled={busy} onClick={() => runSearch(true, undefined, true)}>
                          Weitersuchen: Seite {cursor!.pagesDone + 1}–{cursor!.pagesDone + pages} (Vorschau)
                        </button>
                        <button
                          disabled={busy || !niche || (saveFolder === "__new" && !newFolderName.trim())}
                          onClick={() => runSearch(false, undefined, true)}
                        >
                          Weitersuchen & speichern
                        </button>
                      </>
                    ) : (
                      <span className="muted small">
                        YouTube liefert für diese Suche keine weiteren Treffer. Probier einen anderen Begriff, die
                        Suchart „Videos“ oder eine andere Sortierung.
                      </span>
                    )}
                  </div>
                )}
                {lastWasPreview && visibleHits.length > 0 && (
                  <button
                    className="primary"
                    disabled={busy || !niche || (saveFolder === "__new" && !newFolderName.trim())}
                    onClick={() =>
                      runSearch(
                        false,
                        visibleHits.map((h) => h.id),
                      )
                    }
                    title={niche ? "" : "Erst eine Nische auswählen"}
                  >
                    Diese {visibleHits.length} Treffer speichern
                  </button>
                )}
                {visibleHits.length > 0 && (
                  <div className="tablewrap">
                    <table>
                      <thead>
                        <tr>
                          <th>Kanal</th>
                          <th className="num">Abos</th>
                          <th className="num">Videos</th>
                          <th>Land</th>
                        </tr>
                      </thead>
                      <tbody>
                        {visibleHits.map((h) => (
                          <tr key={h.id} className={h.known ? "known" : ""}>
                            <td>
                              <a href={h.url} target="_blank" rel="noreferrer">
                                {h.title}
                              </a>{" "}
                              <span className="muted">{h.handle}</span>
                              {h.known && <span className="badge">schon gespeichert</span>}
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
                {result.rejected && result.rejected.length > 0 && (
                  <details className="rejected">
                    <summary>
                      {result.rejected.length} gefunden, aber aussortiert – warum? (zum Aufklappen klicken)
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
                          {result.rejected.map((h) => (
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
                    <th className="num">Abos</th>
                    <th>Nischen</th>
                    <th>Ordner</th>
                    <th>Land</th>
                    <th>Status</th>
                    <th>Geprüft</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((r) => (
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
                      <td className="num">{r.followers_current == null ? "–" : fmt.format(r.followers_current)}</td>
                      <td>{r.niche_names}</td>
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
