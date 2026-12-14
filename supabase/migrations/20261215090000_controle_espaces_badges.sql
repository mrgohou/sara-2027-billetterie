-- Contrôle aux entrées et dans les espaces, badges nominatifs d'équipe exposant.
-- Données : postes de contrôle, passages, membres d'équipe, jeton d'équipe des réservations.
-- Toute la logique de contrôle (fonction scan) viendra dans une migration suivante de la même série.

-- ---------- postes de contrôle ----------
create table public.checkpoints (
  id       text primary key,
  name     text not null,
  kind     text not null check (kind in ('main', 'space')),
  active   boolean not null default true,
  position int  not null
);
alter table public.checkpoints enable row level security;
revoke all on public.checkpoints from anon, authenticated;
insert into public.checkpoints (id, name, kind, position) values
  ('main', 'Entrée principale', 'main', 1),
  ('hall', 'Hall International', 'space', 2),
  ('agro', 'Agrofournitures', 'space', 3),
  ('produits', 'Produits & Nature', 'space', 4),
  ('betail', 'Parc à bétail', 'space', 5),
  ('filiere', 'Filières élevage', 'space', 6),
  ('engins', 'Expo Engins', 'space', 7),
  ('village', 'SARA Village', 'space', 8),
  ('market', 'SARA Market', 'space', 9);

