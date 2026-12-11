-- Billetterie SARA : emplacements, blocages de 10 minutes, commandes.
-- Le navigateur n'accède à aucune table. Il appelle seulement les fonctions listées à la fin.
-- Un emplacement est « pris » s'il a une commande payée, « en cours » s'il a un blocage non expiré :
-- rien à nettoyer quand un délai est dépassé.

create table public.settings (
  only_row boolean primary key default true check (only_row),
  demo     boolean not null default true,   -- true : les commandes se confirment sans paiement
  days     int     not null
);

create table public.ticket_types (
  id    text primary key,
  price int  not null check (price > 0)     -- FCFA
);

create table public.orders (
  id         uuid primary key,
  code       text not null unique,
  session_id uuid not null,
  first_name text not null,
  last_name  text not null,
  company    text not null default '',
  species    text not null default '',
  email      text not null,
  phone      text not null,
  amount     int  not null check (amount > 0),
  status     text not null default 'pending' check (status in ('pending', 'paid')),
  demo       boolean not null default false,
  created_at timestamptz not null default now(),
  paid_at    timestamptz
);

create table public.stands (
  id       text primary key,
  cat      text not null check (cat in ('exposant', 'resto', 'betail')),
  area     numeric not null,
  price    int  not null check (price > 0),
  blocked  boolean not null default false,  -- retiré de la vente par l'organisateur
  order_id uuid references public.orders (id) on delete set null  -- commande payée
);
create index stands_order_idx on public.stands (order_id);

create table public.holds (
  stand_id   text primary key references public.stands (id) on delete cascade,
  session_id uuid not null,
  expires_at timestamptz not null,
  extended   boolean not null default false
);
create index holds_session_idx on public.holds (session_id);

create table public.order_stands (
  order_id uuid not null references public.orders (id) on delete cascade,
  stand_id text not null references public.stands (id),
  price    int  not null,
  primary key (order_id, stand_id)
);
create index order_stands_stand_idx on public.order_stands (stand_id);

create table public.order_entries (
  order_id uuid not null references public.orders (id) on delete cascade,
  day      int  not null,
  type     text not null references public.ticket_types (id),
  qty      int  not null check (qty > 0),
  price    int  not null,                   -- prix d'une entrée
  primary key (order_id, day, type)
);
create index order_entries_type_idx on public.order_entries (type);

-- aucune politique : personne ne lit ni n'écrit directement depuis le navigateur
alter table public.settings      enable row level security;
alter table public.ticket_types  enable row level security;
alter table public.orders        enable row level security;
alter table public.stands        enable row level security;
alter table public.holds         enable row level security;
alter table public.order_stands  enable row level security;
alter table public.order_entries enable row level security;
revoke all on public.settings, public.ticket_types, public.orders, public.stands, public.holds, public.order_stands, public.order_entries
  from anon, authenticated;

-- ---------- fonctions internes ----------
-- Une seule écriture à la fois : deux acheteurs ne peuvent pas prendre le même emplacement.
-- Verrou global, suffisant pour 470 emplacements ; à affiner si les ventes d'entrées saturent.
create function public.booking_lock() returns void
language sql set search_path = public, pg_temp
as $$ select pg_advisory_xact_lock(2026) $$;

-- Blocages en cours d'un acheteur. On renvoie une durée : l'heure de son appareil peut être fausse.
create function public.hold_json(p_session uuid) returns json
language sql set search_path = public, pg_temp
as $$
  select json_build_object(
    'ids', coalesce(json_agg(stand_id order by stand_id), '[]'::json),
    'seconds', coalesce(floor(extract(epoch from min(expires_at) - now())), 0)::int,
    'extended', coalesce(bool_or(extended), false))
  from holds where session_id = p_session and expires_at > now()
$$;

