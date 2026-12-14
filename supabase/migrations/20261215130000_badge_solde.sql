-- Décision de l'organisateur : un badge exposant n'entre que si la réservation est soldée.
-- Réservation pas encore soldée (nouvelle, contactée, confirmée, acompte) : rouge « RÉSERVATION NON SOLDÉE ».
-- Même signature et mêmes droits que la version de 20261215100000_scan.sql.
create or replace function public.scan(p_code text, p_checkpoint text, p_account text, p_manual boolean) returns json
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
    elsif o.status <> 'paid' then v_result := 'unpaid';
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
      when 'replaced' then 'BADGE DÉSACTIVÉ'
      when 'unpaid' then 'RÉSERVATION NON SOLDÉE' end,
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
