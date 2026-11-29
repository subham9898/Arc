-- ==============================================================================
-- Arc: Database Schema, Row Level Security (RLS) & Aggregations
-- Plan Reference: PLAN.md (Section 5, 6, and 8)
-- ==============================================================================

-- 1. PROFILES TABLE
-- Stores public user information, preferences, and day rollover settings.
create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  username text unique,
  display_name text,
  timezone text not null default 'UTC',
  day_rollover_hour int not null default 4 check (day_rollover_hour between 0 and 23),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- 2. CHALLENGES TABLE
-- Stores challenge configurations (e.g., 30/60/90 days).
create table if not exists public.challenges (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references public.profiles(id) on delete cascade,
  name text not null,
  start_date date not null default current_date,
  length_days int not null check (length_days > 0),
  grace_days_total int not null default 2 check (grace_days_total >= 0),
  locked_at timestamptz,
  created_at timestamptz not null default now()
);

-- 3. TASKS TABLE
-- Fixed daily tasks associated with a challenge.
create table if not exists public.tasks (
  id uuid primary key default gen_random_uuid(),
  challenge_id uuid not null references public.challenges(id) on delete cascade,
  label text not null,
  position int not null default 0,
  remind_minutes int check (remind_minutes is null or (remind_minutes >= 0 and remind_minutes < 1440)),
  remind_style text not null default 'notification' check (remind_style in ('notification', 'alarm')),
  skip_if_done boolean not null default true,
  follow_up boolean not null default true,
  created_at timestamptz not null default now()
);

