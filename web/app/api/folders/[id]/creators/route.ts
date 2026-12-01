import { NextResponse } from "next/server";
import { guard } from "@/lib/auth";
import { UUID, addToFolder, removeFromFolder } from "@/lib/folders";

type Ctx = { params: Promise<{ id: string }> };

async function ids(req: Request): Promise<string[]> {
  const body = await req.json().catch(() => ({}));
  return Array.isArray(body.creatorIds) ? body.creatorIds.map(String) : [];
}

/** Creator in den Ordner legen. Body: { creatorIds: [...] } */
export async function POST(req: Request, ctx: Ctx) {
  const denied = await guard();
  if (denied) return denied;
  const { id } = await ctx.params;
  if (!UUID.test(id)) return NextResponse.json({ error: "Ungültiger Ordner." }, { status: 400 });
  try {
    return NextResponse.json({ added: await addToFolder(id, await ids(req)) });
  } catch (e) {
    return NextResponse.json({ error: (e as Error).message }, { status: 500 });
  }
}

/** Creator aus dem Ordner nehmen (sie bleiben in der Datenbank). */
export async function DELETE(req: Request, ctx: Ctx) {
  const denied = await guard();
  if (denied) return denied;
  const { id } = await ctx.params;
  if (!UUID.test(id)) return NextResponse.json({ error: "Ungültiger Ordner." }, { status: 400 });
  try {
    await removeFromFolder(id, await ids(req));
    return NextResponse.json({ ok: true });
  } catch (e) {
    return NextResponse.json({ error: (e as Error).message }, { status: 500 });
  }
}
