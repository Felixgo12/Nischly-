-- =====================================================================
-- View "creator_overview": eine Zeile pro Account mit allen Infos,
-- die die Weboberfläche für Tabelle, Filter und Export braucht.
-- Eine View ist eine gespeicherte Abfrage – sie speichert keine Daten doppelt.
-- =====================================================================

create view public.creator_overview
with (security_invoker = true)   -- RLS der Tabellen gilt auch hier
as
select
  a.id                 as account_id,
  c.id                 as creator_id,
  c.name,
  c.status,
  c.gender,
  c.region_code,
  c.language,
  c.notes,
  c.created_at,
  a.platform,
  a.handle,
  a.url,
  a.country,
  a.followers_current,
  a.last_checked_at,
  coalesce(array_agg(n.slug order by n.slug) filter (where n.slug is not null), '{}') as niche_slugs,
  coalesce(string_agg(n.name, ', ' order by n.name), '')                             as niche_names
from public.accounts a
join public.creators c            on c.id = a.creator_id
left join public.creator_niches cn on cn.creator_id = c.id
left join public.niches n          on n.id = cn.niche_id
group by a.id, c.id;

-- Nur der Server (Secret Key) darf die View lesen, nicht der Browser.
revoke all on public.creator_overview from anon, authenticated;
grant select on public.creator_overview to service_role;
