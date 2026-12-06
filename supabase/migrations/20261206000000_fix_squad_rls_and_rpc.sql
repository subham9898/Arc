-- ==============================================================================
-- Arc: Fix Squad RLS Infinite Recursion, Join/Create RPCs & Profile Safeguards
-- ==============================================================================

-- 1. Allow authenticated users to insert their own profile row if missing
-- (Handles accounts created before the auth.users trigger existed)
do $$
begin
  if not exists (
    select 1 from pg_policies
    where schemaname = 'public'
      and tablename = 'profiles'
      and policyname = 'Users can insert own profile'
  ) then
    create policy "Users can insert own profile"
      on public.profiles for insert
      to authenticated
      with check (id = auth.uid());
  end if;
end $$;

-- 2. Non-recursive SECURITY DEFINER helper functions for RLS policies
-- Using SECURITY DEFINER avoids PostgreSQL error 42P17 ("infinite recursion detected in policy")
create or replace function public.is_squad_member(p_squad_id uuid, p_user_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.squad_members sm
    where sm.squad_id = p_squad_id and sm.user_id = p_user_id
  );
$$;

create or replace function public.is_squad_owner(p_squad_id uuid, p_user_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.squads s
    where s.id = p_squad_id and s.owner_id = p_user_id
  );
$$;

create or replace function public.shares_squad_with(p_other_user_id uuid, p_user_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
    from public.squad_members sm1
    join public.squad_members sm2 on sm1.squad_id = sm2.squad_id
    where sm1.user_id = p_user_id and sm2.user_id = p_other_user_id
  );
$$;

grant execute on function public.is_squad_member(uuid, uuid) to authenticated;
grant execute on function public.is_squad_owner(uuid, uuid) to authenticated;
grant execute on function public.shares_squad_with(uuid, uuid) to authenticated;

-- 3. Replace recursive policies on profiles, squads, squad_members, and nudges
drop policy if exists "Users can read squad mates profiles and self" on public.profiles;
create policy "Users can read squad mates profiles and self"
  on public.profiles for select
  to authenticated
  using (
    id = auth.uid()
    or public.shares_squad_with(profiles.id, auth.uid())
  );

drop policy if exists "Members and owners can view squad" on public.squads;
create policy "Members and owners can view squad"
  on public.squads for select
  to authenticated
  using (
    owner_id = auth.uid()
    or public.is_squad_member(squads.id, auth.uid())
    or invite_code is not null
  );

drop policy if exists "Squad members can view other members in their squad" on public.squad_members;
create policy "Squad members can view other members in their squad"
  on public.squad_members for select
  to authenticated
  using (
    user_id = auth.uid()
    or public.is_squad_member(squad_members.squad_id, auth.uid())
    or public.is_squad_owner(squad_members.squad_id, auth.uid())
  );

drop policy if exists "Users can update own squad membership" on public.squad_members;
create policy "Users can update own squad membership"
  on public.squad_members for update
  to authenticated
  using (user_id = auth.uid())
  with check (user_id = auth.uid());

drop policy if exists "Users can leave or squad owners can remove members" on public.squad_members;
create policy "Users can leave or squad owners can remove members"
  on public.squad_members for delete
  to authenticated
  using (
    user_id = auth.uid()
    or public.is_squad_owner(squad_members.squad_id, auth.uid())
  );

drop policy if exists "Users can nudge squad mates once per date" on public.nudges;
create policy "Users can nudge squad mates once per date"
  on public.nudges for insert
  to authenticated
  with check (
    from_user = auth.uid()
    and to_user <> auth.uid()
    and public.shares_squad_with(nudges.to_user, auth.uid())
  );

-- 4. Atomic profile safeguard + create/join squad RPCs
create or replace function public.ensure_user_profile()
returns void
language plpgsql
security definer
set search_path = public, auth
as $$
declare
  v_uid uuid := auth.uid();
  v_email text;
  v_meta jsonb;
  v_name text;
