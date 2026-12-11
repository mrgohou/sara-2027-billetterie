-- Contrôle à l'entrée : un billet scanné passe une seule fois. Le premier scan l'accepte et le marque utilisé ;
-- les suivants sont refusés avec l'heure et l'agent du premier passage.

alter table public.tickets add column used_by text references public.accounts (id) on delete set null;
create index tickets_used_idx on public.tickets (used_at) where used_at is not null;

/** Code saisi à la main, lu par une douchette ou un QR code : remis au format SARA-XXXX-XXXX-XXXX. */
create function public.ticket_normalize(p_code text) returns text
language sql immutable set search_path = public, pg_temp
as $$
  select case when x ~ '^SARA[0-9A-F]{12}$' then 'SARA-' || substr(x, 5, 4) || '-' || substr(x, 9, 4) || '-' || substr(x, 13, 4) end
  from (select upper(regexp_replace(coalesce(p_code, ''), '[^0-9A-Za-z]', '', 'g')) x) s
$$;

/**
 * Scan d'un billet par un agent. Résultats :
 * ok (passage accepté), used (déjà passé), void (commande annulée), wrong_day (pas le bon jour), unknown.
 */
create function public.scan_ticket(p_code text, p_account text) returns json
language plpgsql set search_path = public, pg_temp
as $$
declare
  v_code text := ticket_normalize(p_code);
  t tickets%rowtype;
  o orders%rowtype;
  v_start date;
  v_today date := (now() at time zone 'Africa/Abidjan')::date;
  v_day int;
  v_info json;
  v_count int;
begin
  if v_code is null then return json_build_object('result', 'unknown', 'code', left(coalesce(p_code, ''), 40)); end if;
  select * into t from tickets where code = v_code;
  if not found then return json_build_object('result', 'unknown', 'code', v_code); end if;
  select * into o from orders where id = t.order_id;
  select start_date into v_start from settings;
  v_day := case when v_start is not null then v_today - v_start + 1 end;
  v_info := json_build_object('code', t.code, 'kind', t.kind, 'type', t.type, 'day', t.day, 'seq', t.seq,
    'count', (select count(*) from tickets x where x.order_id = t.order_id),
    'order', o.code, 'holder', case when t.kind = 'exhibitor' then coalesce(nullif(o.company, ''), trim(o.first_name || ' ' || o.last_name)) else trim(o.first_name || ' ' || o.last_name) end);

  if o.status <> 'paid' then
    return (v_info::jsonb || jsonb_build_object('result', 'void', 'status', o.status))::json;
  end if;
  if t.day is not null and v_day is not null and t.day <> v_day then
    return (v_info::jsonb || jsonb_build_object('result', 'wrong_day', 'today', v_day))::json;
  end if;
  update tickets set used_at = now(), used_by = p_account where code = v_code and used_at is null;
  get diagnostics v_count = row_count;
  if v_count = 0 then
    select * into t from tickets where code = v_code;
    return (v_info::jsonb || jsonb_build_object('result', 'used', 'usedAt', t.used_at,
      'usedBy', (select name from accounts where id = t.used_by)))::json;
  end if;
  return (v_info::jsonb || jsonb_build_object('result', 'ok'))::json;
end $$;

/** Annule un passage enregistré par erreur (superadmin). */
create function public.unscan_ticket(p_code text) returns boolean
language sql set search_path = public, pg_temp
as $$
  with u as (update tickets set used_at = null, used_by = null where code = ticket_normalize(p_code) and used_at is not null returning 1)
  select exists (select 1 from u)
$$;

/** Entrées du jour, pour le compteur de la page de contrôle. */
create function public.scan_stats() returns json
language sql stable set search_path = public, pg_temp
as $$
  select json_build_object(
    'today', count(*) filter (where (used_at at time zone 'Africa/Abidjan')::date = (now() at time zone 'Africa/Abidjan')::date),
    'visitors', count(*) filter (where kind = 'visitor' and (used_at at time zone 'Africa/Abidjan')::date = (now() at time zone 'Africa/Abidjan')::date),
    'exhibitors', count(*) filter (where kind = 'exhibitor' and (used_at at time zone 'Africa/Abidjan')::date = (now() at time zone 'Africa/Abidjan')::date))
  from tickets where used_at is not null
$$;

revoke all on function public.ticket_normalize(text), public.scan_ticket(text, text), public.unscan_ticket(text), public.scan_stats() from public, anon, authenticated;
grant execute on function public.scan_ticket(text, text), public.unscan_ticket(text), public.scan_stats() to service_role;
