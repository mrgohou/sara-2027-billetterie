-- Billets nominatifs au porteur : un code unique par personne, joint en PDF au mail de paiement.
-- Visiteur : un billet par entrée achetée (jour et tarif). Exposant : des badges valables tout le salon,
-- selon la surface réservée. Un billet ne sert qu'à un passage : used_at est rempli au contrôle.

create table public.tickets (
  code       text primary key,                 -- SARA-XXXX-XXXX-XXXX, contenu du QR code et du code-barres
  order_id   uuid not null references public.orders (id) on delete cascade,
  kind       text not null check (kind in ('visitor', 'exhibitor')),
  type       text not null,                    -- adulte, enfant… ou exposant
  day        int,                              -- jour du salon ; null : tous les jours (badge exposant)
  seq        int  not null,                    -- n° du billet dans la commande, à partir de 1
  created_at timestamptz not null default now(),
  used_at    timestamptz,
  unique (order_id, seq)
);
create index tickets_order_idx on public.tickets (order_id);
alter table public.tickets enable row level security;
revoke all on public.tickets from anon, authenticated;

/** Nombre de badges d'un exposant : 2 jusqu'à 9 m², puis 1 de plus par tranche de 9 m², 10 au plus. */
create function public.exhibitor_badges(p_area numeric) returns int
language sql immutable set search_path = public, pg_temp
as $$ select least(10, 2 + greatest(0, ceil(coalesce(p_area, 0) / 9.0)::int - 1)) $$;

/** Code aléatoire non devinable (60 bits), lisible à voix haute. */
create function public.ticket_code() returns text
language sql volatile set search_path = public, pg_temp
as $$
  select 'SARA-' || substr(h, 1, 4) || '-' || substr(h, 5, 4) || '-' || substr(h, 9, 4)
  from (select upper(substr(md5(gen_random_uuid()::text || clock_timestamp()::text), 1, 12)) h) x
$$;

/**
 * Billets d'une commande entièrement payée, créés une seule fois : un second appel rend les mêmes codes.
 * Rien tant que la commande n'est pas soldée.
 */
create function public.issue_tickets(p_order uuid)
returns table (code text, kind text, type text, day int, seq int)
language plpgsql set search_path = public, pg_temp
as $$
declare
  o orders%rowtype;
  v_seq int := 0;
  v_area numeric;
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
    select sum(s.area) into v_area from order_stands os join stands s on s.id = os.stand_id where os.order_id = p_order;
    if v_area is not null then
      for i in 1..exhibitor_badges(v_area) loop
        v_seq := v_seq + 1;
        insert into tickets (code, order_id, kind, type, day, seq) values (ticket_code(), p_order, 'exhibitor', 'exposant', null, v_seq);
      end loop;
    end if;
  end if;
  return query select t.code, t.kind, t.type, t.day, t.seq from tickets t where t.order_id = p_order order by t.seq;
end $$;

revoke all on function public.exhibitor_badges(numeric), public.ticket_code(), public.issue_tickets(uuid) from public, anon, authenticated;
grant execute on function public.issue_tickets(uuid) to service_role;