begin
  if v_uid is null then
    raise exception 'Not authenticated';
  end if;

  select email, raw_user_meta_data into v_email, v_meta
  from auth.users
  where id = v_uid;

  v_name := coalesce(
    nullif(trim(v_meta->>'full_name'), ''),
    nullif(trim(v_meta->>'name'), ''),
    nullif(trim(v_meta->>'display_name'), ''),
    nullif(split_part(coalesce(v_email, ''), '@', 1), ''),
    'Member'
  );

  insert into public.profiles (id, username, display_name)
  values (
    v_uid,
    nullif(split_part(coalesce(v_email, ''), '@', 1), ''),
    v_name
  )
  on conflict (id) do nothing;
end;
$$;

grant execute on function public.ensure_user_profile() to authenticated;

create or replace function public.create_or_get_my_squad(p_name text default 'Squad')
returns table (
  id uuid,
  name text,
  invite_code text
)
language plpgsql
security definer
set search_path = public, auth
as $$
declare
  v_uid uuid := auth.uid();
  v_squad_id uuid;
  v_name text;
  v_code text;
begin
  if v_uid is null then
    raise exception 'Not authenticated';
  end if;

  perform public.ensure_user_profile();

  -- Return most recently joined squad if user already belongs to one
  select s.id, s.name, s.invite_code
  into v_squad_id, v_name, v_code
  from public.squad_members sm
  join public.squads s on s.id = sm.squad_id
  where sm.user_id = v_uid
  order by sm.joined_at desc
  limit 1;

  if found then
    return query select v_squad_id, v_name, v_code;
    return;
  end if;

  -- Check if user owns a squad without a membership row
  select s.id, s.name, s.invite_code
  into v_squad_id, v_name, v_code
  from public.squads s
  where s.owner_id = v_uid
  order by s.created_at desc
  limit 1;

  if not found then
    insert into public.squads (name, owner_id)
    values (coalesce(nullif(trim(p_name), ''), 'Squad'), v_uid)
    returning squads.id, squads.name, squads.invite_code
    into v_squad_id, v_name, v_code;
  end if;

  insert into public.squad_members (squad_id, user_id)
  values (v_squad_id, v_uid)
  on conflict (squad_id, user_id) do nothing;

  return query select v_squad_id, v_name, v_code;
end;
$$;

grant execute on function public.create_or_get_my_squad(text) to authenticated;

create or replace function public.join_squad_by_code(p_invite_code text)
returns table (
  id uuid,
  name text,
  invite_code text
)
language plpgsql
security definer
set search_path = public, auth
as $$
declare
  v_uid uuid := auth.uid();
  v_clean_code text := lower(trim(coalesce(p_invite_code, '')));
  v_squad record;
  v_member_count int;
begin
  if v_uid is null then
    raise exception 'Not authenticated';
  end if;

  if v_clean_code = '' then
    raise exception 'Invalid invite code.';
  end if;

  perform public.ensure_user_profile();

  select s.id, s.name, s.invite_code
  into v_squad
  from public.squads s
  where lower(s.invite_code) = v_clean_code
  limit 1;

  if not found then
    raise exception 'Invalid or expired squad invite link.';
  end if;

  -- Already a member? Update joined_at so it becomes the active squad
  if exists (
    select 1 from public.squad_members sm
    where sm.squad_id = v_squad.id and sm.user_id = v_uid
  ) then
    update public.squad_members
    set joined_at = now()
    where squad_id = v_squad.id and user_id = v_uid;

    return query select v_squad.id, v_squad.name, v_squad.invite_code;
    return;
  end if;

  -- Enforce max 8 members per squad
  select count(*)::int into v_member_count
  from public.squad_members sm
  where sm.squad_id = v_squad.id;

  if v_member_count >= 8 then
    raise exception 'This squad is full (maximum 8 members).';
  end if;

  insert into public.squad_members (squad_id, user_id, joined_at)
  values (v_squad.id, v_uid, now());

  return query select v_squad.id, v_squad.name, v_squad.invite_code;
end;
$$;

grant execute on function public.join_squad_by_code(text) to authenticated;

-- 5. Update get_squad_progress to respect each member's timezone & rollover hour
create or replace function public.get_squad_progress(p_squad_id uuid)
returns table (
  user_id uuid,
  username text,
  display_name text,
  is_you boolean,
  tasks_done_today int,
  tasks_total_today int,
  is_today_complete boolean,
  consistency_percent int,
  nudged_today boolean
)
language plpgsql
security definer
set search_path = public, auth
as $$
declare
  v_caller_app_date date;
