"use client";
import Link from "next/link";
import { useCallback, useEffect, useState } from "react";

/*
 * Prüfliste: Kanäle aus der täglichen Suche mit Score unter der Grenze.
 * Pro Kanal steht dabei, warum er nicht direkt übernommen wurde.
 */

type Row = {
  platform_id: string;
  name: string;
  url: string;
  country: string | null;
  followers: number | null;
  niche_slug: string | null;
  niche_name: string | null;
  keyword: string | null;
  quality_score: number;
  has_contact: boolean | null;
  status: "offen" | "freigegeben" | "abgelehnt";
  created_at: string;
  decided_at: string | null;
  avg_views_recent: number | null;
  engagement_rate: number | null;
  uploads_per_month: number | null;
  last_upload_at: string | null;
  reasons: string[];
};

const TABS = [
  { key: "offen", label: "Offen" },
  { key: "freigegeben", label: "Übernommen" },
  { key: "abgelehnt", label: "Abgelehnt" },
] as const;
type Tab = (typeof TABS)[number]["key"];

const fmt = new Intl.NumberFormat("de-DE");
const pctFmt = new Intl.NumberFormat("de-DE", { style: "percent", maximumFractionDigits: 1 });
const n = (v: number | null) => (v == null ? "–" : fmt.format(v));
const day = (v: string | null) => (v ? new Date(v).toLocaleDateString("de-DE") : "–");

async function api<T>(url: string, init?: RequestInit): Promise<T> {
  const r = await fetch(url, init);
  const data = await r.json().catch(() => ({}));
  if (r.status === 401) window.location.href = "/login";
  if (!r.ok) throw new Error(data.error ?? `Fehler ${r.status}`);
  return data as T;
}

