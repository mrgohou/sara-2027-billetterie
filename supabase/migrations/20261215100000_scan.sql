-- Contrôle : une seule fonction de scan pour les billets visiteurs et les badges exposants,
-- à l'entrée principale et dans les espaces. Chaque scan est enregistré dans `scans`, accepté ou refusé.
-- Les espaces ne servent qu'au suivi : leur rouge est une alerte, pas un refus.

/** Jour du salon à l'heure d'Abidjan (1 = premier jour), ou null si les dates ne sont pas fixées. */
create function public.fair_day() returns int
language sql stable set search_path = public, pg_temp
as $$ select (now() at time zone 'Africa/Abidjan')::date - start_date + 1 from settings $$;

/** Passages d'un billet ou d'un badge, du plus récent au plus ancien (50 au plus). */
create function public.passages(p_code text, p_member uuid) returns json
language sql stable set search_path = public, pg_temp
as $$
  select coalesce(json_agg(x order by x.at desc, x.id desc), '[]') from (
    select sc.id, sc.at, c.name checkpoint, a.name agent, sc.result, sc.manual, sc.cancelled_at is not null cancelled
    from scans sc join checkpoints c on c.id = sc.checkpoint left join accounts a on a.id = sc.account
    where (p_member is not null and sc.member_id = p_member) or (p_member is null and sc.ticket_code = p_code)
    order by sc.at desc, sc.id desc limit 50
  ) x
$$;

/** Réservation vue par l'agent : acheteur, contacts, stands. */
create function public.scan_order(p_order uuid) returns json
language sql stable set search_path = public, pg_temp
as $$
  select json_build_object('code', o.code, 'createdAt', o.created_at, 'status', o.status,
    'first', o.first_name, 'last', o.last_name, 'email', o.email, 'phone', o.phone, 'company', o.company, 'amount', o.amount,
    'stands', coalesce((select json_agg(json_build_object('id', s.id, 'sector', s.sector, 'area', s.area, 'price', os.price) order by s.id)
      from order_stands os join stands s on s.id = os.stand_id where os.order_id = o.id), '[]'))
  from orders o where o.id = p_order
$$;

/**
 * Scan d'un code par un agent, à un poste. Résultats :
 *   ok (vert), seen (orange : déjà passé à l'entrée, cas normal dans les espaces),
 *   used, not_checked, expired, not_yet, void, replaced, unknown (rouges).
 * `p_manual` : passage validé à la main par l'agent (recherche par nom), sans lecture du code.
 */
create function public.scan(p_code text, p_checkpoint text, p_account text, p_manual boolean) returns json
language plpgsql set search_path = public, pg_temp
as $$
declare
  v_raw    text := upper(regexp_replace(coalesce(p_code, ''), '[^0-9A-Za-z]', '', 'g'));
  v_cp     checkpoints%rowtype;
  v_main   boolean;
  v_day    int := fair_day();
  v_days   int := (select days from settings);
  v_today  date := (now() at time zone 'Africa/Abidjan')::date;
  v_code   text;
  v_kind   text;       -- visitor | exhibitor
  v_result text;
  v_count  int;
  t        tickets%rowtype;
  m        team_members%rowtype;
  o        orders%rowtype;
  v_out    jsonb;
  v_passed boolean;
