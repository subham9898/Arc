'use client';

import React, { useEffect, useState, useMemo } from 'react';
import { useRouter } from 'next/navigation';
import { createClient } from '@/utils/supabase/client';
import { BottomNav } from '@/components/BottomNav';
import { Logo } from '@/components/Logo';
import { SquadStrip } from '@/components/SquadStrip';
import {
  getCurrentAppDate,
  getYesterdayDate,
  isBackfillAllowed,
  calculateDayNumber,
  calculateStreakAndGraceDays,
} from '@/lib/challengeLogic';

interface TaskItem {
  id: string;
  label: string;
  position: number;
  remind_minutes: number | null;
  remind_style: string;
}

interface ChallengeData {
  id: string;
  name: string;
  start_date: string;
  length_days: number;
  grace_days_total: number;
}

interface TaskCheckItem {
  id?: string;
  task_id: string;
  date: string;
}

export const TodayScreen: React.FC = () => {
  const router = useRouter();
  const supabase = createClient();

  const [loading, setLoading] = useState(true);
  const [userEmail, setUserEmail] = useState<string | null>(null);
  const [userId, setUserId] = useState<string | null>(null);
  const [squadId, setSquadId] = useState<string | null>(null);
  const [challenge, setChallenge] = useState<ChallengeData | null>(null);
  const [tasks, setTasks] = useState<TaskItem[]>([]);
  
  // Checks mapped by date string -> Set of checked task IDs
  const [checksByDate, setChecksByDate] = useState<Record<string, Set<string>>>({});
  
  // User rollover settings
  const [rolloverHour, setRolloverHour] = useState<number>(4);
  const [userTimezone, setUserTimezone] = useState<string>('UTC');

  // Active view date: today or yesterday (for backfill)
  const [viewDateMode, setViewDateMode] = useState<'today' | 'yesterday'>('today');
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  // Load user, challenge, tasks, and checks
  useEffect(() => {
    async function loadTodayData() {
      try {
        const {
          data: { user },
        } = await supabase.auth.getUser();

        if (!user) {
          router.replace('/login');
          return;
        }

        setUserEmail(user.email ?? 'Member');
        setUserId(user.id);

        // 1. Fetch user profile for rollover and timezone
        const { data: profile } = await supabase
          .from('profiles')
          .select('timezone, day_rollover_hour')
          .eq('id', user.id)
          .single();

        const tz = profile?.timezone || Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
        const rHour = profile?.day_rollover_hour ?? 4;
        setUserTimezone(tz);
        setRolloverHour(rHour);

        // Fetch user's squad
        const { data: squadMembership } = await supabase
          .from('squad_members')
          .select('squad_id')
          .eq('user_id', user.id)
          .limit(1);

        if (squadMembership && squadMembership.length > 0) {
          setSquadId(squadMembership[0].squad_id);
        } else {
          const { data: ownedSquad } = await supabase
            .from('squads')
            .select('id')
            .eq('owner_id', user.id)
            .limit(1);
          if (ownedSquad && ownedSquad.length > 0) {
            setSquadId(ownedSquad[0].id);
          }
        }

        // 2. Fetch active challenge
        const { data: challenges, error: challengeError } = await supabase
          .from('challenges')
          .select('id, name, start_date, length_days, grace_days_total')
          .eq('owner_id', user.id)
          .order('created_at', { ascending: false })
          .limit(1);

        if (challengeError) {
          console.error('Challenge fetch error:', challengeError.message);
        }

        if (!challenges || challenges.length === 0) {
          router.replace('/new');
          return;
        }

        const activeChallenge = challenges[0];
        setChallenge(activeChallenge);

        // 3. Fetch tasks for this challenge
        const { data: taskRows, error: taskError } = await supabase
          .from('tasks')
          .select('id, label, position, remind_minutes, remind_style')
          .eq('challenge_id', activeChallenge.id)
          .order('position', { ascending: true });

        if (taskError) {
          console.error('Tasks fetch error:', taskError.message);
        }

        setTasks(taskRows || []);

        // 4. Fetch all checks since challenge start date
        const { data: checkRows, error: checkError } = await supabase
          .from('task_checks')
          .select('id, task_id, date')
          .eq('user_id', user.id)
          .gte('date', activeChallenge.start_date);

        if (checkError) {
          console.error('Checks fetch error:', checkError.message);
        }

        const dateMap: Record<string, Set<string>> = {};
        (checkRows || []).forEach((c: TaskCheckItem) => {
          if (!dateMap[c.date]) {
            dateMap[c.date] = new Set<string>();
          }
          dateMap[c.date].add(c.task_id);
        });

        setChecksByDate(dateMap);
      } catch (err: unknown) {
        console.error('Failed to load Today data:', err);
      } finally {
        setLoading(false);
      }
    }

    loadTodayData();
  }, [router, supabase]);

  // Compute application dates based on rollover
  const todayAppDate = useMemo(() => {
    return getCurrentAppDate(new Date(), rolloverHour, userTimezone);
  }, [rolloverHour, userTimezone]);

  const yesterdayAppDate = useMemo(() => {
    return getYesterdayDate(todayAppDate);
  }, [todayAppDate]);

  const backfillAllowed = useMemo(() => {
    return isBackfillAllowed(new Date(), userTimezone);
  }, [userTimezone]);

  const activeDateStr = viewDateMode === 'today' ? todayAppDate : yesterdayAppDate;

  // Day number ("Day X of N")
  const dayNumber = useMemo(() => {
    if (!challenge) return 1;
    return calculateDayNumber(challenge.start_date, todayAppDate, challenge.length_days);
  }, [challenge, todayAppDate]);

  // Streak & Grace days
  const streakInfo = useMemo(() => {
    if (!challenge || tasks.length === 0) {
      return { currentStreak: 0, graceDaysRemaining: 2, graceDaysUsed: 0, isTodayComplete: false };
    }

    const counts: Record<string, number> = {};
    Object.keys(checksByDate).forEach((d) => {
      counts[d] = checksByDate[d].size;
    });

    return calculateStreakAndGraceDays({
      startDateStr: challenge.start_date,
      currentAppDateStr: todayAppDate,
      totalTasksCount: tasks.length,
      dailyChecksCount: counts,
      graceDaysTotal: challenge.grace_days_total ?? 2,
    });
  }, [challenge, tasks.length, checksByDate, todayAppDate]);

  // Active checks for currently viewed date
  const activeCheckedSet = useMemo(() => {
    return checksByDate[activeDateStr] || new Set<string>();
  }, [checksByDate, activeDateStr]);

  const doneCount = activeCheckedSet.size;
  const totalCount = tasks.length;
  const progressPercent = totalCount > 0 ? Math.round((doneCount / totalCount) * 100) : 0;
  const isAllDone = totalCount > 0 && doneCount === totalCount;

  // Compute Next Reminder time string matching screenshot 3 ("Next reminder 3:00 PM")
  const nextReminderText = useMemo(() => {
    if (tasks.length === 0) return null;

    // Get current time in minutes
    const now = new Date();
    const formatter = new Intl.DateTimeFormat('en-US', {
      timeZone: userTimezone,
      hour: 'numeric',
      minute: 'numeric',
      hour12: false,
    });
    const parts = formatter.formatToParts(now);
    const hour = parseInt(parts.find((p) => p.type === 'hour')?.value || '0', 10);
    const minute = parseInt(parts.find((p) => p.type === 'minute')?.value || '0', 10);
    const currentMins = hour * 60 + minute;

    // Find upcoming reminders today
    const upcomingTasks = tasks.filter((t) => {
      if (t.remind_minutes === null || t.remind_minutes === undefined) return false;
      // If task is already done and skip_if_done is true, skip it
      const isDone = activeCheckedSet.has(t.id);
      if (isDone) return false;
      return t.remind_minutes >= currentMins;
    });

    if (upcomingTasks.length > 0) {
      upcomingTasks.sort((a, b) => (a.remind_minutes ?? 0) - (b.remind_minutes ?? 0));
      const nextMin = upcomingTasks[0].remind_minutes!;
      const h24 = Math.floor(nextMin / 60);
      const m = nextMin % 60;
      const period = h24 >= 12 ? 'PM' : 'AM';
      const h12 = h24 % 12 === 0 ? 12 : h24 % 12;
      const mStr = m < 10 ? `0${m}` : m;
      return `${h12}:${mStr} ${period}`;
    }

    return null;
  }, [tasks, activeCheckedSet, userTimezone]);

  // Formatted date string for header (e.g. "Sunday, 29 Nov")
  const formattedHeaderDate = useMemo(() => {
    const [y, m, d] = activeDateStr.split('-').map(Number);
    const dateObj = new Date(Date.UTC(y, m - 1, d, 12, 0, 0));
    return new Intl.DateTimeFormat('en-GB', {
      weekday: 'long',
      day: 'numeric',
      month: 'short',
    }).format(dateObj);
  }, [activeDateStr]);

  // Optimistic Toggle Handler
  const handleToggleTask = async (taskId: string) => {
    if (!userId) return;

    setErrorMessage(null);
    const isCurrentlyChecked = activeCheckedSet.has(taskId);

    // 1. Optimistic Update
    const previousDateMap = { ...checksByDate };
    const nextCheckedSet = new Set(activeCheckedSet);

    if (isCurrentlyChecked) {
      nextCheckedSet.delete(taskId);
    } else {
      nextCheckedSet.add(taskId);
    }

    setChecksByDate({
      ...checksByDate,
      [activeDateStr]: nextCheckedSet,
    });

    // 2. Persist to Supabase
    try {
      if (isCurrentlyChecked) {
        // Delete checkmark
        const { error } = await supabase
          .from('task_checks')
          .delete()
          .eq('task_id', taskId)
          .eq('user_id', userId)
          .eq('date', activeDateStr);

        if (error) throw error;
      } else {
        // Insert checkmark
        const { error } = await supabase.from('task_checks').insert({
          task_id: taskId,
          user_id: userId,
          date: activeDateStr,
        });

        if (error) throw error;
      }
    } catch (err: unknown) {
      console.error('Failed to update task check:', err);
      // Rollback on failure
      setChecksByDate(previousDateMap);
      setErrorMessage('Could not save checkmark. Please check your connection.');
    }
  };

  const handleSignOut = async () => {
    await supabase.auth.signOut();
    router.push('/login');
    router.refresh();
  };

  if (loading) {
    return (
      <div className="flex-1 flex items-center justify-center min-h-screen bg-frost">
        <div className="w-8 h-8 rounded-full border-2 border-accent border-t-transparent animate-spin" />
      </div>
    );
  }

  return (
    <div className="flex-1 flex flex-col justify-between min-h-screen bg-frost max-w-mobile mx-auto w-full pb-[88px]">
      {/* Top Header with Brand and Sign Out */}
      <header className="px-5 pt-6 pb-2 flex items-center justify-between">
        <Logo size="sm" showText={true} />
        <div className="flex items-center gap-3">
          <span
            className="text-xs text-ink-muted max-w-[130px] truncate"
            title={userEmail || ''}
          >
            {userEmail}
          </span>
          <button
            onClick={handleSignOut}
            className="text-xs font-semibold text-ink-muted hover:text-ink px-2.5 py-1.5 rounded-lg border border-card-border bg-white hover:bg-slate-50 transition-colors min-h-touch flex items-center shadow-2xs"
          >
            Sign out
          </button>
        </div>
      </header>

      {/* Main Content */}
      <main className="flex-1 px-5 pt-3">
        {/* Date Display */}
        <p className="text-[15px] font-normal text-ink-muted tracking-tight">
          {formattedHeaderDate}
        </p>

        {/* Day X of N & Streak Pill */}
        <div className="mt-1 flex items-baseline justify-between">
          <h1 className="font-heading font-bold text-[34px] leading-tight text-ink">
            Day {dayNumber}{' '}
            <span className="text-[22px] font-normal text-ink-muted">
              of {challenge?.length_days || 60}
            </span>
          </h1>

          {/* Streak Pill */}
          <span className="inline-flex items-center px-3 py-1 rounded-full text-xs font-semibold bg-accent-tint text-accent">
            {streakInfo.currentStreak}-day streak
          </span>
        </div>

        {/* Progress Bar */}
        <div className="mt-3 w-full bg-[#DDE4EC] h-1.5 rounded-full overflow-hidden">
          <div
            className="bg-accent h-full rounded-full transition-all duration-300 ease-out"
            style={{ width: `${progressPercent}%` }}
          />
        </div>

        {/* Status Line */}
        <div className="mt-2.5 flex items-center justify-between text-sm text-ink-muted">
          <span>
            {doneCount} of {totalCount} done
            {nextReminderText ? ` · Next reminder ${nextReminderText}` : ''}
          </span>
          {viewDateMode === 'yesterday' && (
            <span className="text-xs font-semibold text-amber-700 bg-amber-50 px-2 py-0.5 rounded-full">
              Backfilling yesterday
            </span>
          )}
        </div>

        {/* Backfill Selector (if allowed) */}
        {backfillAllowed && (
          <div className="mt-3 flex items-center gap-2">
            <button
              type="button"
              onClick={() => setViewDateMode('today')}
              className={`px-3 py-1 rounded-full text-xs font-semibold transition-colors min-h-touch flex items-center ${
                viewDateMode === 'today'
                  ? 'bg-ink text-white'
                  : 'bg-white text-ink-muted border border-card-border hover:bg-slate-50'
              }`}
            >
              Today
            </button>
            <button
              type="button"
              onClick={() => setViewDateMode('yesterday')}
              className={`px-3 py-1 rounded-full text-xs font-semibold transition-colors min-h-touch flex items-center ${
                viewDateMode === 'yesterday'
                  ? 'bg-ink text-white'
                  : 'bg-white text-ink-muted border border-card-border hover:bg-slate-50'
              }`}
            >
              Yesterday (until 12 PM)
            </button>
          </div>
        )}

        {/* Error Notification */}
        {errorMessage && (
          <div
            role="alert"
            className="mt-4 p-3 rounded-[12px] bg-red-50 border border-red-200 text-xs text-red-700 flex items-center gap-2"
          >
            <svg
              className="w-4 h-4 text-red-500 shrink-0"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
            >
              <circle cx="12" cy="12" r="10" />
              <line x1="12" y1="8" x2="12" y2="12" />
              <line x1="12" y1="16" x2="12.01" y2="16" />
            </svg>
            <span>{errorMessage}</span>
          </div>
        )}

        {/* Squad Strip with Live Realtime Updates */}
        <SquadStrip squadId={squadId} />

        {/* Completion Moment Banner */}
        {isAllDone && (
          <div className="mt-4 p-4 rounded-2xl bg-accent-tint border border-accent/20 text-center animate-in fade-in duration-300">
            <p className="font-heading font-bold text-base text-accent">
              Day {dayNumber} complete. See you tomorrow.
            </p>
          </div>
        )}

        {/* Task Rows List */}
        <div className="mt-4 space-y-2.5">
          {tasks.map((task) => {
            const isChecked = activeCheckedSet.has(task.id);

            return (
              <div
                key={task.id}
                onClick={() => handleToggleTask(task.id)}
                role="checkbox"
                aria-checked={isChecked}
                tabIndex={0}
                onKeyDown={(e) => {
                  if (e.key === ' ' || e.key === 'Enter') {
                    e.preventDefault();
                    handleToggleTask(task.id);
                  }
                }}
                className={`bg-white rounded-2xl border border-card-border p-4 flex items-center justify-between min-h-[58px] transition-all shadow-2xs cursor-pointer select-none active:scale-[0.99] hover:border-slate-300 ${
                  isChecked ? 'bg-slate-50/70' : ''
                }`}
              >
                {/* Left: Circle Checkbox */}
                <div className="flex items-center flex-1 min-w-0">
                  <div
                    className={`w-6 h-6 rounded-full flex items-center justify-center shrink-0 transition-colors ${
                      isChecked
                        ? 'bg-accent border-2 border-accent'
                        : 'border-2 border-[#CBD5E1] bg-white'
                    }`}
                  >
                    {isChecked && (
                      <svg
                        className="w-3.5 h-3.5 text-white"
                        viewBox="0 0 24 24"
                        fill="none"
                        stroke="currentColor"
                        strokeWidth="3.2"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                      >
                        <polyline points="20 6 9 17 4 12" />
                      </svg>
                    )}
                  </div>

                  {/* Task Label */}
                  <span
                    className={`ml-3.5 text-base font-medium truncate transition-all ${
                      isChecked
                        ? 'text-ink-muted line-through'
                        : 'text-ink'
                    }`}
                  >
                    {task.label}
                  </span>
                </div>

                {/* Right: Reminder Chip / Link matching screenshot 3 */}
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    router.push(`/reminder/${task.id}`);
                  }}
                  className="ml-2 text-xs text-ink-muted hover:text-accent hover:bg-slate-100 py-1.5 px-2.5 rounded-lg transition-colors flex items-center gap-1.5 select-none shrink-0"
                  title="Configure task reminder"
                >
                  <svg
                    className="w-3.5 h-3.5 stroke-current"
                    viewBox="0 0 24 24"
                    fill="none"
                    strokeWidth="2"
                  >
                    <path d="M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9" />
                    <path d="M13.73 21a2 2 0 0 1-3.46 0" />
                  </svg>
                  <span>
                    {task.remind_minutes !== null && task.remind_minutes !== undefined
                      ? (() => {
                          const h = Math.floor(task.remind_minutes / 60);
                          const m = task.remind_minutes % 60;
                          const p = h >= 12 ? 'PM' : 'AM';
                          const h12 = h % 12 === 0 ? 12 : h % 12;
                          const mStr = m < 10 ? `0${m}` : m;
                          return `${h12}:${mStr} ${p}`;
                        })()
                      : 'Remind me'}
                  </span>
                </button>
              </div>
            );
          })}
        </div>
      </main>

      {/* Bottom Navigation */}
      <BottomNav />
    </div>
  );
};