-- Commande payée : les emplacements sont vendus. Sera appelée par le prestataire de paiement.
-- Rejouée deux fois, elle ne change rien.
create function public.confirm_order(p_order uuid) returns void
language plpgsql set search_path = public, pg_temp
as $$
declare o orders;
begin
  perform booking_lock();
  select * into o from orders where id = p_order;
  if o.id is null then raise exception 'order_not_found'; end if;
  if o.status = 'paid' then return; end if;
  if exists (
    select 1 from order_stands os join stands s on s.id = os.stand_id
    where os.order_id = p_order
      and (s.order_id is not null or not exists (
        select 1 from holds h where h.stand_id = s.id and h.session_id = o.session_id and h.expires_at > now()))
  ) then raise exception 'hold_expired'; end if;
  update stands set order_id = p_order where id in (select stand_id from order_stands where order_id = p_order);
  delete from holds where stand_id in (select stand_id from order_stands where order_id = p_order);
  update orders set status = 'paid', paid_at = now() where id = p_order;
end $$;

-- ---------- fonctions appelées par le site ----------
-- Les blocages de l'acheteur lui-même restent « libres » pour lui : il peut les reprendre après une coupure.
create function public.availability(p_session uuid) returns json
language sql stable security definer set search_path = public, pg_temp
as $$
  select json_build_object(
    'sold', coalesce((select json_agg(id) from stands where order_id is not null or blocked), '[]'::json),
    'held', coalesce((select json_agg(stand_id) from holds where expires_at > now() and session_id is distinct from p_session), '[]'::json))
$$;

create function public.my_hold(p_session uuid) returns json
language sql stable security definer set search_path = public, pg_temp
as $$ select hold_json(p_session) $$;

-- Garde des emplacements 10 minutes : tous ou aucun, 6 au plus par acheteur.
create function public.hold_stands(p_session uuid, p_ids text[]) returns json
language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  n   int := coalesce(cardinality(p_ids), 0);
  v_exp timestamptz := now() + interval '10 minutes';
begin
  if p_session is null or n = 0 then raise exception 'invalid_request'; end if;
  perform booking_lock();
  if n + (select count(*) from holds where session_id = p_session and expires_at > now() and stand_id <> all (p_ids)) > 6 then
    raise exception 'too_many_stands';
  end if;
  if n <> (
    select count(*) from stands s
    where s.id = any (p_ids) and s.order_id is null and not s.blocked
      and not exists (select 1 from holds h where h.stand_id = s.id and h.session_id <> p_session and h.expires_at > now())
  ) then raise exception 'stand_unavailable'; end if;
  insert into holds (stand_id, session_id, expires_at)
  select unnest(p_ids), p_session, v_exp
  on conflict (stand_id) do update set session_id = excluded.session_id;
  -- un nouvel emplacement remet le délai à 10 minutes pour toute la réservation
  update holds set expires_at = v_exp, extended = false
  where session_id = p_session and (expires_at > now() or stand_id = any (p_ids));
  return hold_json(p_session);
end $$;

create function public.release_stands(p_session uuid, p_ids text[]) returns json
language plpgsql security definer set search_path = public, pg_temp
as $$
begin
  perform booking_lock();
  delete from holds where session_id = p_session and stand_id = any (p_ids);
  return hold_json(p_session);
end $$;

-- « + 5 min », une seule fois.
create function public.extend_hold(p_session uuid) returns json
language plpgsql security definer set search_path = public, pg_temp
as $$
begin
  perform booking_lock();
  update holds set expires_at = expires_at + interval '5 minutes', extended = true
  where session_id = p_session and not extended and expires_at > now();
  return hold_json(p_session);
end $$;

-- Enregistre la commande, en attente de paiement. Les prix viennent de la base ; p_total est le montant
-- affiché à l'acheteur : s'il diffère, la commande est refusée plutôt que facturée à un autre prix.
-- p_order est choisi par le site : un second envoi après une coupure ne crée pas de doublon.
create function public.create_order(p_session uuid, p_order uuid, p_buyer jsonb, p_stands text[], p_entries jsonb, p_total int)
returns json
language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  o        orders;
  v_code   text;
  v_amount int;
  v_qty    int;
  v_bad    boolean;
  v_days   int := (select days from settings);