begin
  select * into v_cp from checkpoints where id = p_checkpoint and active;
  if not found then raise exception 'bad_checkpoint'; end if;
  v_main := v_cp.kind = 'main';

  -- billet SARA-XXXX-XXXX-XXXX ou code de badge (16 caractères base32)
  if v_raw ~ '^SARA[0-9A-F]{12}$' then
    v_code := 'SARA-' || substr(v_raw, 5, 4) || '-' || substr(v_raw, 9, 4) || '-' || substr(v_raw, 13, 4);
    select * into t from tickets where code = v_code;
    if found then v_kind := t.kind; end if;
  elsif v_raw ~ '^[A-HJ-NP-Z2-9]{16}$' then
    v_code := v_raw;
    select * into m from team_members where badge_code = v_code;
    if found then v_kind := 'exhibitor'; end if;
  end if;
  if v_kind is null then
    v_code := left(coalesce(v_code, v_raw), 40);
    insert into scans (checkpoint, account, ticket_code, result, manual) values (v_cp.id, p_account, v_code, 'unknown', p_manual);
    return json_build_object('result', 'unknown', 'tone', 'red', 'label', 'BILLET INCONNU', 'code', v_code,
      'checkpoint', json_build_object('id', v_cp.id, 'name', v_cp.name, 'kind', v_cp.kind));
  end if;
  -- un même code ne se décide qu'un scan à la fois (deux agents au même instant)
  perform pg_advisory_xact_lock(hashtext('scan:' || v_code));
  select * into o from orders where id = coalesce(m.order_id, t.order_id);

  if v_kind = 'visitor' then
    if o.status <> 'paid' then v_result := 'void';
    elsif v_day is not null and t.day < v_day then v_result := 'expired';
    elsif v_day is not null and t.day > v_day then v_result := 'not_yet';
    elsif v_main then
      update tickets set used_at = now(), used_by = p_account where code = v_code and used_at is null;
      get diagnostics v_count = row_count;
      v_result := case when v_count = 1 then 'ok' else 'used' end;
      select * into t from tickets where code = v_code;
    else
      v_result := case when t.used_at is not null then 'seen' else 'not_checked' end;
    end if;
  else
    -- badge : nominatif (team_members) ou ancien badge anonyme (tickets kind exhibitor) ; valable chaque jour du salon
    if o.status in ('withdrawn', 'expired', 'cancelled') then v_result := 'void';
    elsif m.id is not null and m.replaced_at is not null then v_result := 'replaced';
    elsif m.id is null and exists (select 1 from team_members x where x.order_id = o.id and x.replaced_at is null) then v_result := 'replaced';
    elsif v_day is not null and v_day > v_days then v_result := 'expired';
    elsif v_day is not null and v_day < 1 then v_result := 'not_yet';
    else
      v_passed := exists (select 1 from scans sc where sc.checkpoint = 'main' and sc.result = 'ok' and sc.cancelled_at is null
        and (sc.at at time zone 'Africa/Abidjan')::date = v_today
        and ((m.id is not null and sc.member_id = m.id) or (m.id is null and sc.ticket_code = v_code)));
      v_result := case when v_passed then 'seen' when v_main then 'ok' else 'not_checked' end;
    end if;
  end if;

  insert into scans (checkpoint, account, ticket_code, member_id, result, manual) values (v_cp.id, p_account, v_code, m.id, v_result, p_manual);

  v_out := jsonb_build_object(
    'result', v_result,
    'tone', case v_result when 'ok' then 'green' when 'seen' then 'orange' else 'red' end,
    'label', case v_result
      when 'ok' then case v_kind when 'visitor' then 'BILLET RECONNU' else 'BADGE RECONNU' end
      when 'seen' then 'DÉJÀ SCANNÉ'
      when 'used' then 'DÉJÀ UTILISÉ'
      when 'not_checked' then 'PAS ENCORE CONTRÔLÉ À L''ENTRÉE'
      when 'expired' then case v_kind when 'visitor' then 'BILLET EXPIRÉ' else 'BADGE EXPIRÉ' end
      when 'not_yet' then case v_kind when 'visitor' then 'PAS VALABLE AUJOURD''HUI' else 'PAS ENCORE VALABLE' end
      when 'void' then case v_kind when 'visitor' then 'BILLET ANNULÉ' else 'RÉSERVATION ANNULÉE' end
      when 'replaced' then 'BADGE DÉSACTIVÉ' end,
    'kind', v_kind, 'code', v_code, 'today', v_day,
    'checkpoint', jsonb_build_object('id', v_cp.id, 'name', v_cp.name, 'kind', v_cp.kind),
    'order', scan_order(o.id)::jsonb,
    'passages', passages(v_code, m.id)::jsonb);
  if t.code is not null then
    v_out := v_out || jsonb_build_object('ticket', jsonb_build_object('type', t.type, 'day', t.day, 'seq', t.seq,
      'count', (select count(*) from tickets x where x.order_id = t.order_id and x.kind = t.kind)));
    if t.used_at is not null then
      v_out := v_out || jsonb_build_object('usedAt', t.used_at, 'usedBy', (select name from accounts where id = t.used_by));
    end if;
  end if;
  if m.id is not null then
    v_out := v_out || jsonb_build_object('member', jsonb_build_object('id', m.id, 'first', m.first_name, 'last', m.last_name, 'phone', m.phone, 'role', m.role));
  end if;
  return v_out::json;
end $$;

