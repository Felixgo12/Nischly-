"use client";
import { useCallback, useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { supabaseBrowser } from "@/lib/supabase/browser";
import { STATUSES, type CreatorRow, type Hit, type Niche } from "@/lib/types";

const fmt = new Intl.NumberFormat("de-DE");

type SearchResult = {
  found: number;
  hits: Hit[];
  saved: { created: number; updated: number } | null;
  quota: number;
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

  // ---------- Suche ----------
  const [query, setQuery] = useState("");
  const [niche, setNiche] = useState("");
  const [pages, setPages] = useState(1);
  const [region, setRegion] = useState("DE");
  const [strict, setStrict] = useState(false);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<SearchResult | null>(null);
  const [lastWasPreview, setLastWasPreview] = useState(false);
  const [searchError, setSearchError] = useState("");

  // ---------- Tabelle ----------
  const [filters, setFilters] = useState({ niche: "", status: "", country: "", minSubs: "", maxSubs: "", q: "" });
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

  useEffect(() => {
    api<Niche[]>("/api/niches").then(setNiches).catch((e) => setTableError(e.message));
  }, []);

  useEffect(() => {
    const t = setTimeout(loadRows, 300); // kurz warten, während man tippt
    return () => clearTimeout(t);
  }, [loadRows]);

  async function runSearch(dryRun: boolean, channelIds?: string[]) {
    setBusy(true);
    setSearchError("");
    try {
      const res = await api<SearchResult>("/api/search", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ query, niche, pages, region, language: "de", strictCountry: strict, dryRun, channelIds }),
      });
      setResult(res);
      setLastWasPreview(dryRun);
      if (!dryRun) loadRows();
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
      setRows((rs) => rs.map((r) => (r.creator_id === row.creator_id ? { ...r, status: status as CreatorRow["status"] } : r)));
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
            <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="z.B. fitness training" required />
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
            Suchseiten (je 50 Treffer)
            <select value={pages} onChange={(e) => setPages(Number(e.target.value))}>
              {[1, 2, 3, 4, 5].map((n) => (
                <option key={n} value={n}>
                  {n} (≈ {n * 100 + n} Quota)
                </option>
              ))}
            </select>
          </label>
          <label className="check">
            <input type="checkbox" checked={strict} onChange={(e) => setStrict(e.target.checked)} />
            Nur Kanäle, die das Land ausdrücklich angeben
          </label>
          <div className="actions wide">
            <button type="button" disabled={busy || !query} onClick={() => runSearch(true)}>
              Vorschau (nichts speichern)
            </button>
            <button className="primary" disabled={busy || !query || !niche}>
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
              <strong>{result.found}</strong> Kanäle gefunden, <strong>{result.hits.length}</strong> davon mit 1.000–10.000
              Abos. {result.saved && <>Gespeichert: {result.saved.created} neu, {result.saved.updated} aktualisiert.</>}
              {lastWasPreview && <> (Vorschau – noch nichts gespeichert.)</>}
            </p>
            {lastWasPreview && result.hits.length > 0 && (
              <button
                className="primary"
                disabled={busy || !niche}
                onClick={() => runSearch(false, result.hits.map((h) => h.id))}
                title={niche ? "" : "Erst eine Nische auswählen"}
              >
                Diese {result.hits.length} Treffer speichern
              </button>
            )}
            {result.hits.length > 0 && (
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
                    {result.hits.map((h) => (
                      <tr key={h.id}>
                        <td>
                          <a href={h.url} target="_blank" rel="noreferrer">
                            {h.title}
                          </a>{" "}
                          <span className="muted">{h.handle}</span>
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
          </div>
        )}
      </section>

      {/* ---------------- Datenbank ---------------- */}
      <section className="card">
        <div className="row-between">
          <h2>Creator-Datenbank</h2>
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
          <label>
            Abos ab
            <input type="number" min={0} step={500} {...f("minSubs")} placeholder="1000" />
          </label>
          <label>
            Abos bis
            <input type="number" min={0} step={500} {...f("maxSubs")} placeholder="10000" />
          </label>
        </div>
        {tableError && <p className="error">{tableError}</p>}
        <p className="muted small">
          {loading ? "Lade …" : `${rows.length} Creator${rows.length === 500 ? " (Anzeige auf 500 begrenzt, Export enthält alle)" : ""}`}
        </p>
        <div className="tablewrap">
          <table>
            <thead>
              <tr>
                <th>Name</th>
                <th className="num">Abos</th>
                <th>Nischen</th>
                <th>Land</th>
                <th>Status</th>
                <th>Geprüft</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.account_id}>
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
    </main>
  );
}