begin
  -- 1. Security Check: Caller must be a member or owner of the squad
  if not exists (
    select 1 from public.squad_members sm
    where sm.squad_id = p_squad_id and sm.user_id = auth.uid()
  ) and not exists (
    select 1 from public.squads s
    where s.id = p_squad_id and s.owner_id = auth.uid()
  ) then
    raise exception 'Access denied: You are not a member of this squad.';
  end if;

  -- Caller app date (for nudged_today matching)
  select ((now() at time zone coalesce(nullif(p.timezone, ''), 'UTC'))
          - make_interval(hours => coalesce(p.day_rollover_hour, 4)))::date
  into v_caller_app_date
  from public.profiles p
  where p.id = auth.uid();

  v_caller_app_date := coalesce(v_caller_app_date, current_date);

  -- 2. Return aggregate data for every member of this squad
  return query
  with member_app_dates as (
    select
      p.id as member_id,
      coalesce(
        ((now() at time zone coalesce(nullif(p.timezone, ''), 'UTC'))
         - make_interval(hours => coalesce(p.day_rollover_hour, 4)))::date,
        current_date
      ) as app_date
    from public.squad_members sm
    join public.profiles p on p.id = sm.user_id
    where sm.squad_id = p_squad_id
  ),
  member_challenges as (
    select distinct on (c.owner_id)
      c.id as challenge_id,
      c.owner_id as member_id,
      c.start_date,
      c.length_days,
      mad.app_date,
      least(
        greatest(1, (mad.app_date - c.start_date + 1)),
        c.length_days
      ) as elapsed_days
    from public.squad_members sm
    join public.challenges c on c.owner_id = sm.user_id
    join member_app_dates mad on mad.member_id = sm.user_id
    where sm.squad_id = p_squad_id
    order by c.owner_id, c.created_at desc
  ),
  member_tasks as (
    select
      mc.member_id,
      count(t.id)::int as daily_task_count
    from member_challenges mc
    join public.tasks t on t.challenge_id = mc.challenge_id
    group by mc.member_id
  ),
  member_today_checks as (
    select
      tc.user_id as member_id,
      count(tc.id)::int as checked_today
    from public.task_checks tc
    join member_challenges mc on mc.member_id = tc.user_id
    where tc.task_id in (select t.id from public.tasks t where t.challenge_id = mc.challenge_id)
      and tc.date = mc.app_date
    group by tc.user_id
  ),
  member_total_checks as (
    select
      tc.user_id as member_id,
      count(tc.id)::int as total_checks
    from member_challenges mc
    join public.task_checks tc on tc.user_id = mc.member_id
    where tc.task_id in (select t.id from public.tasks t where t.challenge_id = mc.challenge_id)
      and tc.date >= mc.start_date
      and tc.date <= least(mc.app_date, mc.start_date + mc.length_days - 1)
    group by tc.user_id
  )
  select
    p.id as user_id,
    p.username,
    coalesce(p.display_name, p.username, 'Member') as display_name,
    (p.id = auth.uid()) as is_you,
    coalesce(mtc.checked_today, 0) as tasks_done_today,
    coalesce(mt.daily_task_count, 0) as tasks_total_today,
    (coalesce(mtc.checked_today, 0) >= coalesce(mt.daily_task_count, 0) and coalesce(mt.daily_task_count, 0) > 0) as is_today_complete,
    case
      when coalesce(mt.daily_task_count, 0) = 0 then 0
      when (mc.elapsed_days * mt.daily_task_count) = 0 then 0
      else least(
        100,
        round(
          (coalesce(tot.total_checks, 0)::numeric / (mc.elapsed_days * mt.daily_task_count)::numeric) * 100
        )::int
      )
    end as consistency_percent,
    exists (
      select 1 from public.nudges n
      where n.from_user = auth.uid()
        and n.to_user = p.id
        and n.date = v_caller_app_date
    ) as nudged_today
  from public.squad_members sm
  join public.profiles p on p.id = sm.user_id
  left join member_challenges mc on mc.member_id = p.id
  left join member_tasks mt on mt.member_id = p.id
  left join member_today_checks mtc on mtc.member_id = p.id
  left join member_total_checks tot on tot.member_id = p.id
  where sm.squad_id = p_squad_id
  order by consistency_percent desc, display_name asc;
end;
$$;