begin
  if p_session is null or p_order is null or p_stands is null or p_total is null
     or jsonb_typeof(p_entries) is distinct from 'array' then
    raise exception 'invalid_request';
  end if;
  perform booking_lock();
  select * into o from orders where id = p_order;
  if o.id is not null and o.session_id <> p_session then raise exception 'invalid_request'; end if;
  if o.status = 'paid' then return json_build_object('code', o.code); end if;
  delete from orders where id = p_order;

  -- acheteur
  o.first_name := left(trim(coalesce(p_buyer ->> 'first', '')), 50);
  o.last_name  := left(trim(coalesce(p_buyer ->> 'last', '')), 50);
  o.company    := left(trim(coalesce(p_buyer ->> 'company', '')), 80);
  o.species    := left(trim(coalesce(p_buyer ->> 'species', '')), 40);
  o.email      := left(lower(trim(coalesce(p_buyer ->> 'email', ''))), 120);
  o.phone      := left(trim(coalesce(p_buyer ->> 'tel', '')), 20);
  if o.first_name = '' or o.last_name = ''
     or o.email !~ '^[^\s@]+@[^\s@]+\.[^\s@]{2,}$' or o.phone !~ '^\+\d{8,15}$'
     or (cardinality(p_stands) > 0 and o.company = '')
     or (o.species = '' and exists (select 1 from stands where id = any (p_stands) and cat = 'betail')) then
    raise exception 'invalid_buyer';
  end if;

  -- emplacements : tous encore gardés pour cet acheteur
  if cardinality(p_stands) <> (
    select count(*) from holds where stand_id = any (p_stands) and session_id = p_session and expires_at > now()
  ) then raise exception 'hold_expired'; end if;

  -- entrées
  select coalesce(sum(e.qty), 0), coalesce(bool_or(t.id is null or e.qty is null or e.qty not between 1 and 20 or e.day is null or e.day not between 1 and v_days), false)
  into v_qty, v_bad
  from jsonb_to_recordset(p_entries) as e (day int, type text, qty int) left join ticket_types t on t.id = e.type;
  if v_bad or v_qty > 20 or (v_qty = 0 and cardinality(p_stands) = 0) then raise exception 'invalid_request'; end if;

  select coalesce((select sum(price) from stands where id = any (p_stands)), 0)
       + coalesce((select sum(e.qty * t.price) from jsonb_to_recordset(p_entries) as e (type text, qty int) join ticket_types t on t.id = e.type), 0)
  into v_amount;
  if v_amount <> p_total then raise exception 'price_changed'; end if;

  loop
    v_code := 'SARA-' || upper(substr(md5(gen_random_uuid()::text), 1, 8));
    exit when not exists (select 1 from orders where code = v_code);
  end loop;
  insert into orders (id, code, session_id, first_name, last_name, company, species, email, phone, amount)
  values (p_order, v_code, p_session, o.first_name, o.last_name, o.company, o.species, o.email, o.phone, v_amount);
  insert into order_stands select p_order, id, price from stands where id = any (p_stands);
  insert into order_entries (order_id, day, type, qty, price)
  select p_order, e.day, e.type, e.qty, t.price
  from jsonb_to_recordset(p_entries) as e (day int, type text, qty int) join ticket_types t on t.id = e.type;
  return json_build_object('code', v_code);
end $$;

-- Démonstration : confirme la commande sans paiement. Refusé dès que settings.demo vaut false.
create function public.pay_demo(p_session uuid, p_order uuid) returns json
language plpgsql security definer set search_path = public, pg_temp
as $$
declare v_code text;
begin
  if not (select demo from settings) then raise exception 'demo_disabled'; end if;
  select code into v_code from orders where id = p_order and session_id = p_session;
  if v_code is null then raise exception 'order_not_found'; end if;
  perform confirm_order(p_order);
  update orders set demo = true where id = p_order;
  return json_build_object('code', v_code);
end $$;

-- ---------- droits ----------
revoke all on function
  public.booking_lock(), public.hold_json(uuid), public.confirm_order(uuid), public.availability(uuid), public.my_hold(uuid),
  public.hold_stands(uuid, text[]), public.release_stands(uuid, text[]), public.extend_hold(uuid),
  public.create_order(uuid, uuid, jsonb, text[], jsonb, int), public.pay_demo(uuid, uuid)
  from public, anon, authenticated;
grant execute on function
  public.availability(uuid), public.my_hold(uuid), public.hold_stands(uuid, text[]), public.release_stands(uuid, text[]),
  public.extend_hold(uuid), public.create_order(uuid, uuid, jsonb, text[], jsonb, int), public.pay_demo(uuid, uuid)
  to anon;
grant execute on function public.confirm_order(uuid) to service_role;
