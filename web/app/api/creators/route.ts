import { NextResponse } from "next/server";
import { guard } from "@/lib/auth";
import { filtersFromParams, listCreators } from "@/lib/creators";

export async function GET(req: Request) {
  const denied = await guard();
  if (denied) return denied;
  try {
    const rows = await listCreators(filtersFromParams(new URL(req.url).searchParams), 500);
    return NextResponse.json(rows);
  } catch (e) {
    return NextResponse.json({ error: (e as Error).message }, { status: 500 });
  }
}
