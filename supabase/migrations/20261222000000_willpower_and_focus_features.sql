-- ==============================================================================
-- Arc: Time Phases, First-Win Pin, Place Anchors, Sleep Gate & Urge SOS Logs
-- ==============================================================================

-- 1. Extend tasks with phase, place anchor, minimum floor, and first-win pin
alter table public.tasks
  add column if not exists phase text not null default 'day' check (phase in ('morning', 'day', 'night')),
  add column if not exists place text,
  add column if not exists min_floor text,
  add column if not exists is_first_win boolean not null default false;

-- 2. Extend profiles with sleep gate and Urge SOS redirect preferences
alter table public.profiles
  add column if not exists sleep_hour int not null default 22 check (sleep_hour between 18 and 23),
  add column if not exists wake_window_start int not null default 240 check (wake_window_start between 0 and 1439),
  add column if not exists wake_window_end int not null default 315 check (wake_window_end between 0 and 1439),
  add column if not exists sos_redirect text not null default 'Put phone outside · 20 pushups · Drink water';

-- 3. Create urge_logs table for non-shaming SOS urge pausing & trigger tracking
create table if not exists public.urge_logs (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  date date not null default current_date,
  outcome text not null check (outcome in ('resisted', 'slipped')),
  trigger_tag text,
  created_at timestamptz not null default now()
);

create index if not exists idx_urge_logs_user_date on public.urge_logs (user_id, date);

alter table public.urge_logs enable row level security;

do $$
begin
  if not exists (
    select 1 from pg_policies
    where schemaname = 'public'
      and tablename = 'urge_logs'
      and policyname = 'Users manage own urge logs'
  ) then
    create policy "Users manage own urge logs"
      on public.urge_logs for all
      to authenticated
      using (user_id = auth.uid())
      with check (user_id = auth.uid());
  end if;
end $$;

-- 4. Update add_challenge_task RPC to optionally accept phase, place, min_floor, and is_first_win
drop function if exists public.add_challenge_task(uuid, text, date);

create function public.add_challenge_task(
  p_challenge_id uuid,
  p_label text,
  p_added_date date default current_date,
  p_phase text default 'day',
  p_place text default null,
  p_min_floor text default null,
  p_is_first_win boolean default false
)
returns table (
  id uuid,
  label text,
  "position" int,
  remind_minutes int,
  remind_style text,
  added_date date,
  phase text,
  place text,
  min_floor text,
  is_first_win boolean
)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_clean_label text := trim(coalesce(p_label, ''));
  v_clean_phase text := case when p_phase in ('morning', 'day', 'night') then p_phase else 'day' end;
  v_clean_place text := nullif(trim(coalesce(p_place, '')), '');
  v_clean_floor text := nullif(trim(coalesce(p_min_floor, '')), '');
  v_challenge record;
  v_count int;
  v_next_pos int;
  v_effective_date date;
begin
  if v_uid is null then
    raise exception 'Not authenticated';
  end if;

  if length(v_clean_label) < 1 or length(v_clean_label) > 80 then
    raise exception 'Task name must be between 1 and 80 characters.';
  end if;

  select c.id, c.start_date, c.owner_id
  into v_challenge
  from public.challenges c
  where c.id = p_challenge_id and c.owner_id = v_uid;

  if not found then
    raise exception 'Challenge not found or access denied.';
  end if;

  select count(*)::int, coalesce(max(t.position), -1) + 1
  into v_count, v_next_pos
  from public.tasks t
  where t.challenge_id = p_challenge_id;

  if v_count >= 10 then
    raise exception 'You can have at most 10 daily tasks.';
  end if;

  v_effective_date := greatest(v_challenge.start_date, coalesce(p_added_date, current_date));

  return query
  insert into public.tasks (
    challenge_id,
    label,
    position,
    added_date,
    phase,
    place,
    min_floor,
    is_first_win,
    remind_style,
    skip_if_done,
    follow_up
  )
  values (
    p_challenge_id,
    v_clean_label,
    v_next_pos,
    v_effective_date,
    v_clean_phase,
    v_clean_place,
    v_clean_floor,
    coalesce(p_is_first_win, false),
    'notification',
    true,
    true
  )
  returning
    tasks.id,
    tasks.label,
    tasks.position,
    tasks.remind_minutes,
    tasks.remind_style,
    tasks.added_date,
    tasks.phase,
    tasks.place,
    tasks.min_floor,
    tasks.is_first_win;
end;
$$;

grant execute on function public.add_challenge_task(uuid, text, date, text, text, text, boolean) to authenticated;
