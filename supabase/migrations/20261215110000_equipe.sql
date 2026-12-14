-- Formulaire d'équipe exposant : lecture et enregistrement de l'équipe d'une réservation, par son jeton secret.
-- Un membre inchangé garde son badge ; un membre modifié ou retiré voit son badge désactivé (replaced_at),
-- un nouveau badge est émis pour la nouvelle version.

/** Le formulaire est ouvert tant que la réservation vit et que le salon n'est pas fini. */
create function public.team_open(p_status text) returns boolean
language sql stable set search_path = public, pg_temp
as $$
  select p_status not in ('withdrawn', 'expired', 'cancelled')
     and coalesce(fair_day() <= (select days from settings), true)
$$;

/** Ce que voit l'exposant : réservation, nombre de badges, équipe active (photos en base64). */
create function public.team_info(p_token text) returns json
language sql stable set search_path = public, pg_temp
as $$
  select json_build_object(
    'order', json_build_object('code', o.code, 'status', o.status, 'company', o.company, 'first', o.first_name, 'last', o.last_name,
      'email', o.email, 'phone', o.phone,
      'stands', coalesce((select json_agg(json_build_object('id', s.id, 'sector', s.sector, 'area', s.area) order by s.id)
        from order_stands os join stands s on s.id = os.stand_id where os.order_id = o.id), '[]')),
    'quota', team_quota(o.id),
    'members', coalesce((select json_agg(json_build_object('id', m.id, 'last', m.last_name, 'first', m.first_name, 'phone', m.phone,
        'role', m.role, 'photo', translate(encode(m.photo, 'base64'), E'\n', ''),
        'badgeSent', exists (select 1 from mails x where x.order_id = o.id and x.kind = 'badges' and x.sent_at >= m.created_at))
        order by m.created_at, m.last_name)
      from team_members m where m.order_id = o.id and m.replaced_at is null), '[]'),
    'teamAt', o.team_at,
    'open', team_open(o.status))
  from orders o where o.team_token = p_token
$$;

/**
 * Enregistre l'équipe. `p_members` : [{ id?, last, first, phone, role, photo (base64 d'un JPEG) }].
 * `p_validate` : l'exposant valide son équipe ; si la réservation est soldée, ses badges lui sont envoyés.
 */
create function public.team_save(p_token text, p_members jsonb, p_validate boolean) returns json
language plpgsql set search_path = public, pg_temp
as $$
declare
  o      orders%rowtype;
  x      jsonb;
  v_keep uuid[] := '{}';
  v_old  team_members%rowtype;
  v_n    int := jsonb_array_length(coalesce(p_members, '[]'));
begin
  select * into o from orders where team_token = p_token for update;
  if not found or p_token is null then raise exception 'team_not_found'; end if;
  if not team_open(o.status) then raise exception 'team_closed'; end if;
  if jsonb_typeof(p_members) is distinct from 'array' then raise exception 'bad_member'; end if;
  if v_n > team_quota(o.id) then raise exception 'too_many_members'; end if;
  if p_validate and v_n = 0 then raise exception 'empty_team'; end if;
  for x in select * from jsonb_array_elements(p_members) loop
    if trim(coalesce(x ->> 'last', '')) = '' or trim(coalesce(x ->> 'first', '')) = '' or trim(coalesce(x ->> 'role', '')) = ''
       or coalesce(x ->> 'phone', '') !~ '^\+\d{8,15}$' or coalesce(x ->> 'photo', '') = '' then
      raise exception 'bad_member';
    end if;
  end loop;

  for x in select * from jsonb_array_elements(p_members) loop
    v_old := null;
    select * into v_old from team_members m
    where m.id::text = x ->> 'id' and m.order_id = o.id and m.replaced_at is null and not (m.id = any (v_keep));
    if v_old.id is not null and v_old.last_name = left(trim(x ->> 'last'), 50) and v_old.first_name = left(trim(x ->> 'first'), 50)
       and v_old.phone = x ->> 'phone' and v_old.role = left(trim(x ->> 'role'), 60) and v_old.photo = decode(x ->> 'photo', 'base64') then
      v_keep := v_keep || v_old.id;   -- inchangé : garde son badge
    else
      insert into team_members (order_id, last_name, first_name, phone, role, photo, badge_code)
      values (o.id, left(trim(x ->> 'last'), 50), left(trim(x ->> 'first'), 50), x ->> 'phone', left(trim(x ->> 'role'), 60),
        decode(x ->> 'photo', 'base64'), badge_code())
      returning id into v_old.id;
      v_keep := v_keep || v_old.id;
    end if;
  end loop;
  -- modifiés ou retirés : leur ancien badge ne sert plus
  update team_members set replaced_at = now() where order_id = o.id and replaced_at is null and not (id = any (v_keep));

  if p_validate then
    update orders set team_at = now() where id = o.id;
    if o.status = 'paid' then insert into mails (order_id, kind, recipient) values (o.id, 'badges', 'client'); end if;
  end if;
  return team_info(p_token);
end $$;

revoke all on function public.team_open(text), public.team_info(text), public.team_save(text, jsonb, boolean) from public, anon, authenticated;
grant execute on function public.team_info(text), public.team_save(text, jsonb, boolean) to service_role;
