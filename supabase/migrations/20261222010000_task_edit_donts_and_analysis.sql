-- ==============================================================================
-- Arc: Mid-Challenge Task Editing, Progress Don't-Do List & Analysis Download Flag
-- ==============================================================================

-- 1. Update task-locking trigger: allow editing task labels (1..80 chars),
--    while keeping DELETE strictly locked once Day 1 starts.
create or replace function public.check_task_locked()
returns trigger
language plpgsql
security definer set search_path = public
as $$
declare
  v_challenge record;
  v_challenge_id uuid;
  v_task_count int;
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

  if TG_OP = 'INSERT' then
    select count(*)::int into v_task_count
    from public.tasks
    where challenge_id = v_challenge_id;

    if v_task_count >= 10 then
      raise exception 'A challenge can have at most 10 daily tasks.';
    end if;

    if NEW.added_date is null then
      NEW.added_date := greatest(v_challenge.start_date, current_date);
    end if;

    return NEW;
  end if;

  if TG_OP = 'UPDATE' then
    NEW.label := trim(coalesce(NEW.label, ''));
    if length(NEW.label) < 1 or length(NEW.label) > 80 then
      raise exception 'Task name must be between 1 and 80 characters.';
    end if;
    return NEW;
  end if;

  if current_date >= v_challenge.start_date or v_challenge.locked_at is not null then
    if TG_OP = 'DELETE' then
      raise exception 'Challenge is locked: tasks cannot be removed once Day 1 starts.';
    end if;
  end if;

  return coalesce(NEW, OLD);
end;
$$;

-- 2. Atomic RPC to rename a task during an active challenge
create or replace function public.rename_challenge_task(
  p_task_id uuid,
  p_label text
)
returns table (
  id uuid,
  label text
)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_clean_label text := trim(coalesce(p_label, ''));
begin
  if v_uid is null then
    raise exception 'Not authenticated';
  end if;

  if length(v_clean_label) < 1 or length(v_clean_label) > 80 then
    raise exception 'Task name must be between 1 and 80 characters.';
  end if;

  return query
  update public.tasks t
  set label = v_clean_label
  from public.challenges c
  where t.id = p_task_id
    and t.challenge_id = c.id
    and c.owner_id = v_uid
  returning t.id, t.label;

  if not found then
    raise exception 'Task not found or access denied.';
  end if;
end;
$$;

grant execute on function public.rename_challenge_task(uuid, text) to authenticated;

-- 3. Point-wise Don't-Do List table for Progress screen
create table if not exists public.dont_do_items (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  content text not null check (length(trim(content)) between 1 and 140),
  position int not null default 0,
  created_at timestamptz not null default now()
);

create index if not exists idx_dont_do_items_user_pos
  on public.dont_do_items (user_id, position, created_at);

alter table public.dont_do_items enable row level security;

do $$
begin
  if not exists (
    select 1 from pg_policies
    where schemaname = 'public'
      and tablename = 'dont_do_items'
      and policyname = 'Users manage own dont_do_items'
  ) then
    create policy "Users manage own dont_do_items"
      on public.dont_do_items for all
      to authenticated
      using (user_id = auth.uid())
      with check (user_id = auth.uid());
  end if;
end $$;

-- 4. Track when end-of-challenge analysis has been downloaded
alter table public.challenges
  add column if not exists analysis_downloaded_at timestamptz;
