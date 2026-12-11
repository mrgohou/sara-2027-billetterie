-- Suivi commercial des réservations d'emplacements :
-- - chaque commercial a un e-mail et un téléphone, donnés aux clients et utilisés pour ses alertes ;
-- - paiements enregistrés un par un : acompte (reste à solder) puis solde ;
-- - délai de déblocage : 7 jours après la réservation, sans acompte ni solde, les emplacements sont remis en vente ;
-- - désistement : emplacements remis en vente, remboursement à suivre si le client avait déjà payé ;
-- - alertes dans l'espace admin et mails au client, au commercial et au superadmin à chaque étape.

-- ---------- équipe ----------
alter table public.accounts
  add column email text not null default '',
  add column phone text not null default '';

-- ---------- paiements ----------
create table public.payments (
  id         bigint generated always as identity primary key,
  order_id   uuid not null references public.orders (id) on delete cascade,
  amount     int not null check (amount > 0),
  method     text not null check (method in ('orange', 'wave', 'mtn', 'moov', 'card', 'pispi', 'virement', 'cheque', 'especes', 'autre')),
  paid_at    timestamptz not null,             -- date et heure du paiement, indiquées par le commercial
  account    text references public.accounts (id) on delete set null,
  created_at timestamptz not null default now()
);
create index payments_order_idx on public.payments (order_id);
alter table public.payments enable row level security;
revoke all on public.payments from anon, authenticated;

-- ---------- états ----------
-- new : à contacter · contacted · confirmed · deposit : acompte · paid : soldé
-- withdrawn : désisté · expired : délai de déblocage dépassé · cancelled : annulé
alter table public.orders drop constraint orders_status_check;
alter table public.orders
  add constraint orders_status_check check (status in ('new', 'contacted', 'confirmed', 'deposit', 'paid', 'withdrawn', 'expired', 'cancelled')),
  add column release_at timestamptz,                                    -- délai de déblocage ; vide : arrêté
  add column refund     text check (refund in ('pending', 'done')),     -- procédure de remboursement
  add column refund_at  timestamptz;
create index orders_release_idx on public.orders (release_at) where release_at is not null;

-- paiements déjà notés : un seul, du montant total
insert into public.payments (order_id, amount, method, paid_at)
select id, amount, case when pay_method in ('orange', 'wave', 'mtn', 'moov', 'card', 'pispi', 'virement', 'cheque') then pay_method else 'autre' end, coalesce(paid_at, created_at)
from public.orders where status = 'paid' and amount > 0;
-- réservations en cours : le délai part d'aujourd'hui, la règle étant nouvelle
update public.orders o set release_at = now() + interval '7 days'
where status in ('new', 'contacted', 'confirmed') and exists (select 1 from public.order_stands os where os.order_id = o.id);

-- ---------- mails : un événement, un destinataire ----------
alter table public.mails drop constraint mails_kind_check;
alter table public.mails
  add column recipient  text not null default 'client' check (recipient in ('client', 'seller', 'admin')),
  add column account    text references public.accounts (id) on delete cascade,   -- commercial destinataire
  add column payment_id bigint references public.payments (id) on delete cascade;
update public.mails set recipient = case kind when 'admin' then 'admin' else 'client' end, kind = case when kind in ('client', 'admin') then 'booked' else kind end;
alter table public.mails add constraint mails_kind_check check (kind in ('booked', 'payment', 'paid', 'deposit', 'balance', 'withdrawn'));

-- ---------- alertes de l'espace admin ----------
create table public.notifications (
  id       bigint generated always as identity primary key,
  account  text not null references public.accounts (id) on delete cascade,
  order_id uuid not null references public.orders (id) on delete cascade,
  kind     text not null,   -- booked, deposit, balance, withdrawn, expired, declared
  amount   int,
  at       timestamptz not null default now(),
  read_at  timestamptz
);
create index notifications_account_idx on public.notifications (account, id desc);
alter table public.notifications enable row level security;
revoke all on public.notifications from anon, authenticated;

