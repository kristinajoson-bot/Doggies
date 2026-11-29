-- Packs: ask to join, the pack creator approves (Kristina, 30 Nov 2026).
-- Still company-only. Members of a pack never see who asked; only the creator does,
-- and only the requester's display name (a colleague at the same company).
-- If the creator has left the company or the pack, any member can approve.

create table if not exists public.pack_join_requests (
  pack_id    uuid not null references public.packs(id) on delete cascade,
  user_id    uuid not null references auth.users(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (pack_id, user_id)
);
create index if not exists pack_join_requests_user_idx on public.pack_join_requests (user_id);
alter table public.pack_join_requests enable row level security;
revoke all on public.pack_join_requests from anon, authenticated;

-- Who may approve for a pack: its creator, or any member if the creator is no longer in it.
create or replace function public.can_approve_pack(p_id uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.packs k
    where k.id = p_id
      and k.company_id = public.my_company_id()
      and (k.created_by = auth.uid()
           or (not exists (select 1 from public.pack_members m where m.pack_id = k.id and m.user_id = k.created_by)
               and exists (select 1 from public.pack_members m where m.pack_id = k.id and m.user_id = auth.uid())))
  )
$$;

create or replace function public.request_join_pack(p_id uuid) returns text
language plpgsql security definer set search_path = public as $$
declare
  cid uuid := public.my_company_id();
  p public.packs;
begin
  if cid is null then raise exception 'Join your workplace first'; end if;
  select * into p from public.packs where id = p_id and company_id = cid;
  if p.id is null then raise exception 'That pack is not at your workplace'; end if;
  if exists (select 1 from public.pack_members where pack_id = p.id and user_id = auth.uid()) then return 'member'; end if;
  if (select count(*) from public.pack_members where user_id = auth.uid()) >= public.max_packs_per_walker() then
    raise exception 'You can be in up to % packs', public.max_packs_per_walker();
  end if;
  if (select count(*) from public.pack_members where pack_id = p.id) >= public.max_pack_size() then raise exception 'That pack is full'; end if;
  if (select count(*) from public.pack_join_requests where user_id = auth.uid()) >= 10 then raise exception 'You have too many requests waiting'; end if;
  insert into public.pack_join_requests (pack_id, user_id) values (p.id, auth.uid()) on conflict do nothing;
  return 'requested';
end $$;

create or replace function public.cancel_pack_request(p_id uuid) returns void
language sql security definer set search_path = public as $$
  delete from public.pack_join_requests where pack_id = p_id and user_id = auth.uid();
$$;

-- Packs I have asked to join and am waiting on.
create or replace function public.my_pack_requests() returns table (pack_id uuid)
language sql stable security definer set search_path = public as $$
  select r.pack_id from public.pack_join_requests r
  join public.packs k on k.id = r.pack_id and k.company_id = public.my_company_id()
  where r.user_id = auth.uid();
$$;

-- Requests waiting on me, for packs I can approve.
create or replace function public.pack_requests_to_answer()
returns table (pack_id uuid, pack_name text, user_id uuid, display_name text, asked_at timestamptz)
language sql stable security definer set search_path = public as $$
  select r.pack_id, k.name, r.user_id, m.display_name, r.created_at
  from public.pack_join_requests r
  join public.packs k on k.id = r.pack_id
  join public.members m on m.user_id = r.user_id and m.company_id = k.company_id and m.left_at is null
  where public.can_approve_pack(k.id)
  order by r.created_at;
$$;

create or replace function public.answer_pack_request(p_id uuid, p_user uuid, p_accept boolean) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.can_approve_pack(p_id) then raise exception 'Only the person who made the pack can answer'; end if;
  if not exists (select 1 from public.pack_join_requests where pack_id = p_id and user_id = p_user) then return; end if;
  delete from public.pack_join_requests where pack_id = p_id and user_id = p_user;
  if not p_accept then return; end if;
  if (select count(*) from public.pack_members where pack_id = p_id) >= public.max_pack_size() then raise exception 'That pack is full'; end if;
  if (select count(*) from public.pack_members where user_id = p_user) >= public.max_packs_per_walker() then
    raise exception 'They are already in % packs', public.max_packs_per_walker();
  end if;
  insert into public.pack_members (pack_id, user_id) values (p_id, p_user) on conflict do nothing;
end $$;

-- Older app builds call join_pack_by_id / join_pack: they now send a request instead of joining.
create or replace function public.join_pack_by_id(p_id uuid) returns uuid
language plpgsql security definer set search_path = public as $$
begin
  if public.request_join_pack(p_id) = 'member' then return p_id; end if;
  raise exception 'Request sent. The pack creator will let you in.';
end $$;
create or replace function public.join_pack(p_code text) returns uuid
language plpgsql security definer set search_path = public as $$
declare pid uuid;
begin
  select id into pid from public.packs where code = upper(trim(coalesce(p_code, ''))) and company_id = public.my_company_id();
  if pid is null then raise exception 'No pack with that code at your workplace'; end if;
  return public.join_pack_by_id(pid);
end $$;

revoke execute on function public.can_approve_pack(uuid) from public, anon, authenticated;
revoke execute on function public.request_join_pack(uuid), public.cancel_pack_request(uuid), public.my_pack_requests(),
  public.pack_requests_to_answer(), public.answer_pack_request(uuid, uuid, boolean) from public, anon;
grant execute on function public.request_join_pack(uuid), public.cancel_pack_request(uuid), public.my_pack_requests(),
  public.pack_requests_to_answer(), public.answer_pack_request(uuid, uuid, boolean) to authenticated;
