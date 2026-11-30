import { NextResponse } from "next/server";
import { guard } from "@/lib/auth";
import { supabaseAdmin } from "@/lib/supabase/admin";

export async function GET() {
  const denied = await guard();
  if (denied) return denied;
  const { data, error } = await supabaseAdmin().from("niches").select("id, slug, name").order("name");
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  return NextResponse.json(data);
}
