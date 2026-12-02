import { NextResponse } from "next/server";
import { guard } from "@/lib/auth";
import { UUID } from "@/lib/folders";
import { MAX_PER_REQUEST, refreshStats } from "@/lib/stats";

export const maxDuration = 60; // Sekunden – reicht locker für 50 Creator

/** Holt die „Stats für Unternehmen“ neu. Body: { accountIds: [...] } (max. 50 pro Anfrage) */
export async function POST(req: Request) {
  const denied = await guard();
  if (denied) return denied;
  const body = await req.json().catch(() => ({}));
  const ids: string[] = Array.isArray(body.accountIds)
    ? [...new Set<string>(body.accountIds.map(String))].filter((id) => UUID.test(id))
    : [];
  if (!ids.length) return NextResponse.json({ error: "Keine Creator ausgewählt." }, { status: 400 });
  if (ids.length > MAX_PER_REQUEST) {
    return NextResponse.json({ error: `Höchstens ${MAX_PER_REQUEST} Creator pro Anfrage.` }, { status: 400 });
  }
  try {
    return NextResponse.json(await refreshStats(ids));
  } catch (e) {
    return NextResponse.json({ error: (e as Error).message }, { status: 500 });
  }
}
