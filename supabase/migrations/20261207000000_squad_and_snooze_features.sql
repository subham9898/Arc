-- ==============================================================================
-- Arc: Squad Management Controls & Reliable Server-Backed Snooze
-- ==============================================================================

-- 1. Persistent snooze timestamp on tasks (survives Service Worker suspension)
alter table public.tasks
  add column if not exists snoozed_until timestamptz;

-- 2. Allow squad owners to rename their squad or rotate invite code cleanly
create or replace function public.rename_squad(p_squad_id uuid, p_name text)
returns table (
  id uuid,
  name text,
  invite_code text,
  owner_id uuid
)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_clean_name text := trim(coalesce(p_name, ''));
begin
  if auth.uid() is null then
    raise exception 'Not authenticated';
  end if;

  if length(v_clean_name) < 1 or length(v_clean_name) > 40 then
    raise exception 'Squad name must be between 1 and 40 characters.';
  end if;

  return query
  update public.squads s
  set name = v_clean_name
  where s.id = p_squad_id and s.owner_id = auth.uid()
  returning s.id, s.name, s.invite_code, s.owner_id;

  if not found then
    raise exception 'Only the squad owner can rename this squad.';
  end if;
end;
$$;

grant execute on function public.rename_squad(uuid, text) to authenticated;

create or replace function public.regenerate_squad_invite(p_squad_id uuid)
returns table (
  id uuid,
  name text,
  invite_code text,
  owner_id uuid
)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_new_code text := substring(replace(gen_random_uuid()::text, '-', ''), 1, 8);
begin
  if auth.uid() is null then
    raise exception 'Not authenticated';
  end if;

  return query
  update public.squads s
  set invite_code = v_new_code
  where s.id = p_squad_id and s.owner_id = auth.uid()
  returning s.id, s.name, s.invite_code, s.owner_id;

  if not found then
    raise exception 'Only the squad owner can rotate the invite code.';
  end if;
end;
$$;

grant execute on function public.regenerate_squad_invite(uuid) to authenticated;

create or replace function public.remove_squad_member(p_squad_id uuid, p_target_user_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if auth.uid() is null then
    raise exception 'Not authenticated';
  end if;

  if p_target_user_id = auth.uid() then
    raise exception 'Use Leave Squad to leave your own squad.';
  end if;

  if not exists (
    select 1 from public.squads s
    where s.id = p_squad_id and s.owner_id = auth.uid()
  ) then
    raise exception 'Only the squad owner can remove members.';
  end if;

  delete from public.squad_members sm
  where sm.squad_id = p_squad_id and sm.user_id = p_target_user_id;
end;
$$;

grant execute on function public.remove_squad_member(uuid, uuid) to authenticated;
