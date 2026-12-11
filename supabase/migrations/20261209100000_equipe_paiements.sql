-- Équipe : un superadmin et des commerciaux, chacun responsable d'emplacements choisis par le superadmin.
-- Paiement des entrées visiteurs en ligne, lien de paiement pour les exposants confirmés, ventes directes (hors ventes).

-- ---------- espaces d'exposition ----------
alter table public.stands drop constraint stands_cat_check;
alter table public.stands
  add constraint stands_cat_check check (cat in ('exposant', 'resto', 'betail', 'engins')),
  add column sector text not null default '';      -- espace : hall, agro, produits, betail, filiere, engins, village, market

-- ---------- équipe ----------
create table public.accounts (
  id              text primary key,               -- identifiant de connexion
  name            text not null,
  role            text not null check (role in ('super', 'user')),
  password        text not null,                  -- empreinte scrypt
  temporary       boolean not null default true,  -- mot de passe provisoire : à changer à la connexion
  reset_requested boolean not null default false, -- le commercial a demandé un nouveau mot de passe
  active          boolean not null default true,
  created_at      timestamptz not null default now()
);
alter table public.accounts enable row level security;
revoke all on public.accounts from anon, authenticated;

alter table public.stands add column assigned_to text references public.accounts (id) on delete set null;
create index stands_assigned_idx on public.stands (assigned_to);

-- ---------- réservations ----------
alter table public.orders drop constraint orders_status_check;
alter table public.orders
  add constraint orders_status_check check (status in ('new', 'contacted', 'confirmed', 'paid', 'cancelled')),
  add column channel         text not null default 'site' check (channel in ('site', 'direct')), -- direct : hors vente
  add column paid_at         timestamptz,
  add column pay_method      text not null default '',   -- orange, wave, mtn, moov, card, pispi, virement, cheque
  add column pay_token       text unique,                -- lien de paiement envoyé à l'exposant
  add column pay_declared_at timestamptz,                -- l'exposant a indiqué son moyen de paiement
  add column created_by      text references public.accounts (id) on delete set null;

-- qui a fait quoi : sert aux performances de l'équipe
create table public.order_events (
  id       bigint generated always as identity primary key,
  order_id uuid not null references public.orders (id) on delete cascade,
  account  text references public.accounts (id) on delete set null,
  action   text not null,
  at       timestamptz not null default now()
);
create index order_events_order_idx on public.order_events (order_id);
create index order_events_account_idx on public.order_events (account);
alter table public.order_events enable row level security;
revoke all on public.order_events from anon, authenticated;

alter table public.mails drop constraint mails_kind_check;
alter table public.mails add constraint mails_kind_check check (kind in ('client', 'admin', 'payment', 'paid'));

-- l'ancien mot de passe unique est remplacé par les comptes de l'équipe
alter table public.admin_settings
  alter column password set default '',
  alter column email set default '',
  add column payment jsonb not null default '{}';   -- { bank: { name, holder, iban, bic }, pispi: { qr, alias } }
insert into public.admin_settings (email, password) values ('', '') on conflict (only_row) do nothing;

-- ---------- appelées par le site ----------
-- Comme avant, sauf : une commande d'entrées seules attend son paiement, sans mail ni appel de l'équipe.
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
    insert into mails (order_id, kind) values (p_order, 'client'), (p_order, 'admin');
  end if;
  return json_build_object('code', o.code, 'mail', v_mail);
end $$;

-- Paiement des entrées. Appelée au retour du prestataire de paiement ; en attendant son branchement,
-- le site l'appelle directement (mode test : aucun montant n'est débité). Rejouée, elle ne change rien.
create function public.pay_entries(p_session uuid, p_order uuid, p_method text) returns json
language plpgsql security definer set search_path = public, pg_temp
as $$
declare o orders;
begin
  if p_method is null or p_method not in ('orange', 'wave', 'mtn', 'moov', 'card') then raise exception 'invalid_request'; end if;
  perform booking_lock();
  select * into o from orders where id = p_order and session_id = p_session;
  if o.id is null then raise exception 'order_not_found'; end if;
  if exists (select 1 from order_stands where order_id = p_order) then raise exception 'invalid_request'; end if;
  if o.status <> 'paid' then
    update orders set status = 'paid', paid_at = now(), pay_method = p_method where id = p_order;
    insert into mails (order_id, kind) values (p_order, 'paid');
  end if;
  return json_build_object('code', o.code, 'mail', exists (select 1 from admin_settings where smtp is not null));
end $$;

-- Page du lien de paiement envoyé à l'exposant : sa réservation et les moyens de payer.
create function public.payment_info(p_token text) returns json
language sql stable security definer set search_path = public, pg_temp
as $$
  select json_build_object(
    'code', o.code, 'first', o.first_name, 'last', o.last_name, 'company', o.company, 'amount', o.amount,
    'status', o.status, 'method', o.pay_method, 'declared', o.pay_declared_at,
    'stands', coalesce((select json_agg(json_build_object('id', s.id, 'cat', s.cat, 'area', s.area, 'sector', s.sector, 'price', os.price) order by s.id)
      from order_stands os join stands s on s.id = os.stand_id where os.order_id = o.id), '[]'),
    'payment', (select payment from admin_settings))
  from orders o
  where p_token is not null and length(p_token) >= 32 and o.pay_token = p_token and o.status in ('confirmed', 'paid')
