import ExcelJS from "exceljs";
import { NextResponse } from "next/server";
import { guard } from "@/lib/auth";
import { filtersFromParams, listCreators } from "@/lib/creators";
import { supabaseAdmin } from "@/lib/supabase/admin";
import type { CreatorRow } from "@/lib/types";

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
