-- Paiement en ligne par CinetPay (Mobile Money et carte) :
-- - entrées visiteurs : la commande est payée en une fois ;
-- - exposants : depuis leur lien de paiement, un acompte ou le solde, enregistré comme un paiement du commercial.
-- Le navigateur ne touche pas à ces fonctions : seul le serveur de paiement (clé service) les appelle.
-- Un paiement n'est compté qu'après vérification de son état auprès de CinetPay.

alter table public.payments drop constraint payments_method_check;
alter table public.payments add constraint payments_method_check
  check (method in ('orange', 'wave', 'mtn', 'moov', 'card', 'cinetpay', 'pispi', 'virement', 'cheque', 'especes', 'autre'));

create table public.cinet_payments (
  id            text primary key,                 -- merchant_transaction_id envoyé à CinetPay (30 caractères au plus)
  order_id      uuid not null references public.orders (id) on delete cascade,
  kind          text not null check (kind in ('entries', 'stand')),
  session_id    uuid,                             -- entrées : session de l'acheteur
  amount        int  not null check (amount >= 100),
  method        text not null default '',         -- moyen choisi sur le site (orange, wave…), indicatif
  notify_token  text not null default '',         -- jeton attendu dans la notification de CinetPay
  payment_token text not null default '',
  status        text not null default 'pending' check (status in ('pending', 'paid', 'failed', 'orphan')),
  created_at    timestamptz not null default now(),
  done_at       timestamptz
);
create index cinet_payments_order_idx on public.cinet_payments (order_id);
alter table public.cinet_payments enable row level security;
revoke all on public.cinet_payments from anon, authenticated;

-- add_payment accepte désormais « cinetpay »
create or replace function public.add_payment(p_order uuid, p_amount int, p_method text, p_at timestamptz, p_account text) returns text
language plpgsql set search_path = public, pg_temp
as $$
declare
  o        orders;
  v_paid   int;
  v_id     bigint;
  v_status text;
begin
  if p_method is null or p_method not in ('orange', 'wave', 'mtn', 'moov', 'card', 'cinetpay', 'pispi', 'virement', 'cheque', 'especes', 'autre') then raise exception 'invalid_request'; end if;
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

-- Ouvre un paiement. Entrées : p_session + p_order. Exposant : p_token (son lien) + p_amount.
-- Renvoie ce qu'il faut à CinetPay : identifiant, montant, nom et e-mail du payeur.
create function public.cinet_open(p_session uuid, p_order uuid, p_token text, p_amount int, p_method text) returns json
language plpgsql set search_path = public, pg_temp
as $$
declare
  o      orders;
  v_kind text;
  v_amt  int;
  v_id   text := 'SARA' || upper(substr(md5(gen_random_uuid()::text), 1, 20));
begin
  if p_token is not null then
    select * into o from orders where length(p_token) >= 32 and pay_token = p_token and status in ('confirmed', 'deposit');
    if o.id is null then raise exception 'order_not_found'; end if;
    v_kind := 'stand';
    v_amt := o.amount - coalesce((select sum(amount) from payments where order_id = o.id), 0);
    if p_amount is null or p_amount < least(100, v_amt) or p_amount > v_amt or p_amount > 2500000 then raise exception 'bad_amount'; end if;
    v_amt := p_amount;
  else
    select * into o from orders where id = p_order and session_id = p_session;
    if o.id is null then raise exception 'order_not_found'; end if;
    if exists (select 1 from order_stands where order_id = o.id) then raise exception 'invalid_request'; end if;
    if o.status = 'paid' then raise exception 'already_paid'; end if;
    if p_method is null or p_method not in ('orange', 'wave', 'mtn', 'moov', 'card') then raise exception 'invalid_request'; end if;
    v_kind := 'entries';
    v_amt := o.amount;
    if v_amt > 2500000 then raise exception 'bad_amount'; end if;
  end if;
  insert into cinet_payments (id, order_id, kind, session_id, amount, method)
  values (v_id, o.id, v_kind, case when v_kind = 'entries' then p_session end, v_amt, coalesce(p_method, ''));
  return json_build_object('id', v_id, 'kind', v_kind, 'amount', v_amt, 'code', o.code,
    'first', o.first_name, 'last', o.last_name, 'company', o.company, 'email', o.email, 'phone', o.phone);
end $$;

-- Jetons rendus par CinetPay à la création du paiement.
create function public.cinet_attach(p_id text, p_payment_token text, p_notify_token text) returns void
language sql set search_path = public, pg_temp
as $$ update cinet_payments set payment_token = coalesce(p_payment_token, ''), notify_token = coalesce(p_notify_token, '') where id = p_id $$;

-- État vérifié auprès de CinetPay : paid ou failed. Une seule fois par paiement, même si la notification
-- et le retour du client arrivent ensemble.
create function public.cinet_settle(p_id text, p_status text) returns json
language plpgsql set search_path = public, pg_temp
as $$
declare t cinet_payments;
begin
  if p_status not in ('paid', 'failed') then raise exception 'invalid_request'; end if;
  select * into t from cinet_payments where id = p_id for update;
  if t.id is null then raise exception 'order_not_found'; end if;
  if t.status = 'pending' then
    if p_status = 'failed' then
      update cinet_payments set status = 'failed', done_at = now() where id = p_id;
    else
      begin
        if t.kind = 'entries' then
          perform pay_entries(t.session_id, t.order_id, case when t.method = '' then 'card' else t.method end);
        else
          perform add_payment(t.order_id, t.amount, 'cinetpay', now(), null);
        end if;
        update cinet_payments set status = 'paid', done_at = now() where id = p_id;
      exception when others then
        -- argent reçu mais réservation plus payable (désistée entre-temps, déjà soldée…) : à régler à la main
        update cinet_payments set status = 'orphan', done_at = now() where id = p_id;
        insert into order_events (order_id, account, action) values (t.order_id, null, 'cinetpay_orphan:' || t.amount);
      end;
    end if;
  end if;
  return cinet_state(p_id);
end $$;

-- Ce que voit le payeur à son retour sur le site.
create function public.cinet_state(p_id text) returns json
language sql stable set search_path = public, pg_temp
as $$
  select json_build_object('id', t.id, 'kind', t.kind, 'status', t.status, 'amount', t.amount, 'method', t.method,
    'code', o.code, 'notify', t.notify_token, 'mail', exists (select 1 from admin_settings where smtp is not null))
  from cinet_payments t join orders o on o.id = t.order_id where t.id = p_id
$$;

revoke all on function
  public.cinet_open(uuid, uuid, text, int, text), public.cinet_attach(text, text, text), public.cinet_settle(text, text), public.cinet_state(text)
  from public, anon, authenticated;
grant execute on function
  public.cinet_open(uuid, uuid, text, int, text), public.cinet_attach(text, text, text), public.cinet_settle(text, text), public.cinet_state(text)
  to service_role;