$$;

-- L'exposant indique comment il paie. Le commercial marque la réservation « payée » à réception des fonds.
create function public.declare_payment(p_token text, p_method text) returns json
language plpgsql security definer set search_path = public, pg_temp
as $$
declare o orders;
begin
  if p_method is null or p_method not in ('pispi', 'virement', 'cheque') then raise exception 'invalid_request'; end if;
  select * into o from orders where p_token is not null and length(p_token) >= 32 and pay_token = p_token and status in ('confirmed', 'paid');
  if o.id is null then raise exception 'order_not_found'; end if;
  if o.status = 'confirmed' then
    update orders set pay_method = p_method, pay_declared_at = now() where id = o.id;
    insert into order_events (order_id, account, action) values (o.id, null, 'declared:' || p_method);
  end if;
  return payment_info(p_token);
end $$;

-- ---------- appelées par l'espace admin ----------
-- Changement d'état, noté au nom de son auteur. « Confirmé » crée le lien de paiement et l'envoie à l'exposant.
drop function public.set_order_status(uuid, text);
create function public.set_order_status(p_order uuid, p_status text, p_account text) returns void
language plpgsql set search_path = public, pg_temp
as $$
declare o orders;
begin
  perform booking_lock();
  select * into o from orders where id = p_order;
  if o.id is null then raise exception 'order_not_found'; end if;
  if o.status = p_status then return; end if;
  if p_status = 'cancelled' then
    update stands set order_id = null where order_id = p_order;
  elsif o.status = 'cancelled' then
    if exists (
      select 1 from order_stands os join stands s on s.id = os.stand_id
      where os.order_id = p_order and (s.order_id is not null or s.blocked
        or exists (select 1 from holds h where h.stand_id = s.id and h.expires_at > now()))
    ) then raise exception 'stand_unavailable'; end if;
    update stands set order_id = p_order where id in (select stand_id from order_stands where order_id = p_order);
  end if;
  update orders set status = p_status,
    paid_at = case when p_status = 'paid' then coalesce(paid_at, now()) when status = 'paid' then null else paid_at end
  where id = p_order;
  if p_status = 'confirmed' and exists (select 1 from order_stands where order_id = p_order) then
    if o.pay_token is null then
      update orders set pay_token = md5(gen_random_uuid()::text) || md5(gen_random_uuid()::text) where id = p_order;
    end if;
    if not exists (select 1 from mails where order_id = p_order and kind = 'payment') then
      insert into mails (order_id, kind) values (p_order, 'payment');
    end if;
  end if;
  insert into order_events (order_id, account, action) values (p_order, p_account, p_status);
end $$;

-- Vente directe par le superadmin (hors vente) : emplacements libres, client saisi à la main.
create function public.direct_sale(p_order uuid, p_buyer jsonb, p_stands text[], p_paid boolean, p_account text) returns text
language plpgsql set search_path = public, pg_temp
as $$
declare
  v_code text;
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
  insert into orders (id, code, session_id, first_name, last_name, company, species, email, phone, amount, status, channel, created_by)
  values (p_order, v_code, gen_random_uuid(), left(trim(coalesce(p_buyer ->> 'first', '')), 50), left(trim(p_buyer ->> 'last'), 50),
    left(trim(p_buyer ->> 'company'), 80), left(trim(coalesce(p_buyer ->> 'species', '')), 40), v_email, v_phone,
    (select sum(price) from stands where id = any (p_stands)), 'new', 'direct', p_account);
  insert into order_stands select p_order, id, price from stands where id = any (p_stands);
  update stands set order_id = p_order where id = any (p_stands);
  insert into order_events (order_id, account, action) values (p_order, p_account, 'direct');
  perform set_order_status(p_order, case when p_paid then 'paid' else 'confirmed' end, p_account);
  -- payé sur place : on envoie quand même le lien, qui affiche la réservation réglée
  if p_paid then
    update orders set pay_token = md5(gen_random_uuid()::text) || md5(gen_random_uuid()::text) where id = p_order and pay_token is null;
  end if;
  return v_code;
end $$;

-- ---------- droits ----------
revoke all on function
  public.pay_entries(uuid, uuid, text), public.payment_info(text), public.declare_payment(text, text),
  public.set_order_status(uuid, text, text), public.direct_sale(uuid, jsonb, text[], boolean, text)
  from public, anon, authenticated;
grant execute on function public.pay_entries(uuid, uuid, text), public.payment_info(text), public.declare_payment(text, text) to anon;
grant execute on function public.set_order_status(uuid, text, text), public.direct_sale(uuid, jsonb, text[], boolean, text) to service_role;
