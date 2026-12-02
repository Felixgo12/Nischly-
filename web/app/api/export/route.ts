import ExcelJS from "exceljs";
import { NextResponse } from "next/server";
import { guard } from "@/lib/auth";
import { filtersFromParams, listCreators } from "@/lib/creators";
import { supabaseAdmin } from "@/lib/supabase/admin";
import type { CreatorRow } from "@/lib/types";

/** Ø Aufrufe der letzten Videos im Verhältnis zu den Abos (0.25 = 25 %). */
const reach = (r: CreatorRow) =>
  r.avg_views_recent != null && r.followers_current ? r.avg_views_recent / r.followers_current : null;
/** Anteil als Prozentzahl mit einer Nachkommastelle, z.B. 0.0453 -> 4.5 */
const pct = (x: number | null) => (x == null ? "" : Math.round(Number(x) * 1000) / 10);

type Col = { header: string; get: (r: CreatorRow) => string | number; width: number };

function columns(folderNames: Map<string, string>): Col[] {
  return [
    { header: "Name", get: (r) => r.name, width: 32 },
    { header: "Handle", get: (r) => r.handle ?? "", width: 22 },
    { header: "Plattform", get: (r) => r.platform, width: 10 },
    { header: "Abonnenten", get: (r) => r.followers_current ?? "", width: 12 },
    { header: "Nischen", get: (r) => r.niche_names, width: 24 },
    { header: "Land", get: (r) => r.country ?? "", width: 8 },
    { header: "Region", get: (r) => r.region_code ?? "", width: 8 },
    { header: "Geschlecht", get: (r) => r.gender, width: 11 },
    { header: "Sprache", get: (r) => r.language, width: 8 },
    { header: "Status", get: (r) => r.status, width: 12 },
    { header: "Link", get: (r) => r.url ?? "", width: 50 },
    { header: "Zuletzt geprüft", get: (r) => (r.last_checked_at ?? "").slice(0, 10), width: 14 },
    {
      header: "Ordner",
      get: (r) =>
        (r.folder_ids ?? [])
          .map((id) => folderNames.get(id) ?? "")
          .filter(Boolean)
          .join(", "),
      width: 24,
    },
    { header: "Notizen", get: (r) => r.notes ?? "", width: 30 },
    // ---- Stats für Unternehmen (leer, wenn nie geladen) ----
    { header: "Ø Aufrufe (letzte Videos)", get: (r) => r.avg_views_recent ?? "", width: 14 },
    { header: "Median Aufrufe", get: (r) => r.median_views_recent ?? "", width: 12 },
    { header: "Reichweite (Ø Aufrufe/Abos) %", get: (r) => pct(reach(r)), width: 14 },
    { header: "Engagement %", get: (r) => pct(r.engagement_rate), width: 12 },
    { header: "Ø Likes", get: (r) => r.avg_likes_recent ?? "", width: 9 },
    { header: "Ø Kommentare", get: (r) => r.avg_comments_recent ?? "", width: 11 },
    { header: "Uploads/Monat", get: (r) => r.uploads_per_month ?? "", width: 11 },
    { header: "Letzter Upload", get: (r) => (r.last_upload_at ?? "").slice(0, 10), width: 13 },
    { header: "Videos gesamt", get: (r) => r.video_count ?? "", width: 11 },
    { header: "Aufrufe gesamt", get: (r) => r.total_views ?? "", width: 14 },
    { header: "Stats vom", get: (r) => (r.stats_fetched_at ?? "").slice(0, 10), width: 11 },
  ];
}

/** CSV im "deutschen Excel"-Format: Semikolon + UTF-8-BOM, damit Umlaute stimmen. */
function toCsv(rows: CreatorRow[], COLUMNS: Col[]) {
  const esc = (v: string | number) => {
    let s = String(v);
    // Schutz gegen Formel-Injection in Excel (Namen wie "=HYPERLINK(...)")
    if (/^[=+\-@\t\r]/.test(s)) s = "'" + s;
    return /[;"\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const lines = [COLUMNS.map((c) => esc(c.header)).join(";")];
  for (const r of rows) lines.push(COLUMNS.map((c) => esc(c.get(r))).join(";"));
  return "﻿" + lines.join("\r\n");
}

async function toXlsx(rows: CreatorRow[], COLUMNS: Col[]) {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet("Creator");
  ws.columns = COLUMNS.map((c) => ({ header: c.header, width: c.width }));
  for (const r of rows) ws.addRow(COLUMNS.map((c) => c.get(r)));
  ws.getRow(1).font = { bold: true };
  ws.views = [{ state: "frozen", ySplit: 1 }];
  ws.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: COLUMNS.length } };
  return Buffer.from(await wb.xlsx.writeBuffer());
}

export async function GET(req: Request) {
  const denied = await guard();
  if (denied) return denied;
  const params = new URL(req.url).searchParams;
  try {
    const rows = await listCreators(filtersFromParams(params), 50_000);
    const { data: folders } = await supabaseAdmin().from("folders").select("id, name");
    const cols = columns(new Map((folders ?? []).map((x) => [x.id as string, x.name as string])));
    const stamp = new Date().toISOString().slice(0, 10);
    if (params.get("format") === "csv") {
      return new NextResponse(toCsv(rows, cols), {
        headers: {
          "Content-Type": "text/csv; charset=utf-8",
          "Content-Disposition": `attachment; filename="nischly-creator-${stamp}.csv"`,
        },
      });
    }
    return new NextResponse(new Uint8Array(await toXlsx(rows, cols)), {
      headers: {
        "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        "Content-Disposition": `attachment; filename="nischly-creator-${stamp}.xlsx"`,
      },
    });
  } catch (e) {
    return NextResponse.json({ error: (e as Error).message }, { status: 500 });
  }
}
