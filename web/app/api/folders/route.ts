import { NextResponse } from "next/server";
import { guard } from "@/lib/auth";
import { createFolder } from "@/lib/folders";
import { supabaseAdmin } from "@/lib/supabase/admin";

/** Alle Ordner mit Anzahl Creator. */
export async function GET() {
  const denied = await guard();
  if (denied) return denied;
  const { data, error } = await supabaseAdmin()
    .from("folders")
    .select("id, name, created_at, creator_folders(count)")
    .order("name");
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  return NextResponse.json(
    (data ?? []).map((f) => ({
      id: f.id,
      name: f.name,
      created_at: f.created_at,
      count: (f.creator_folders as unknown as { count: number }[])?.[0]?.count ?? 0,
    })),
  );
}

/** Neuen Ordner anlegen. */
export async function POST(req: Request) {
  const denied = await guard();
  if (denied) return denied;
  const body = await req.json().catch(() => ({}));
  try {
    return NextResponse.json(await createFolder(body.name));
  } catch (e) {
    return NextResponse.json({ error: (e as Error).message }, { status: 400 });
  }
}
