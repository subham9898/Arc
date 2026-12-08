-- ==============================================================================
-- Arc: Profile Avatars, Extended Squad Member Metrics & Task Reordering
-- ==============================================================================

-- 1. Add avatar_url column to profiles (supports cropped data URLs or hosted URLs)
alter table public.profiles
  add column if not exists avatar_url text;

-- 2. Allow reordering tasks.position after Day 1 starts, while keeping names & list locked
create or replace function public.check_task_locked()
returns trigger
language plpgsql
security definer set search_path = public
as $$
declare
  v_challenge record;
  v_challenge_id uuid;
begin
  if TG_OP = 'DELETE' then
    v_challenge_id := OLD.challenge_id;
  else
    v_challenge_id := NEW.challenge_id;
  end if;

  select start_date, locked_at into v_challenge
  from public.challenges
  where id = v_challenge_id;

  if not found then
    return coalesce(NEW, OLD);
  end if;

  if current_date >= v_challenge.start_date or v_challenge.locked_at is not null then
    if TG_OP = 'INSERT' then
      raise exception 'Challenge is locked: new tasks cannot be added once Day 1 starts.';
    elsif TG_OP = 'DELETE' then
      raise exception 'Challenge is locked: tasks cannot be removed once Day 1 starts.';
    elsif TG_OP = 'UPDATE' then
      if OLD.label is distinct from NEW.label then
        raise exception 'Challenge is locked: task names cannot be changed once Day 1 starts.';
      end if;
      -- Note: tasks.position (ordering) and reminder fields remain editable
    end if;
  end if;

  return coalesce(NEW, OLD);
end;
$$;

-- 3. Atomic RPC to reorder tasks on the Today screen
create or replace function public.reorder_challenge_tasks(
  p_challenge_id uuid,
  p_task_ids uuid[]
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_idx int;
  v_task_id uuid;
begin
  if v_uid is null then
    raise exception 'Not authenticated';
  end if;

  if not exists (
    select 1 from public.challenges c
    where c.id = p_challenge_id and c.owner_id = v_uid
  ) then
    raise exception 'Challenge not found or access denied.';
  end if;

  for v_idx in 1..coalesce(array_length(p_task_ids, 1), 0) loop
    v_task_id := p_task_ids[v_idx];
    update public.tasks
    set position = v_idx - 1
    where id = v_task_id and challenge_id = p_challenge_id;
  end loop;
end;
$$;

grant execute on function public.reorder_challenge_tasks(uuid, uuid[]) to authenticated;

-- 4. Update get_squad_progress to also return avatar_url, challenge_day, challenge_length
drop function if exists public.get_squad_progress(uuid);

create function public.get_squad_progress(p_squad_id uuid)
returns table (
  user_id uuid,
  username text,
  display_name text,
  avatar_url text,
  is_you boolean,
  tasks_done_today int,
  tasks_total_today int,
  is_today_complete boolean,
  consistency_percent int,
  challenge_day int,
  challenge_length int,
  nudged_today boolean
)
language plpgsql
security definer
set search_path = public, auth
as $$
declare
  v_caller_app_date date;
begin
  if not exists (
    select 1 from public.squad_members sm
    where sm.squad_id = p_squad_id and sm.user_id = auth.uid()
  ) and not exists (
    select 1 from public.squads s
    where s.id = p_squad_id and s.owner_id = auth.uid()
  ) then
    raise exception 'Access denied: You are not a member of this squad.';
  end if;

  select ((now() at time zone coalesce(nullif(p.timezone, ''), 'UTC'))
          - make_interval(hours => coalesce(p.day_rollover_hour, 4)))::date
  into v_caller_app_date
  from public.profiles p
  where p.id = auth.uid();

  v_caller_app_date := coalesce(v_caller_app_date, current_date);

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
    p.avatar_url,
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
    coalesce(mc.elapsed_days, 0)::int as challenge_day,
    coalesce(mc.length_days, 0)::int as challenge_length,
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
