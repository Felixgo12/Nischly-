import "server-only";

/** Liest eine Umgebungsvariable und meldet klar, wenn sie fehlt. */
export function env(name: string): string {
  const v = process.env[name];
  if (!v) throw new Error(`Umgebungsvariable ${name} fehlt (in Vercel eintragen).`);
  return v;
}

export function allowedEmails(): string[] {
  return (process.env.ALLOWED_EMAILS ?? "")
    .split(",")
    .map((e) => e.trim().toLowerCase())
    .filter(Boolean);
}

export function isAllowed(email: string | undefined | null): boolean {
  return !!email && allowedEmails().includes(email.toLowerCase());
}
