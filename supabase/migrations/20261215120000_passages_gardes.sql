-- Un membre effacé (réservation retirée, expirée ou annulée) garde ses passages :
-- le code du badge reste dans scans.ticket_code, seul le lien vers le membre disparaît.
alter table public.scans drop constraint scans_member_id_fkey;
alter table public.scans add constraint scans_member_id_fkey
  foreign key (member_id) references public.team_members (id) on delete set null;
