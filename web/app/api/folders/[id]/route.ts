import { NextResponse } from "next/server";
import { guard } from "@/lib/auth";
import { UUID, renameFolder } from "@/lib/folders";
import { supabaseAdmin } from "@/lib/supabase/admin";

type Ctx = { params: Promise<{ id: string }> };

/** Ordner umbenennen. */
export async function PATCH(req: Request, ctx: Ctx) {
  const denied = await guard();
  if (denied) return denied;
  const { id } = await ctx.params;
  if (!UUID.test(id)) return NextResponse.json({ error: "Ungültiger Ordner." }, { status: 400 });
  const body = await req.json().catch(() => ({}));
  try {
    await renameFolder(id, body.name);
    return NextResponse.json({ ok: true });
  } catch (e) {
    return NextResponse.json({ error: (e as Error).message }, { status: 400 });
  }
}

/** Ordner löschen – die Creator selbst bleiben in der Datenbank. */
export async function DELETE(_req: Request, ctx: Ctx) {
  const denied = await guard();
  if (denied) return denied;
  const { id } = await ctx.params;
  if (!UUID.test(id)) return NextResponse.json({ error: "Ungültiger Ordner." }, { status: 400 });
  const { error } = await supabaseAdmin().from("folders").delete().eq("id", id);
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  return NextResponse.json({ ok: true });
}
