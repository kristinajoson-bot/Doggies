-- Packs: invite by link only (Kristina, 30 Nov 2026). No more joining any pack from a list.
-- The pack creator shares https://fursteps.com/join/<token>. The token is random (122 bits),
-- lasts 14 days, works only for walkers at the same company, and the creator can reset it.
-- If the creator has left the pack, any member can share and reset the link.

alter table public.packs add column if not exists invite_token text unique;
alter table public.packs add column if not exists invite_expires_at timestamptz;

create or replace function public.can_invite_pack(p_id uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.packs k
    where k.id = p_id and k.company_id = public.my_company_id()
      and (k.created_by = auth.uid()
           or (not exists (select 1 from public.pack_members m where m.pack_id = k.id and m.user_id = k.created_by)
               and exists (select 1 from public.pack_members m where m.pack_id = k.id and m.user_id = auth.uid())))
  )
$$;

-- Current link token for a pack I can invite to; makes a new one if missing, expired or p_reset.
create or replace function public.pack_invite(p_id uuid, p_reset boolean default false)
returns table (token text, expires_at timestamptz)
language plpgsql security definer set search_path = public as $$
declare k public.packs;
begin
  if not public.can_invite_pack(p_id) then raise exception 'Only the person who made the pack can invite'; end if;
  select * into k from public.packs where id = p_id;
  if p_reset or k.invite_token is null or k.invite_expires_at < now() then
    update public.packs
       set invite_token = replace(gen_random_uuid()::text, '-', ''), invite_expires_at = now() + interval '14 days'
     where id = p_id returning * into k;
  end if;
  return query select k.invite_token, k.invite_expires_at;
end $$;

-- What a link points to, so the app can ask "Join <pack>?" before joining.
create or replace function public.pack_from_invite(p_token text)
returns table (id uuid, name text, walkers int, is_mine boolean)
language sql stable security definer set search_path = public as $$
  select k.id, k.name, (select count(*)::int from public.pack_members m where m.pack_id = k.id),
         exists (select 1 from public.pack_members m where m.pack_id = k.id and m.user_id = auth.uid())
  from public.packs k
  where k.invite_token = p_token and k.invite_expires_at > now() and k.company_id = public.my_company_id();
$$;

create or replace function public.join_pack_by_invite(p_token text) returns uuid
language plpgsql security definer set search_path = public as $$
declare
  cid uuid := public.my_company_id();
  p public.packs;
begin
  if cid is null then raise exception 'Join your workplace first'; end if;
  select * into p from public.packs where invite_token = p_token;
  if p.id is null or p.invite_expires_at < now() then raise exception 'This invite link has expired. Ask for a new one.'; end if;
  if p.company_id <> cid then raise exception 'This pack is at another workplace'; end if;
  if exists (select 1 from public.pack_members where pack_id = p.id and user_id = auth.uid()) then return p.id; end if;
  if (select count(*) from public.pack_members where user_id = auth.uid()) >= public.max_packs_per_walker() then
    raise exception 'You can be in up to % packs', public.max_packs_per_walker();
  end if;
  if (select count(*) from public.pack_members where pack_id = p.id) >= public.max_pack_size() then raise exception 'That pack is full'; end if;
  insert into public.pack_members (pack_id, user_id) values (p.id, auth.uid());
  return p.id;
end $$;

-- Old ways in (any pack from the list, or a typed code) are closed.
create or replace function public.join_pack_by_id(p_id uuid) returns uuid
language plpgsql security definer set search_path = public as $$
begin raise exception 'Packs are invite only. Ask the person who made it for the link.'; end $$;
create or replace function public.join_pack(p_code text) returns uuid
language plpgsql security definer set search_path = public as $$
begin raise exception 'Packs are invite only. Ask the person who made it for the link.'; end $$;

revoke execute on function public.can_invite_pack(uuid) from public, anon, authenticated;
revoke execute on function public.pack_invite(uuid, boolean), public.pack_from_invite(text), public.join_pack_by_invite(text) from public, anon;
grant execute on function public.pack_invite(uuid, boolean), public.pack_from_invite(text), public.join_pack_by_invite(text) to authenticated;
