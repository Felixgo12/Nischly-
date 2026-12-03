# nischly.de – Landingpage

Reine HTML/CSS-Seite ohne Build, ohne Cookies, ohne externe Schriften oder Tracking.

- `index.html` – Startseite (Warum Micro-Creator, Ablauf, Pakete, Beispielliste, FAQ, Anfrage)
- `impressum.html`, `datenschutz.html` – **gelb markierte Platzhalter mit eigenen Angaben füllen, bevor die Seite online geht**
- Anfrageformular öffnet eine vorausgefüllte E-Mail an `kontakt@nischly.de` (kein Server nötig)

## Auf Vercel veröffentlichen (einmalig)

1. Vercel → **Add New… → Project** → Repo `Nischly-` importieren.
2. **Root Directory**: `landing` · Framework Preset: **Other** · Build Command leer lassen → **Deploy**.
3. Im neuen Projekt: **Settings → Domains** → `nischly.de` und `www.nischly.de` hinzufügen
   (www auf nischly.de weiterleiten lassen).
4. Die DNS-Einträge, die Vercel dort anzeigt, beim Domain-Anbieter eintragen
   (üblich: `A`-Record für `@` auf die von Vercel genannte IP, `CNAME` für `www` auf den von Vercel genannten Wert).
   `app.nischly.de` bleibt unverändert beim bestehenden App-Projekt.