-- ---------- codes aléatoires ----------
-- Sans pgcrypto (sur Supabase l'extension vit dans un autre schéma) : gen_random_uuid() est tiré du générateur sécurisé de PostgreSQL.

/** Jeton secret de 64 caractères hexadécimaux, pour le lien du formulaire d'équipe. */
create function public.new_team_token() returns text
language sql volatile set search_path = public, pg_temp
as $$ select replace(gen_random_uuid()::text, '-', '') || replace(gen_random_uuid()::text, '-', '') $$;

/** Code de badge : 10 octets aléatoires (80 bits) écrits en base32 sur 16 caractères, sans I, O, 0 ni 1. */
create function public.badge_code() returns text
language plpgsql volatile set search_path = public, pg_temp
as $$
declare
  v_alpha text := 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  v_raw   bytea := decode(replace(gen_random_uuid()::text, '-', ''), 'hex');
  v_bits  text := '';
  v_out   text := '';
begin
  -- octets 0 à 5 et 9 à 12 : les octets 6 et 8 portent les bits fixes de la version de l'UUID
  for i in 0..5 loop v_bits := v_bits || get_byte(v_raw, i)::bit(8)::text; end loop;
  for i in 9..12 loop v_bits := v_bits || get_byte(v_raw, i)::bit(8)::text; end loop;
  for j in 0..15 loop v_out := v_out || substr(v_alpha, 1 + substr(v_bits, j * 5 + 1, 5)::bit(5)::int, 1); end loop;
  return v_out;
end $$;

-- ---------- réservations : jeton et badges supplémentaires ----------
alter table public.orders
  add column team_token   text unique,
  add column extra_badges int not null default 0 check (extra_badges >= 0),
  add column team_at      timestamptz;   -- validation de l'équipe par l'exposant
-- les réservations déjà enregistrées qui ont des stands reçoivent leur jeton une fois
update public.orders o set team_token = public.new_team_token()
where exists (select 1 from public.order_stands os where os.order_id = o.id);

-- ---------- membres d'équipe et passages ----------
create table public.team_members (
  id          uuid primary key default gen_random_uuid(),
  order_id    uuid not null references public.orders (id) on delete cascade,
  last_name   text not null,
  first_name  text not null,
  phone       text not null,
  role        text not null,
  photo       bytea not null,
  badge_code  text not null unique,
  created_at  timestamptz not null default now(),
  replaced_at timestamptz
);
create index team_members_order_idx on public.team_members (order_id);
alter table public.team_members enable row level security;
revoke all on public.team_members from anon, authenticated;

create table public.scans (
  id           bigserial primary key,
  at           timestamptz not null default now(),
  checkpoint   text not null references public.checkpoints (id),
  account      text references public.accounts (id) on delete set null,
  ticket_code  text,
  member_id    uuid references public.team_members (id) on delete cascade,
  result       text not null,
  manual       boolean not null default false,
  cancelled_at timestamptz
);
create index scans_ticket_idx on public.scans (ticket_code) where ticket_code is not null;
create index scans_member_idx on public.scans (member_id) where member_id is not null;
create index scans_at_idx on public.scans (at);
alter table public.scans enable row level security;
revoke all on public.scans from anon, authenticated;

/** Nombre de badges d'une réservation : selon la surface totale, plus les badges supplémentaires. 0 sans stand. */
create function public.team_quota(p_order uuid) returns int
language sql stable set search_path = public, pg_temp
as $$
  select case when exists (select 1 from order_stands where order_id = p_order)
    then exhibitor_badges((select sum(s.area) from order_stands os join stands s on s.id = os.stand_id where os.order_id = p_order))
         + coalesce((select extra_badges from orders where id = p_order), 0)
    else 0 end
$$;

/** Une réservation retirée (désistée, expirée, annulée) perd son équipe : les badges ne servent plus. */
create function public.clear_team() returns trigger
language plpgsql security definer set search_path = public, pg_temp
as $$
begin
  delete from team_members where order_id = new.id;
  return new;
end $$;
create trigger orders_clear_team after update of status on public.orders
  for each row when (new.status in ('withdrawn', 'expired', 'cancelled') and old.status is distinct from new.status)
  execute function public.clear_team();

-- ---------- mails : un nouveau type, l'envoi des badges ----------
alter table public.mails drop constraint mails_kind_check;
alter table public.mails add constraint mails_kind_check check (kind in ('booked', 'payment', 'paid', 'deposit', 'balance', 'withdrawn', 'badges'));

-- ---------- billets : plus de badge exposant anonyme ----------
-- Les badges exposant sont désormais nominatifs (team_members). Les codes déjà émis restent valides.
create or replace function public.issue_tickets(p_order uuid)
returns table (code text, kind text, type text, day int, seq int)
language plpgsql set search_path = public, pg_temp
as $$
declare
  o orders%rowtype;
  v_seq int := 0;
  r record;
begin
  select * into o from orders where id = p_order for update;
  if not found or o.status <> 'paid' then return; end if;
  if not exists (select 1 from tickets t where t.order_id = p_order) then
    for r in select e.day, e.type, e.qty from order_entries e where e.order_id = p_order order by e.day, e.type loop
      for i in 1..r.qty loop
        v_seq := v_seq + 1;
        insert into tickets (code, order_id, kind, type, day, seq) values (ticket_code(), p_order, 'visitor', r.type, r.day, v_seq);
      end loop;
    end loop;
  end if;
  return query select t.code, t.kind, t.type, t.day, t.seq from tickets t where t.order_id = p_order order by t.seq;
end $$;

-- ---------- commandes : jamais de mélange, jeton d'équipe ----------
create or replace function public.create_order(p_session uuid, p_order uuid, p_buyer jsonb, p_stands text[], p_entries jsonb, p_total int)
returns json
language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  o        orders;
  v_amount int;
  v_qty    int;
  v_bad    boolean;
  v_days   int := (select days from settings);
  v_mail   boolean := exists (select 1 from admin_settings where smtp is not null);
begin
  if p_session is null or p_order is null or p_stands is null or p_total is null
     or jsonb_typeof(p_entries) is distinct from 'array' then
    raise exception 'invalid_request';
  end if;
  -- une commande ne mélange plus stands et entrées visiteurs
  if cardinality(p_stands) > 0 and jsonb_array_length(p_entries) > 0 then raise exception 'mixed_order'; end if;
  perform booking_lock();
  select * into o from orders where id = p_order;
  if o.id is not null then
    if o.session_id <> p_session then raise exception 'invalid_request'; end if;
    return json_build_object('code', o.code, 'mail', v_mail);
  end if;

  o.first_name := left(trim(coalesce(p_buyer ->> 'first', '')), 50);
  o.last_name  := left(trim(coalesce(p_buyer ->> 'last', '')), 50);
  o.company    := left(trim(coalesce(p_buyer ->> 'company', '')), 80);
  o.species    := left(trim(coalesce(p_buyer ->> 'species', '')), 40);
  o.email      := left(lower(trim(coalesce(p_buyer ->> 'email', ''))), 120);
  o.phone      := left(trim(coalesce(p_buyer ->> 'tel', '')), 20);
  if o.first_name = '' or o.last_name = ''
     or o.email !~ '^[^\s@<>,;"]+@[^\s@<>,;"]+\.[^\s@<>,;"]{2,}$' or o.phone !~ '^\+\d{8,15}$'
     or (cardinality(p_stands) > 0 and o.company = '')
     or (o.species = '' and exists (select 1 from stands where id = any (p_stands) and cat = 'betail')) then
    raise exception 'invalid_buyer';
  end if;

  if cardinality(p_stands) <> (
    select count(*) from holds where stand_id = any (p_stands) and session_id = p_session and expires_at > now()
  ) then raise exception 'hold_expired'; end if;

  select coalesce(sum(e.qty), 0), coalesce(bool_or(t.id is null or e.qty is null or e.qty not between 1 and 20 or e.day is null or e.day not between 1 and v_days), false)
  into v_qty, v_bad
  from jsonb_to_recordset(p_entries) as e (day int, type text, qty int) left join ticket_types t on t.id = e.type;
  if v_bad or v_qty > 20 or (v_qty = 0 and cardinality(p_stands) = 0) then raise exception 'invalid_request'; end if;

  select coalesce((select sum(price) from stands where id = any (p_stands)), 0)
       + coalesce((select sum(e.qty * t.price) from jsonb_to_recordset(p_entries) as e (type text, qty int) join ticket_types t on t.id = e.type), 0)
  into v_amount;
  if v_amount <> p_total then raise exception 'price_changed'; end if;

  loop
    o.code := 'SARA-' || upper(substr(md5(gen_random_uuid()::text), 1, 8));
    exit when not exists (select 1 from orders where code = o.code);
  end loop;
  insert into orders (id, code, session_id, first_name, last_name, company, species, email, phone, amount)
  values (p_order, o.code, p_session, o.first_name, o.last_name, o.company, o.species, o.email, o.phone, v_amount);
  insert into order_stands select p_order, id, price from stands where id = any (p_stands);
  insert into order_entries (order_id, day, type, qty, price)
  select p_order, e.day, e.type, e.qty, t.price
  from jsonb_to_recordset(p_entries) as e (day int, type text, qty int) join ticket_types t on t.id = e.type;
  if cardinality(p_stands) > 0 then
    update stands set order_id = p_order where id = any (p_stands);
    delete from holds where stand_id = any (p_stands);
    update orders set release_at = now() + interval '7 days', team_token = new_team_token() where id = p_order;
    perform queue_mails(p_order, 'booked', null);
    perform notify(p_order, 'booked', null);
  end if;
  return json_build_object('code', o.code, 'mail', v_mail);
end $$;

create or replace function public.direct_sale(p_order uuid, p_buyer jsonb, p_stands text[], p_paid boolean, p_account text) returns text
language plpgsql set search_path = public, pg_temp
as $$
declare
  v_code  text;
  v_email text := left(lower(trim(coalesce(p_buyer ->> 'email', ''))), 120);
  v_phone text := left(trim(coalesce(p_buyer ->> 'tel', '')), 20);
begin
  perform booking_lock();
  if coalesce(cardinality(p_stands), 0) = 0 or trim(coalesce(p_buyer ->> 'company', '')) = ''
     or trim(coalesce(p_buyer ->> 'last', '')) = '' or v_email !~ '^[^\s@<>,;"]+@[^\s@<>,;"]+\.[^\s@<>,;"]{2,}$' or v_phone !~ '^\+\d{8,15}$' then
    raise exception 'invalid_buyer';
  end if;
  if cardinality(p_stands) <> (
    select count(*) from stands s where s.id = any (p_stands) and s.order_id is null and not s.blocked
      and not exists (select 1 from holds h where h.stand_id = s.id and h.expires_at > now())
  ) then raise exception 'stand_unavailable'; end if;
  loop
    v_code := 'SARA-' || upper(substr(md5(gen_random_uuid()::text), 1, 8));
    exit when not exists (select 1 from orders where code = v_code);
  end loop;
  insert into orders (id, code, session_id, first_name, last_name, company, species, email, phone, amount, status, channel, created_by, release_at)
  values (p_order, v_code, gen_random_uuid(), left(trim(coalesce(p_buyer ->> 'first', '')), 50), left(trim(p_buyer ->> 'last'), 50),
    left(trim(p_buyer ->> 'company'), 80), left(trim(coalesce(p_buyer ->> 'species', '')), 40), v_email, v_phone,
    (select sum(price) from stands where id = any (p_stands)), 'new', 'direct', p_account, now() + interval '7 days');
  update orders set team_token = new_team_token() where id = p_order;
  insert into order_stands select p_order, id, price from stands where id = any (p_stands);
  update stands set order_id = p_order where id = any (p_stands);
  insert into order_events (order_id, account, action) values (p_order, p_account, 'direct');
  perform queue_mails(p_order, 'booked', null);
  perform notify(p_order, 'booked', null);
  if p_paid then
    perform add_payment(p_order, (select amount from orders where id = p_order), 'autre', now(), p_account);
  else
    perform set_order_status(p_order, 'confirmed', p_account);
  end if;
  return v_code;
end $$;

-- ---------- droits ----------
revoke all on function public.new_team_token(), public.badge_code(), public.team_quota(uuid), public.clear_team()
  from public, anon, authenticated;
grant execute on function public.new_team_token(), public.badge_code(), public.team_quota(uuid) to service_role;
