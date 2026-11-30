"use client";
import { Suspense, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { supabaseBrowser } from "@/lib/supabase/browser";

function LoginForm() {
  const router = useRouter();
  const params = useSearchParams();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(
    params.get("fehler") === "kein-zugriff" ? "Dieses Konto hat keinen Zugriff auf Nischly." : "",
  );

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError("");
    const sb = supabaseBrowser();
    if (params.get("fehler")) await sb.auth.signOut();
    const { error } = await sb.auth.signInWithPassword({ email, password });
    setBusy(false);
    if (error) {
      setError("Login fehlgeschlagen. E-Mail oder Passwort stimmt nicht.");
      return;
    }
    router.replace("/");
    router.refresh();
  }

  return (
    <form className="card login" onSubmit={submit}>
      <h1>Nischly</h1>
      <p className="muted">Bitte einloggen.</p>
      <label>
        E-Mail
        <input type="email" required autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} />
      </label>
      <label>
        Passwort
        <input
          type="password"
          required
          autoComplete="current-password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
        />
      </label>
      {error && <p className="error">{error}</p>}
      <button className="primary" disabled={busy}>
        {busy ? "Einen Moment …" : "Einloggen"}
      </button>
    </form>
  );
}

export default function LoginPage() {
  return (
    <main className="center">
      <Suspense>
        <LoginForm />
      </Suspense>
    </main>
  );
}