-- ---------- outils internes ----------
/** Commerciaux en charge d'une réservation : ceux à qui ses emplacements sont confiés. */
create function public.order_sellers(p_order uuid) returns setof text
language sql stable set search_path = public, pg_temp
as $$
  select distinct s.assigned_to from order_stands os join stands s on s.id = os.stand_id
  where os.order_id = p_order and s.assigned_to is not null
$$;

/** Alerte pour les commerciaux en charge et le superadmin. */
create function public.notify(p_order uuid, p_kind text, p_amount int) returns void
language sql set search_path = public, pg_temp
as $$
  insert into notifications (account, order_id, kind, amount)
  select a.id, p_order, p_kind, p_amount from accounts a
  where a.active and (a.role = 'super' or a.id in (select order_sellers(p_order)))
$$;

/** Mails d'une étape : au client, à chaque commercial en charge, au superadmin. */
create function public.queue_mails(p_order uuid, p_kind text, p_payment bigint) returns void
language sql set search_path = public, pg_temp
as $$
  insert into mails (order_id, kind, recipient, account, payment_id)
  select p_order, p_kind, r.recipient, r.account, p_payment from (
    select 1 n, 'client' recipient, null::text account
    union all select 2, 'seller', x from order_sellers(p_order) x
    union all select 3, 'admin', null
  ) r order by r.n
$$;

/** Remet en vente les emplacements des réservations dont le délai de déblocage est dépassé. */
create function public.release_expired() returns int
language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  r record;
  n int := 0;
begin
  if not exists (select 1 from orders where release_at <= now() and status in ('new', 'contacted', 'confirmed')) then return 0; end if;
  perform booking_lock();
  for r in select id from orders where release_at <= now() and status in ('new', 'contacted', 'confirmed') loop
    update stands set order_id = null where order_id = r.id;
    update orders set status = 'expired', release_at = null where id = r.id;
    insert into order_events (order_id, account, action) values (r.id, null, 'expired');
    perform notify(r.id, 'expired', null);
    n := n + 1;
  end loop;
  return n;
end $$;

-- Le site demande les disponibilités toutes les quelques secondes : c'est là que les délais dépassés sont appliqués,
-- même sans tâche planifiée sur le serveur.
create or replace function public.availability(p_session uuid) returns json
language plpgsql security definer set search_path = public, pg_temp
as $$
begin
  perform release_expired();
  return json_build_object(
    'sold', coalesce((select json_agg(id) from stands where order_id is not null or blocked), '[]'::json),
    'held', coalesce((select json_agg(stand_id) from holds where expires_at > now() and session_id is distinct from p_session), '[]'::json));
end $$;

-- ---------- appelées par le site ----------
-- Comme avant, plus : délai de déblocage de 7 jours, mails au client, au commercial et au superadmin, alerte dans l'espace admin.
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
    update orders set release_at = now() + interval '7 days' where id = p_order;
    perform queue_mails(p_order, 'booked', null);
    perform notify(p_order, 'booked', null);
  end if;
  return json_build_object('code', o.code, 'mail', v_mail);
end $$;

-- Paiement des entrées visiteurs (mode test en attendant le prestataire). Le reçu part au visiteur.
create or replace function public.pay_entries(p_session uuid, p_order uuid, p_method text) returns json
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
    insert into payments (order_id, amount, method, paid_at) values (p_order, o.amount, p_method, now());
    insert into mails (order_id, kind, recipient) values (p_order, 'paid', 'client');
  end if;
  return json_build_object('code', o.code, 'mail', exists (select 1 from admin_settings where smtp is not null));
end $$;