export default function Pruefliste() {
  const [tab, setTab] = useState<Tab>("offen");
  const [rows, setRows] = useState<Row[]>([]);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [niche, setNiche] = useState("");
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [info, setInfo] = useState("");
  const [allNiches, setAllNiches] = useState<{ slug: string; name: string }[]>([]);

  useEffect(() => {
    api<{ slug: string; name: string }[]>("/api/niches")
      .then(setAllNiches)
      .catch((e) => setError(e.message));
  }, []);

  /** Nische ändern (eine oder mehrere Zeilen). Bei übernommenen Kanälen auch in der Datenbank + Ordner. */
  async function changeNiche(ids: string[], slug: string) {
    if (!ids.length || !slug) return;
    setBusy(true);
    setError("");
    try {
      await api("/api/review", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ids, action: "niche", niche: slug }),
      });
      const name = allNiches.find((x) => x.slug === slug)?.name ?? slug;
      setRows((old) =>
        old.map((r) => (ids.includes(r.platform_id) ? { ...r, niche_slug: slug, niche_name: name } : r)),
      );
      setInfo(`Nische von ${ids.length} Kanal${ids.length === 1 ? "" : "en"} auf „${name}“ geändert.`);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  const load = useCallback(async (t: Tab) => {
    setLoading(true);
    setError("");
    try {
      setRows(await api<Row[]>(`/api/review?status=${t}`));
      setSelected(new Set());
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load(tab);
  }, [tab, load]);

  async function act(ids: string[], action: "approve" | "reject" | "reopen") {
    if (!ids.length) return;
    setBusy(true);
    setError("");
    try {
      const res = await api<{ done: number }>("/api/review", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ids, action }),
      });
      const word = { approve: "übernommen", reject: "abgelehnt", reopen: "zurück in die Prüfliste gelegt" }[action];
      setInfo(`${res.done} Kanal${res.done === 1 ? "" : "e"} ${word}.`);
      setRows((old) => old.filter((r) => !ids.includes(r.platform_id)));
      setSelected(new Set());
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  const niches = [...new Set(rows.map((r) => r.niche_name).filter(Boolean))].sort() as string[];
  const shown = niche ? rows.filter((r) => r.niche_name === niche) : rows;
  const allSel = shown.length > 0 && shown.every((r) => selected.has(r.platform_id));
  const toggle = (id: string) =>
    setSelected((old) => {
      const s = new Set(old);
      if (s.has(id)) s.delete(id);
      else s.add(id);
      return s;
    });

  return (
    <main className="page">
      <header className="top">
        <h1>Nischly · Prüfliste</h1>
        <Link href="/">← Zurück zur Übersicht</Link>
      </header>

      <section className="card">
        <p className="muted small">
          Die Nische kannst du pro Kanal im Auswahlfeld ändern (oder für mehrere per Häkchen). Beim Übernehmen
          landet der Kanal dann im Ordner der gewählten Nische. Hier landen Kanäle aus der täglichen Suche, die alle Pflichtregeln erfüllen, deren Score aber unter 75
          liegt. Daneben steht jeweils, woran es lag. <strong>Übernehmen</strong> legt den Kanal in der Datenbank
          und im passenden Nischen-Ordner an.
        </p>

        <div className="tabs" role="tablist">
          {TABS.map((t) => (
            <button
              key={t.key}
              role="tab"
              aria-selected={tab === t.key}
              className={tab === t.key ? "tab active" : "tab"}
              onClick={() => {
                setInfo("");
                setTab(t.key);
              }}
            >
              {t.label}
              {tab === t.key && !loading ? ` (${rows.length})` : ""}
            </button>
          ))}
        </div>

        <div className="actions" style={{ alignItems: "center", margin: "0.6rem 0" }}>
          <label style={{ display: "flex", alignItems: "center", gap: "0.4rem" }}>
            Nische
            <select value={niche} onChange={(e) => setNiche(e.target.value)}>
              <option value="">Alle</option>
              {niches.map((x) => (
                <option key={x}>{x}</option>
              ))}
            </select>
          </label>
          {selected.size > 0 && (
            <div className="bulk">
              <strong>{selected.size} ausgewählt</strong>
              <select
                value=""
                disabled={busy}
                onChange={(e) => changeNiche([...selected], e.target.value)}
                aria-label="Nische der ausgewählten ändern"
              >
                <option value="">Nische ändern …</option>
                {allNiches.map((x) => (
                  <option key={x.slug} value={x.slug}>
                    {x.name}
                  </option>
                ))}
              </select>
              {tab !== "freigegeben" && (
                <button className="primary" disabled={busy} onClick={() => act([...selected], "approve")}>
                  Übernehmen
                </button>
              )}
              {tab === "offen" && (
                <button disabled={busy} onClick={() => act([...selected], "reject")}>
                  Ablehnen
                </button>
              )}
              {tab === "abgelehnt" && (
                <button disabled={busy} onClick={() => act([...selected], "reopen")}>
                  Zurück in die Prüfliste
                </button>
              )}
            </div>
          )}
        </div>

        {info && <p className="small">{info}</p>}
        {error && <p className="error">{error}</p>}
        {loading ? (
          <p className="muted">Lade …</p>
        ) : shown.length === 0 ? (
          <p className="muted">Keine Kanäle in dieser Liste.</p>
        ) : (
          <div className="tablewrap">
            <table>
              <thead>
                <tr>
                    <th className="cb">
                      <input
                        type="checkbox"
                        checked={allSel}
                        onChange={() =>
                          setSelected(allSel ? new Set() : new Set(shown.map((r) => r.platform_id)))
                        }
                        aria-label="Alle auswählen"
                      />
                    </th>
                  <th>Kanal</th>
                  <th className="num">Score</th>
                  <th>Warum nicht direkt übernommen</th>
                  <th>Nische</th>
                  <th className="num">Abos</th>
                  <th className="num">Ø Aufrufe</th>
                  <th className="num">Engagement</th>
                  <th className="num">Uploads/Monat</th>
                  <th>Letztes Video</th>
                  <th>Kontakt</th>
                  <th>{tab === "offen" ? "Gefunden" : "Entschieden"}</th>
                  {tab !== "freigegeben" && <th></th>}
                </tr>
              </thead>
              <tbody>
                {shown.map((r) => (
                  <tr key={r.platform_id} className={selected.has(r.platform_id) ? "sel" : ""}>
                      <td className="cb">
                        <input
                          type="checkbox"
                          checked={selected.has(r.platform_id)}
                          onChange={() => toggle(r.platform_id)}
                          aria-label={`${r.name} auswählen`}
                        />
                      </td>
                    <td>
                      <a href={r.url} target="_blank" rel="noreferrer">
                        {r.name}
                      </a>
                      {r.country && <span className="badge">{r.country}</span>}
                      {r.keyword && <div className="muted small">über „{r.keyword}“</div>}
                    </td>
                    <td className="num">
                      <strong>{r.quality_score}</strong>
                    </td>
                    <td className="reasons">
                      <ul>
                        {r.reasons.map((x) => (
                          <li key={x}>{x}</li>
                        ))}
                      </ul>
                    </td>
                    <td>
                      <select
                        value={r.niche_slug ?? ""}
                        disabled={busy}
                        onChange={(e) => changeNiche([r.platform_id], e.target.value)}
                        aria-label={`Nische von ${r.name}`}
                      >
                        {!r.niche_slug && <option value="">–</option>}
                        {allNiches.map((x) => (
                          <option key={x.slug} value={x.slug}>
                            {x.name}
                          </option>
                        ))}
                      </select>
                    </td>
                    <td className="num">{n(r.followers)}</td>
                    <td className="num">{n(r.avg_views_recent)}</td>
                    <td className="num">{r.engagement_rate == null ? "–" : pctFmt.format(r.engagement_rate)}</td>
                    <td className="num">
                      {r.uploads_per_month == null
                        ? "–"
                        : new Intl.NumberFormat("de-DE", { maximumFractionDigits: 1 }).format(r.uploads_per_month)}
                    </td>
                    <td>{day(r.last_upload_at)}</td>
                    <td>{r.has_contact == null ? "–" : r.has_contact ? "Ja" : "Nein"}</td>
                    <td>{day(tab === "offen" ? r.created_at : r.decided_at)}</td>
                    {tab !== "freigegeben" && (
                      <td>
                        <div className="actions">
                          <button className="primary" disabled={busy} onClick={() => act([r.platform_id], "approve")}>
                            Übernehmen
                          </button>
                          {tab === "offen" ? (
                            <button disabled={busy} onClick={() => act([r.platform_id], "reject")}>
                              Ablehnen
                            </button>
                          ) : (
                            <button disabled={busy} onClick={() => act([r.platform_id], "reopen")}>
                              Zurück
                            </button>
                          )}
                        </div>
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </main>
  );
}
