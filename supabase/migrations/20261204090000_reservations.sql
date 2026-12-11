-- Réserver sans payer : la demande arrive à l'administrateur, qui recontacte le client.
-- Les tarifs et les dates se règlent dans l'espace admin. Les mails partent d'une file d'attente.

drop function public.pay_demo(uuid, uuid);
drop function public.confirm_order(uuid);

alter table public.orders drop constraint orders_status_check;
update public.orders set status = case status when 'paid' then 'new' else 'cancelled' end;
alter table public.orders
  drop column demo,
  drop column paid_at,
  alter column status set default 'new',
  add constraint orders_status_check check (status in ('new', 'contacted', 'confirmed', 'cancelled')),
  add column note text not null default '';

alter table public.settings
  drop column demo,
  add column start_date  date,
  add column provisional boolean not null default true;   -- tarifs annoncés comme provisoires

create table public.rates (
  cat  text primary key,
  rate int not null check (rate > 0 and rate % 100 = 0)   -- FCFA par m²
);

create table public.admin_settings (
  only_row boolean primary key default true check (only_row),
  email    text not null,                   -- reçoit les réservations
  password text not null,                   -- empreinte scrypt
  smtp     jsonb                            -- { host, port, user, pass, from }
);

create table public.mails (
  id         bigint generated always as identity primary key,
  order_id   uuid not null references public.orders (id) on delete cascade,
  kind       text not null check (kind in ('client', 'admin')),
  attempts   int  not null default 0,
  error      text not null default '',
  created_at timestamptz not null default now(),
  sent_at    timestamptz
);
create index mails_order_idx on public.mails (order_id);

alter table public.rates          enable row level security;
alter table public.admin_settings enable row level security;
alter table public.mails          enable row level security;
revoke all on public.rates, public.admin_settings, public.mails from anon, authenticated;

-- ---------- appelées par le site ----------
create function public.catalog() returns json
language sql stable security definer set search_path = public, pg_temp
as $$
  select json_build_object(
    'rates', (select json_object_agg(cat, rate) from rates),
    'tickets', (select json_object_agg(id, price) from ticket_types),
    'startDate', start_date,
    'provisional', provisional)
  from settings
$$;

-- Enregistre la réservation : les emplacements gardés sont attribués et les deux mails mis en attente.
-- Les prix viennent de la base ; p_total est le montant affiché au client : s'il diffère, la demande est refusée.
-- p_order est choisi par le site : un second envoi après une coupure ne crée pas de doublon.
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
  perform booking_lock();
  select * into o from orders where id = p_order;
  if o.id is not null then
    if o.session_id <> p_session then raise exception 'invalid_request'; end if;
    return json_build_object('code', o.code, 'mail', v_mail);
  end if;

  -- client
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

  -- emplacements : tous encore gardés pour ce client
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
    o.code := 'SARA-' || upper(substr(md5(gen_random_uuid()::text), 1, 8));
    exit when not exists (select 1 from orders where code = o.code);
  end loop;
  insert into orders (id, code, session_id, first_name, last_name, company, species, email, phone, amount)
  values (p_order, o.code, p_session, o.first_name, o.last_name, o.company, o.species, o.email, o.phone, v_amount);
  insert into order_stands select p_order, id, price from stands where id = any (p_stands);
  insert into order_entries (order_id, day, type, qty, price)
  select p_order, e.day, e.type, e.qty, t.price
  from jsonb_to_recordset(p_entries) as e (day int, type text, qty int) join ticket_types t on t.id = e.type;
  update stands set order_id = p_order where id = any (p_stands);
  delete from holds where stand_id = any (p_stands);
  insert into mails (order_id, kind) values (p_order, 'client'), (p_order, 'admin');
  return json_build_object('code', o.code, 'mail', v_mail);
end $$;

-- ---------- appelées par l'espace admin ----------
-- Annuler libère les emplacements. Rétablir les reprend, s'ils sont encore libres.
create function public.set_order_status(p_order uuid, p_status text) returns void
language plpgsql set search_path = public, pg_temp
as $$
declare v_old text;
begin
  perform booking_lock();
  select status into v_old from orders where id = p_order;
  if v_old is null then raise exception 'order_not_found'; end if;
  if p_status = 'cancelled' then
    update stands set order_id = null where order_id = p_order;
  elsif v_old = 'cancelled' then
    if exists (
      select 1 from order_stands os join stands s on s.id = os.stand_id
      where os.order_id = p_order and (s.order_id is not null or s.blocked
        or exists (select 1 from holds h where h.stand_id = s.id and h.expires_at > now()))
    ) then raise exception 'stand_unavailable'; end if;
    update stands set order_id = p_order where id in (select stand_id from order_stands where order_id = p_order);
  end if;
  update orders set status = p_status where id = p_order;
end $$;

-- Retire un emplacement de la vente, ou l'y remet. Un emplacement déjà réservé ne change pas.
create function public.block_stand(p_id text, p_blocked boolean) returns void
language plpgsql set search_path = public, pg_temp
as $$
begin
  perform booking_lock();
  update stands set blocked = p_blocked
  where id = p_id and order_id is null
    and not exists (select 1 from holds h where h.stand_id = p_id and h.expires_at > now());
  if not found then raise exception 'stand_unavailable'; end if;
end $$;

create function public.set_catalog(p_rates jsonb, p_tickets jsonb, p_start date, p_provisional boolean) returns void
language plpgsql set search_path = public, pg_temp
as $$
begin
  perform booking_lock();
  update rates r set rate = (p_rates ->> r.cat)::int where p_rates ? r.cat;
  update ticket_types t set price = (p_tickets ->> t.id)::int where p_tickets ? t.id;
  update stands s set price = round(s.area * r.rate) from rates r where r.cat = s.cat;
  update settings set start_date = p_start, provisional = p_provisional;
end $$;

-- ---------- droits ----------
revoke all on function
  public.catalog(), public.set_order_status(uuid, text), public.block_stand(text, boolean), public.set_catalog(jsonb, jsonb, date, boolean)
  from public, anon, authenticated;
grant execute on function public.catalog() to anon;
grant execute on function
  public.set_order_status(uuid, text), public.block_stand(text, boolean), public.set_catalog(jsonb, jsonb, date, boolean)
  to service_role;