/** Annule le dernier passage accepté aujourd'hui à l'entrée principale (superadmin). Rien n'est effacé. */
create function public.scan_cancel(p_code text, p_account text) returns boolean
language plpgsql set search_path = public, pg_temp
as $$
declare
  v_raw  text := upper(regexp_replace(coalesce(p_code, ''), '[^0-9A-Za-z]', '', 'g'));
  v_code text := case when v_raw ~ '^SARA[0-9A-F]{12}$' then 'SARA-' || substr(v_raw, 5, 4) || '-' || substr(v_raw, 9, 4) || '-' || substr(v_raw, 13, 4) else v_raw end;
  v_scan scans%rowtype;
begin
  select * into v_scan from scans
  where ticket_code = v_code and checkpoint = 'main' and result = 'ok' and cancelled_at is null
    and (at at time zone 'Africa/Abidjan')::date = (now() at time zone 'Africa/Abidjan')::date
  order by at desc, id desc limit 1 for update;
  if not found then return false; end if;
  update scans set cancelled_at = now() where id = v_scan.id;
  insert into scans (checkpoint, account, ticket_code, member_id, result) values ('main', p_account, v_code, v_scan.member_id, 'cancelled');
  update tickets set used_at = null, used_by = null where code = v_code;
  return true;
end $$;

/** Compteurs du jour : entrées à l'entrée principale (acceptées, non annulées) ; passages par espace. */
create or replace function public.scan_stats() returns json
language sql stable set search_path = public, pg_temp
as $$
  with today as (
    select sc.*, t.kind from scans sc left join tickets t on t.code = sc.ticket_code
    where (sc.at at time zone 'Africa/Abidjan')::date = (now() at time zone 'Africa/Abidjan')::date
  )
  select json_build_object(
    'today', (select count(*) from today where checkpoint = 'main' and result = 'ok' and cancelled_at is null),
    'visitors', (select count(*) from today where checkpoint = 'main' and result = 'ok' and cancelled_at is null and kind = 'visitor'),
    'exhibitors', (select count(*) from today where checkpoint = 'main' and result = 'ok' and cancelled_at is null and (member_id is not null or kind = 'exhibitor')),
    'spaces', coalesce((select json_object_agg(checkpoint, n) from (
      select x.checkpoint, count(*) n from today x join checkpoints c on c.id = x.checkpoint
      where c.kind = 'space' and x.result <> 'cancelled' group by x.checkpoint) s), '{}'))
$$;

/**
 * Parcours : billets et badges trouvés par code, n° de réservation, nom ou entreprise (20 au plus),
 * chacun avec tous ses passages.
 */
create function public.journey(p_query text) returns json
language sql stable set search_path = public, pg_temp
as $$
  with q as (select trim(coalesce(p_query, '')) s,
                    upper(regexp_replace(coalesce(p_query, ''), '[^0-9A-Za-z]', '', 'g')) raw),
  found as (
    select 'visitor' kind, t.code, null::uuid member, trim(o.first_name || ' ' || o.last_name) holder, o.code "order", o.status, o.created_at, t.seq
    from tickets t join orders o on o.id = t.order_id, q
    where length(q.s) >= 2 and (replace(t.code, '-', '') = q.raw or o.code ilike '%' || q.s || '%'
      or (o.first_name || ' ' || o.last_name || ' ' || coalesce(o.company, '')) ilike '%' || q.s || '%')
    union all
    select 'exhibitor', m.badge_code, m.id, trim(m.first_name || ' ' || m.last_name) || ' · ' || o.company, o.code, o.status, o.created_at, 0
    from team_members m join orders o on o.id = m.order_id, q
    where length(q.s) >= 2 and (m.badge_code = q.raw or o.code ilike '%' || q.s || '%'
      or (m.first_name || ' ' || m.last_name || ' ' || coalesce(o.company, '')) ilike '%' || q.s || '%')
  )
  select coalesce(json_agg(json_build_object('kind', f.kind, 'code', f.code, 'holder', f.holder, 'order', f."order", 'status', f.status,
    'passages', passages(f.code, f.member)) order by f.created_at desc, f.seq), '[]')
  from (select * from found order by created_at desc, seq limit 20) f
$$;

drop function public.scan_ticket(text, text);
drop function public.unscan_ticket(text);

revoke all on function public.fair_day(), public.passages(text, uuid), public.scan_order(uuid),
  public.scan(text, text, text, boolean), public.scan_cancel(text, text), public.scan_stats(), public.journey(text)
  from public, anon, authenticated;
grant execute on function public.scan(text, text, text, boolean), public.scan_cancel(text, text), public.scan_stats(), public.journey(text)
  to service_role;