-- Lien de paiement de l'exposant : valable confirmé, après un acompte et une fois soldé (il affiche alors le reçu).
create or replace function public.payment_info(p_token text) returns json
language sql stable security definer set search_path = public, pg_temp
as $$
  select json_build_object(
    'code', o.code, 'first', o.first_name, 'last', o.last_name, 'company', o.company, 'amount', o.amount,
    'status', o.status, 'method', o.pay_method, 'declared', o.pay_declared_at,
    'paidSum', coalesce((select sum(amount) from payments where order_id = o.id), 0),
    'stands', coalesce((select json_agg(json_build_object('id', s.id, 'cat', s.cat, 'area', s.area, 'sector', s.sector, 'price', os.price) order by s.id)
      from order_stands os join stands s on s.id = os.stand_id where os.order_id = o.id), '[]'),
    'payment', (select payment from admin_settings))
  from orders o
  where p_token is not null and length(p_token) >= 32 and o.pay_token = p_token and o.status in ('confirmed', 'deposit', 'paid')
$$;

create or replace function public.declare_payment(p_token text, p_method text) returns json
language plpgsql security definer set search_path = public, pg_temp
as $$
declare o orders;
begin
  if p_method is null or p_method not in ('pispi', 'virement', 'cheque') then raise exception 'invalid_request'; end if;
  select * into o from orders where p_token is not null and length(p_token) >= 32 and pay_token = p_token and status in ('confirmed', 'deposit', 'paid');
  if o.id is null then raise exception 'order_not_found'; end if;
  if o.status in ('confirmed', 'deposit') then
    update orders set pay_method = p_method, pay_declared_at = now() where id = o.id;
    insert into order_events (order_id, account, action) values (o.id, null, 'declared:' || p_method);
    perform notify(o.id, 'declared', null);
  end if;
  return payment_info(p_token);
end $$;

-- ---------- appelées par l'espace admin ----------
-- États choisis à la main. Acompte et soldé viennent des paiements enregistrés (add_payment).
-- Désisté, annulé et délai dépassé remettent les emplacements en vente ; rétablir les reprend s'ils sont libres.
drop function public.set_order_status(uuid, text, text);
create function public.set_order_status(p_order uuid, p_status text, p_account text) returns void
language plpgsql set search_path = public, pg_temp
as $$
declare
  o       orders;
  v_paid  int;
  v_stand boolean;
  v_off   text[] := array['withdrawn', 'expired', 'cancelled'];
begin
  if p_status is null or p_status not in ('new', 'contacted', 'confirmed', 'withdrawn', 'cancelled') then raise exception 'invalid_status'; end if;
  perform booking_lock();
  select * into o from orders where id = p_order;
  if o.id is null then raise exception 'order_not_found'; end if;
  if o.status = p_status then return; end if;
  v_paid := coalesce((select sum(amount) from payments where order_id = p_order), 0);
  v_stand := exists (select 1 from order_stands where order_id = p_order);
  -- un client qui a payé ne recule pas : il solde, ou il se désiste
  if v_paid > 0 and p_status <> 'withdrawn' then raise exception 'already_paid'; end if;
  if p_status = 'withdrawn' and not v_stand then raise exception 'invalid_status'; end if;

  if p_status = any (v_off) then
    update stands set order_id = null where order_id = p_order;
  elsif o.status = any (v_off) then
    if exists (
      select 1 from order_stands os join stands s on s.id = os.stand_id
      where os.order_id = p_order and (s.order_id is not null or s.blocked
        or exists (select 1 from holds h where h.stand_id = s.id and h.expires_at > now()))
    ) then raise exception 'stand_unavailable'; end if;
    update stands set order_id = p_order where id in (select stand_id from order_stands where order_id = p_order);
  end if;

  update orders set status = p_status,
    release_at = case when p_status = any (v_off) then null
                      when o.status = any (v_off) and v_stand then now() + interval '7 days'
                      else release_at end,
    refund = case when p_status = 'withdrawn' and v_paid > 0 then 'pending' else refund end
  where id = p_order;

  if p_status = 'confirmed' and v_stand then
    if o.pay_token is null then
      update orders set pay_token = md5(gen_random_uuid()::text) || md5(gen_random_uuid()::text) where id = p_order;
    end if;
    if not exists (select 1 from mails where order_id = p_order and kind = 'payment') then
      insert into mails (order_id, kind, recipient) values (p_order, 'payment', 'client');
    end if;
  end if;
  if p_status = 'withdrawn' then
    perform queue_mails(p_order, 'withdrawn', null);
    perform notify(p_order, 'withdrawn', nullif(v_paid, 0));
  end if;
  insert into order_events (order_id, account, action) values (p_order, p_account, p_status);