-- 4. TASK_CHECKS TABLE
-- Records when a task was checked for a given calendar date.
create table if not exists public.task_checks (
  id uuid primary key default gen_random_uuid(),
  task_id uuid not null references public.tasks(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  date date not null,
  checked_at timestamptz not null default now(),
  constraint task_checks_task_date_unique unique (task_id, date)
);

-- 5. SQUADS TABLE
-- Private groups for comparing consistency (up to ~8 people).
create table if not exists public.squads (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  owner_id uuid not null references public.profiles(id) on delete cascade,
  invite_code text not null unique default substring(replace(gen_random_uuid()::text, '-', ''), 1, 8),
  created_at timestamptz not null default now()
);

-- 6. SQUAD_MEMBERS TABLE
-- Junction table tracking membership in a squad.
create table if not exists public.squad_members (
  squad_id uuid not null references public.squads(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  joined_at timestamptz not null default now(),
  primary key (squad_id, user_id)
);

-- 7. NUDGES TABLE
-- Friendly one-tap nudges between squad members (rate-limited to 1 per friend per date).
create table if not exists public.nudges (
  id uuid primary key default gen_random_uuid(),
  from_user uuid not null references public.profiles(id) on delete cascade,
  to_user uuid not null references public.profiles(id) on delete cascade,
  date date not null default current_date,
  created_at timestamptz not null default now(),
  constraint nudges_sender_receiver_date_unique unique (from_user, to_user, date),
  constraint nudges_no_self_nudge check (from_user <> to_user)
);

-- 8. PUSH_SUBSCRIPTIONS TABLE
-- Web Push subscriptions stored per user and browser device.
create table if not exists public.push_subscriptions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  endpoint text not null unique,
  keys jsonb not null,
  created_at timestamptz not null default now()
);

-- ==============================================================================
-- INDEXES FOR PERFORMANCE
-- ==============================================================================
create index if not exists idx_challenges_owner on public.challenges (owner_id);
create index if not exists idx_tasks_challenge on public.tasks (challenge_id, position);
create index if not exists idx_task_checks_user_date on public.task_checks (user_id, date);
create index if not exists idx_task_checks_task_date on public.task_checks (task_id, date);
create index if not exists idx_squads_invite_code on public.squads (invite_code);
create index if not exists idx_squad_members_user on public.squad_members (user_id);
create index if not exists idx_nudges_from_to_date on public.nudges (from_user, to_user, date);
create index if not exists idx_push_subs_user on public.push_subscriptions (user_id);

-- ==============================================================================
-- AUTOMATIC PROFILE CREATION TRIGGER ON auth.users
-- ==============================================================================
create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer set search_path = ''
as $$
declare
  raw_username text;
  raw_name text;
begin
  raw_username := nullif(trim(new.raw_user_meta_data->>'username'), '');
  raw_name := coalesce(
    nullif(trim(new.raw_user_meta_data->>'full_name'), ''),
    nullif(trim(new.raw_user_meta_data->>'name'), ''),
    nullif(trim(new.raw_user_meta_data->>'display_name'), ''),
    split_part(new.email, '@', 1)
  );

  insert into public.profiles (id, username, display_name)
  values (
    new.id,
    coalesce(raw_username, split_part(new.email, '@', 1)),
    raw_name
  )
  on conflict (id) do nothing;

  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- ==============================================================================
-- ROW LEVEL SECURITY (RLS) POLICIES
-- ==============================================================================

-- Enable RLS on every table
alter table public.profiles enable row level security;
alter table public.challenges enable row level security;
alter table public.tasks enable row level security;
alter table public.task_checks enable row level security;
alter table public.squads enable row level security;
alter table public.squad_members enable row level security;
alter table public.nudges enable row level security;
alter table public.push_subscriptions enable row level security;

-- ------------------------------------------------------------------------------
-- PROFILES POLICIES
-- ------------------------------------------------------------------------------
-- 1. Anyone authenticated can read their own profile or profiles of members in their squads
create policy "Users can read squad mates profiles and self"
  on public.profiles for select
  to authenticated
  using (
    id = auth.uid()
    or exists (
      select 1 from public.squad_members sm1
      join public.squad_members sm2 on sm1.squad_id = sm2.squad_id
      where sm1.user_id = auth.uid() and sm2.user_id = profiles.id
    )
  );

-- 2. Users can only update their own profile
create policy "Users can update own profile"
  on public.profiles for update
  to authenticated
  using (id = auth.uid())
  with check (id = auth.uid());

-- ------------------------------------------------------------------------------
-- CHALLENGES POLICIES
-- ------------------------------------------------------------------------------
create policy "Users manage own challenges"
  on public.challenges for all
  to authenticated
  using (owner_id = auth.uid())
  with check (owner_id = auth.uid());

-- ------------------------------------------------------------------------------
-- TASKS POLICIES
-- (Privacy guarantee: Friends can NEVER see task labels or raw tasks)
-- ------------------------------------------------------------------------------
create policy "Users manage tasks of their own challenges"
  on public.tasks for all
  to authenticated
  using (
    exists (
      select 1 from public.challenges c
      where c.id = tasks.challenge_id and c.owner_id = auth.uid()
    )
  )
  with check (
    exists (
      select 1 from public.challenges c
      where c.id = tasks.challenge_id and c.owner_id = auth.uid()
    )
  );

-- ------------------------------------------------------------------------------
-- TASK_CHECKS POLICIES
-- (Privacy guarantee: Friends can NEVER see individual check records)
-- ------------------------------------------------------------------------------
create policy "Users manage own task checks"
  on public.task_checks for all
  to authenticated
  using (user_id = auth.uid())
  with check (user_id = auth.uid());

-- ------------------------------------------------------------------------------
-- SQUADS POLICIES
-- ------------------------------------------------------------------------------
-- Members or owners can view their squad; any user can look up a squad by invite code to join
create policy "Members and owners can view squad"
  on public.squads for select
  to authenticated
  using (
    owner_id = auth.uid()
    or exists (
      select 1 from public.squad_members sm
      where sm.squad_id = squads.id and sm.user_id = auth.uid()
    )
    or invite_code is not null -- allows invite preview
  );

create policy "Users can create squads"
  on public.squads for insert
  to authenticated
  with check (owner_id = auth.uid());

create policy "Squad owners can update their squads"
  on public.squads for update
  to authenticated
  using (owner_id = auth.uid())
  with check (owner_id = auth.uid());

create policy "Squad owners can delete their squads"
  on public.squads for delete
  to authenticated
  using (owner_id = auth.uid());

-- ------------------------------------------------------------------------------
-- SQUAD_MEMBERS POLICIES
-- ------------------------------------------------------------------------------
create policy "Squad members can view other members in their squad"
  on public.squad_members for select
  to authenticated
  using (
    exists (
      select 1 from public.squad_members sm
      where sm.squad_id = squad_members.squad_id and sm.user_id = auth.uid()
    )
    or exists (
      select 1 from public.squads s
      where s.id = squad_members.squad_id and s.owner_id = auth.uid()
    )
  );

create policy "Users can join squads"
  on public.squad_members for insert
  to authenticated
  with check (user_id = auth.uid());

create policy "Users can leave or squad owners can remove members"
  on public.squad_members for delete
  to authenticated
  using (
    user_id = auth.uid()
    or exists (
      select 1 from public.squads s
      where s.id = squad_members.squad_id and s.owner_id = auth.uid()
    )
  );

-- ------------------------------------------------------------------------------
-- NUDGES POLICIES
-- (Rate-limited: only squad members, only 1 per friend per date)
-- ------------------------------------------------------------------------------
create policy "Users can view nudges sent or received"
  on public.nudges for select
  to authenticated
  using (from_user = auth.uid() or to_user = auth.uid());

create policy "Users can nudge squad mates once per date"
  on public.nudges for insert
  to authenticated
  with check (
    from_user = auth.uid()
    and to_user <> auth.uid()
    and exists (
      select 1 from public.squad_members sm1
      join public.squad_members sm2 on sm1.squad_id = sm2.squad_id
      where sm1.user_id = auth.uid() and sm2.user_id = nudges.to_user
    )
  );

-- ------------------------------------------------------------------------------
-- PUSH_SUBSCRIPTIONS POLICIES
-- ------------------------------------------------------------------------------
create policy "Users manage own push subscriptions"
  on public.push_subscriptions for all
  to authenticated
  using (user_id = auth.uid())
  with check (user_id = auth.uid());

-- ==============================================================================
-- PRIVACY-PRESERVING AGGREGATE FUNCTION FOR SQUADS
-- Returns only aggregate stats (completion %, done today, name) for squad members.
-- Never exposes raw task names or individual task checks to other users.
-- ==============================================================================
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
security definer set search_path = public, auth
as $$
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

  -- 2. Return aggregate data for every member of this squad
  return query
  with member_challenges as (
    -- Get latest/active challenge for each squad member
    select distinct on (c.owner_id)
      c.id as challenge_id,
      c.owner_id as member_id,
      c.start_date,
      c.length_days,
      -- Days elapsed since challenge start (at least 1, at most length_days)
      least(
        greatest(1, (current_date - c.start_date + 1)),
        c.length_days
      ) as elapsed_days
    from public.squad_members sm
    join public.challenges c on c.owner_id = sm.user_id
    where sm.squad_id = p_squad_id
    order by c.owner_id, c.created_at desc
  ),
  member_tasks as (
    -- Count total tasks per day for that active challenge
    select
      mc.member_id,
      count(t.id)::int as daily_task_count
    from member_challenges mc
    join public.tasks t on t.challenge_id = mc.challenge_id
    group by mc.member_id
  ),
  member_today_checks as (
    -- Count checks completed today
    select
      tc.user_id as member_id,
      count(tc.id)::int as checked_today
    from public.task_checks tc
    where tc.date = current_date
    group by tc.user_id
  ),
  member_total_checks as (
    -- Count all checks completed within the active challenge period
    select
      tc.user_id as member_id,
      count(tc.id)::int as total_checks
    from member_challenges mc
    join public.task_checks tc on tc.user_id = mc.member_id
    where tc.date >= mc.start_date and tc.date <= (mc.start_date + mc.length_days)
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
      else round(
        (coalesce(tot.total_checks, 0)::numeric / (mc.elapsed_days * mt.daily_task_count)::numeric) * 100
      )::int
    end as consistency_percent,
    exists (
      select 1 from public.nudges n
      where n.from_user = auth.uid()
        and n.to_user = p.id
        and n.date = current_date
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

-- ==============================================================================
-- DATABASE TRIGGER TO ENFORCE TASK LOCKING ONCE DAY 1 STARTS
-- ==============================================================================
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
      if OLD.position is distinct from NEW.position then
        raise exception 'Challenge is locked: task order cannot be changed once Day 1 starts.';
      end if;
    end if;
  end if;

  return coalesce(NEW, OLD);
end;
$$;

drop trigger if exists trg_enforce_task_locking on public.tasks;
create trigger trg_enforce_task_locking
  before insert or update or delete on public.tasks
  for each row execute function public.check_task_locked();

