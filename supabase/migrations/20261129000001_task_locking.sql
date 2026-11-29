-- ==============================================================================
-- Arc: Database Trigger to Lock Tasks Once Day 1 Starts
-- Requirement: "After the start date has begun, the task list must be locked:
-- no adding, removing or renaming tasks (enforce this in the database too, not only the UI)."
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

  -- Enforce locking once current date reaches start_date or locked_at is recorded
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
      -- Reminders (remind_minutes, remind_style, skip_if_done, follow_up) remain editable
    end if;
  end if;

  return coalesce(NEW, OLD);
end;
$$;

drop trigger if exists trg_enforce_task_locking on public.tasks;
create trigger trg_enforce_task_locking
  before insert or update or delete on public.tasks
  for each row execute function public.check_task_locked();