end $$;

-- Paiement reçu par le commercial : acompte s'il reste à payer, solde sinon. Le délai de déblocage s'arrête.
create function public.add_payment(p_order uuid, p_amount int, p_method text, p_at timestamptz, p_account text) returns text
language plpgsql set search_path = public, pg_temp
as $$
declare
  o        orders;
  v_paid   int;
  v_id     bigint;
  v_status text;
begin
  if p_method is null or p_method not in ('orange', 'wave', 'mtn', 'moov', 'card', 'pispi', 'virement', 'cheque', 'especes', 'autre') then raise exception 'invalid_request'; end if;
  perform booking_lock();
  select * into o from orders where id = p_order;
  if o.id is null then raise exception 'order_not_found'; end if;
  if not exists (select 1 from order_stands where order_id = p_order) or o.status not in ('new', 'contacted', 'confirmed', 'deposit') then raise exception 'not_payable'; end if;
  v_paid := coalesce((select sum(amount) from payments where order_id = p_order), 0);
  if p_amount is null or p_amount <= 0 or v_paid + p_amount > o.amount then raise exception 'bad_amount'; end if;

  insert into payments (order_id, amount, method, paid_at, account)
  values (p_order, p_amount, p_method, least(coalesce(p_at, now()), now()), p_account) returning id into v_id;
  v_status := case when v_paid + p_amount >= o.amount then 'paid' else 'deposit' end;
  update orders set status = v_status, release_at = null, pay_method = p_method,
    paid_at = case when v_status = 'paid' then least(coalesce(p_at, now()), now()) else paid_at end,
    pay_token = coalesce(pay_token, md5(gen_random_uuid()::text) || md5(gen_random_uuid()::text))
  where id = p_order;
  perform queue_mails(p_order, case when v_status = 'paid' then 'balance' else 'deposit' end, v_id);
  perform notify(p_order, case when v_status = 'paid' then 'balance' else 'deposit' end, p_amount);
  insert into order_events (order_id, account, action) values (p_order, p_account, v_status || ':' || p_amount);
  return v_status;
end $$;

-- Procédure de remboursement d'un client désisté qui avait payé : en cours, puis remboursé.
create function public.set_refund(p_order uuid, p_refund text, p_account text) returns void
language plpgsql set search_path = public, pg_temp
as $$
begin
  if p_refund is null or p_refund not in ('pending', 'done') then raise exception 'invalid_request'; end if;
  update orders set refund = p_refund, refund_at = case when p_refund = 'done' then now() end
  where id = p_order and status = 'withdrawn' and exists (select 1 from payments where order_id = p_order);
  if not found then raise exception 'order_not_found'; end if;
  insert into order_events (order_id, account, action) values (p_order, p_account, 'refund:' || p_refund);
end $$;

-- Vente directe : comme avant, avec les mails de réservation. Déjà payée : le paiement est enregistré (soldé).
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
revoke all on function
  public.order_sellers(uuid), public.notify(uuid, text, int), public.queue_mails(uuid, text, bigint), public.release_expired(),
  public.set_order_status(uuid, text, text), public.add_payment(uuid, int, text, timestamptz, text), public.set_refund(uuid, text, text)
  from public, anon, authenticated;
grant execute on function
  public.release_expired(), public.set_order_status(uuid, text, text), public.add_payment(uuid, int, text, timestamptz, text), public.set_refund(uuid, text, text)
  to service_role;
