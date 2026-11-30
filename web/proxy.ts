import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";

/*
 * Läuft vor jeder Seite: frischt das Login-Cookie auf und schickt
 * alle, die nicht eingeloggt (oder nicht freigeschaltet) sind, zur Login-Seite.
 * Die API-Routen prüfen das zusätzlich selbst (lib/auth.ts).
 */
export async function proxy(req: NextRequest) {
  let res = NextResponse.next({ request: req });
  const sb = createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!,
    {
      cookies: {
        getAll: () => req.cookies.getAll(),
        setAll: (list) => {
          list.forEach(({ name, value }) => req.cookies.set(name, value));
          res = NextResponse.next({ request: req });
          list.forEach(({ name, value, options }) => res.cookies.set(name, value, options));
        },
      },
    },
  );

  const { data } = await sb.auth.getUser();
  const path = req.nextUrl.pathname;
  if (path.startsWith("/api/") || path === "/login") return res;

  const allowed = (process.env.ALLOWED_EMAILS ?? "")
    .split(",")
    .map((e) => e.trim().toLowerCase())
    .filter(Boolean);
  const email = data.user?.email?.toLowerCase();

  if (!email || !allowed.includes(email)) {
    const url = req.nextUrl.clone();
    url.pathname = "/login";
    url.search = email ? "?fehler=kein-zugriff" : "";
    return NextResponse.redirect(url);
  }
  return res;
}

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico).*)"],
};
