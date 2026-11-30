-- =====================================================================
-- Rechte für die Rollen der Supabase-API
-- Neue Supabase-Projekte geben neu angelegte Tabellen nicht mehr
-- automatisch für die API frei. Ohne diese Rechte meldet das Skript
-- "permission denied" (Fehler 42501).
-- GRANT ist wiederholbar: Wurde es schon von Hand ausgeführt, passiert nichts.
-- =====================================================================

-- service_role = der Secret Key, den das Skript benutzt. Darf alles.
grant usage on schema public to service_role;
grant all on all tables    in schema public to service_role;
grant all on all sequences in schema public to service_role;
grant execute on all functions in schema public to service_role;

-- Auch für alle Tabellen, die wir später noch anlegen
alter default privileges in schema public grant all on tables    to service_role;
alter default privileges in schema public grant all on sequences to service_role;
alter default privileges in schema public grant execute on functions to service_role;

-- Eingeloggte Nutzer dürfen die Auswahllisten lesen (passt zu den Policies).
-- Alle anderen Tabellen bleiben für anon/authenticated gesperrt.
grant usage on schema public to authenticated;
grant select on public.regions, public.niches to authenticated;
