'use client';

import React, { useEffect, useState, useMemo, useCallback } from 'react';
import { useRouter } from 'next/navigation';
import { createClient } from '@/utils/supabase/client';
import { BottomNav } from '@/components/BottomNav';
import { Logo } from '@/components/Logo';
import { ProgressSkeleton } from '@/components/Skeletons';
import { ErrorMessage } from '@/components/ErrorMessage';
import { EmptyState } from '@/components/EmptyState';
import {
  getCurrentAppDate,
  calculateDayNumber,
  calculateStreakAndGraceDays,
  calculateTasksDonePercent,
  getRequiredTasksCountForDate,
  getChallengeLifecycleStatus,
} from '@/lib/challengeLogic';
import {
  buildArcAnalysisReport,
  type AnalysisTaskInput,
  type AnalysisUrgeInput,
} from '@/lib/arcAnalysis';
import {
  getCachedAuthUser,
  getProgressCache,
  setProgressCache,
  isCacheFresh,
} from '@/lib/appCache';

interface ChallengeData {
  id: string;
  name: string;
  start_date: string;
  length_days: number;
  grace_days_total: number;
  analysis_downloaded_at?: string | null;
}

interface DontDoItem {
  id: string;
  content: string;
}

interface HeatmapDay {
  dayNumber: number;
  dateStr: string;
  status: 'done' | 'partial' | 'today' | 'ahead';
  checksCount: number;
  totalTasks: number;
}

export default function ProgressPage() {
  const router = useRouter();
  const supabase = createClient();

  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [userId, setUserId] = useState<string | null>(null);
  const [challenge, setChallenge] = useState<ChallengeData | null>(null);
  const [tasksCount, setTasksCount] = useState<number>(0);
  const [tasksList, setTasksList] = useState<AnalysisTaskInput[]>([]);
  const [dailyChecks, setDailyChecks] = useState<Record<string, number>>({});
  const [checkedTaskIdsByDate, setCheckedTaskIdsByDate] = useState<Record<string, string[]>>({});
  const [selectedDayNumber, setSelectedDayNumber] = useState<number | null>(null);
  const [rolloverHour, setRolloverHour] = useState<number>(4);
  const [timezone, setTimezone] = useState<string>('UTC');

  // Don't-Do list (point-wise rules)
  const [dontDoItems, setDontDoItems] = useState<DontDoItem[]>([]);
  const [newDontDoText, setNewDontDoText] = useState<string>('');
  const [savingDontDo, setSavingDontDo] = useState<boolean>(false);

  // End-of-challenge detailed analysis popup
  const [urgeLogs, setUrgeLogs] = useState<AnalysisUrgeInput[]>([]);
  const [showAnalysisPopup, setShowAnalysisPopup] = useState<boolean>(false);
  const [analysisDownloaded, setAnalysisDownloaded] = useState<boolean>(false);

  const loadProgressData = useCallback(async (force = false) => {
    setLoadError(null);

    const existingCache = getProgressCache();
    if (existingCache) {
      setUserId(existingCache.userId);
      setChallenge(existingCache.challenge);
      setTasksCount(existingCache.tasksCount);
      setTasksList(existingCache.tasksList || []);
      setDailyChecks(existingCache.dailyChecks);
      setCheckedTaskIdsByDate(existingCache.checkedTaskIdsByDate || {});
      setTimezone(existingCache.timezone);
      setRolloverHour(existingCache.rolloverHour);
      try {
        const localDont = localStorage.getItem(`arc_dont_do_${existingCache.userId}`);
        if (localDont) setDontDoItems(JSON.parse(localDont) as DontDoItem[]);
      } catch {
        // Ignore malformed local storage
      }
      setLoading(false);

      if (!force && isCacheFresh(existingCache.fetchedAt)) {
        return;
      }
    }

    try {
      const user = await getCachedAuthUser(supabase);

      if (!user) {
        if (!existingCache) {
          router.replace('/login');
        }
        return;
      }

      setUserId(user.id);

      const userCache = getProgressCache(user.id);
      if (userCache && !force && isCacheFresh(userCache.fetchedAt)) {
        setLoading(false);
        return;
      }

      // Fetch profile and active challenge in parallel (with fallback if analysis_downloaded_at isn't migrated yet)
      const [profileRes, initialChallengeRes] = await Promise.all([
        supabase
          .from('profiles')
          .select('timezone, day_rollover_hour')
          .eq('id', user.id)
          .maybeSingle(),
        supabase
          .from('challenges')
          .select('id, name, start_date, length_days, grace_days_total, analysis_downloaded_at')
          .eq('owner_id', user.id)
          .order('created_at', { ascending: false })
          .limit(1),
      ]);

      let challengeRes = initialChallengeRes;
      if (initialChallengeRes.error) {
        challengeRes = (await supabase
          .from('challenges')
          .select('id, name, start_date, length_days, grace_days_total')
          .eq('owner_id', user.id)
          .order('created_at', { ascending: false })
          .limit(1)) as typeof initialChallengeRes;
      }

      const tz =
        profileRes.data?.timezone ||
        Intl.DateTimeFormat().resolvedOptions().timeZone ||
        'UTC';
      const rHour = profileRes.data?.day_rollover_hour ?? 4;
      setTimezone(tz);
      setRolloverHour(rHour);

      if (challengeRes.error) {
        console.error('Challenge fetch error:', challengeRes.error.message);
      }

      const challenges = challengeRes.data;
      if (!challenges || challenges.length === 0) {
        router.replace('/new');
        return;
      }

      const activeChallenge = challenges[0] as ChallengeData;
      setChallenge(activeChallenge);

      // Fetch tasks list (with graceful fallbacks), checks, don't-do items, and urge logs in parallel
      const [initialTasksRes, checksRes, dontRes, urgeRes] = await Promise.all([
        supabase
          .from('tasks')
          .select('id, label, position, added_date, phase, place, min_floor, is_first_win')
          .eq('challenge_id', activeChallenge.id)
          .order('position', { ascending: true }),
        supabase
          .from('task_checks')
          .select('id, task_id, date')
          .eq('user_id', user.id)
          .gte('date', activeChallenge.start_date),
        supabase
          .from('dont_do_items')
          .select('id, content')
          .eq('user_id', user.id)
          .order('position', { ascending: true })
          .order('created_at', { ascending: true }),
        supabase
          .from('urge_logs')
          .select('outcome, trigger_tag')
          .eq('user_id', user.id)
          .gte('date', activeChallenge.start_date),
      ]);

      let taskRowsData: AnalysisTaskInput[] =
        (initialTasksRes.data as AnalysisTaskInput[]) || [];

      if (initialTasksRes.error) {
        const addedOnlyRes = await supabase
          .from('tasks')
          .select('id, label, position, added_date')
          .eq('challenge_id', activeChallenge.id)
          .order('position', { ascending: true });

        if (!addedOnlyRes.error) {
          taskRowsData = (addedOnlyRes.data as AnalysisTaskInput[]) || [];
        } else {
          const fallbackTasksRes = await supabase
            .from('tasks')
            .select('id, label, position')
            .eq('challenge_id', activeChallenge.id)
            .order('position', { ascending: true });
          taskRowsData = (fallbackTasksRes.data || []).map((t) => ({
            id: t.id as string,
            label: t.label as string,
            added_date: activeChallenge.start_date,
          }));
        }
      }

      if (!dontRes.error && dontRes.data) {
        const syncedDonts = (dontRes.data as DontDoItem[]).map((d) => ({
          id: d.id,
          content: d.content,
        }));
        setDontDoItems(syncedDonts);
        try {
          localStorage.setItem(`arc_dont_do_${user.id}`, JSON.stringify(syncedDonts));
        } catch {
          // Ignore storage errors
        }
      } else {
        try {
          const localDont = localStorage.getItem(`arc_dont_do_${user.id}`);
          if (localDont) setDontDoItems(JSON.parse(localDont) as DontDoItem[]);
        } catch {
          // Ignore malformed local storage
        }
      }

      if (!urgeRes.error && urgeRes.data) {
        setUrgeLogs(urgeRes.data as AnalysisUrgeInput[]);
      }

      if (checksRes.error) {
        console.error('Checks fetch error:', checksRes.error.message);
      }

      const loadedTasks: AnalysisTaskInput[] = taskRowsData.map((t) => ({
        id: t.id,
        label: t.label,
        added_date: t.added_date || activeChallenge.start_date,
        phase: t.phase ?? null,
        place: t.place ?? null,
        min_floor: t.min_floor ?? null,
        is_first_win: Boolean(t.is_first_win),
      }));
      const tCount = loadedTasks.length;
      setTasksList(loadedTasks);
      setTasksCount(tCount);

      const counts: Record<string, number> = {};
      const idsByDate: Record<string, string[]> = {};
      (checksRes.data || []).forEach((c) => {
        counts[c.date] = (counts[c.date] || 0) + 1;
        if (!idsByDate[c.date]) idsByDate[c.date] = [];
        idsByDate[c.date].push(c.task_id as string);
      });

      setDailyChecks(counts);
      setCheckedTaskIdsByDate(idsByDate);
      setProgressCache({
        userId: user.id,
        challenge: activeChallenge,
        tasksCount: tCount,
        tasksList: loadedTasks,
        dailyChecks: counts,
        checkedTaskIdsByDate: idsByDate,
        timezone: tz,
        rolloverHour: rHour,
      });
    } catch (err: unknown) {
      console.error('Failed to load progress data:', err);
      if (!existingCache) {
        setLoadError('Unable to load progress. Please check your internet connection.');
      }
    } finally {
      setLoading(false);
    }
  }, [router, supabase]);

  useEffect(() => {
    loadProgressData();
  }, [loadProgressData]);

  // Current app date
  const currentAppDate = useMemo(() => {
    return getCurrentAppDate(new Date(), rolloverHour, timezone);
  }, [rolloverHour, timezone]);

  // Day number & lifecycle
  const dayNumber = useMemo(() => {
    if (!challenge) return 1;
    return calculateDayNumber(challenge.start_date, currentAppDate, challenge.length_days);
  }, [challenge, currentAppDate]);

  const lifecycle = useMemo(() => {
    if (!challenge) return null;
    return getChallengeLifecycleStatus(challenge.start_date, currentAppDate, challenge.length_days);
  }, [challenge, currentAppDate]);

  const isChallengeEnd = Boolean(lifecycle && (lifecycle.isLastDay || lifecycle.isCompleted));

  const tasksAddedDates = useMemo(() => {
    if (!challenge || tasksList.length === 0) return undefined;
    return tasksList.map((t) => t.added_date || challenge.start_date);
  }, [challenge, tasksList]);

  // Streak & Grace days
  const streakInfo = useMemo(() => {
    if (!challenge) {
      return { currentStreak: 0, graceDaysRemaining: 2, graceDaysUsed: 0, isTodayComplete: false };
    }
    return calculateStreakAndGraceDays({
      startDateStr: challenge.start_date,
      currentAppDateStr: currentAppDate,
      totalTasksCount: tasksCount,
      tasksAddedDates,
      dailyChecksCount: dailyChecks,
      graceDaysTotal: challenge.grace_days_total ?? 2,
    });
  }, [challenge, currentAppDate, tasksCount, tasksAddedDates, dailyChecks]);

  // Tasks done %
  const tasksDonePercent = useMemo(() => {
    if (!challenge || tasksCount === 0 || dayNumber === 0) return 0;
    return calculateTasksDonePercent({
      startDateStr: challenge.start_date,
      currentAppDateStr: currentAppDate,
      lengthDays: challenge.length_days,
      dailyChecksCount: dailyChecks,
      totalTasksCount: tasksCount,
      tasksAddedDates,
    });
  }, [challenge, tasksCount, tasksAddedDates, dayNumber, dailyChecks, currentAppDate]);

  // Heatmap Days
  const heatmapDays = useMemo<HeatmapDay[]>(() => {
    if (!challenge) return [];

    const days: HeatmapDay[] = [];
    const [sYear, sMonth, sDay] = challenge.start_date.split('-').map(Number);
    const startUtc = Date.UTC(sYear, sMonth - 1, sDay);

    for (let i = 1; i <= challenge.length_days; i++) {
      const dayDate = new Date(startUtc + (i - 1) * 24 * 60 * 60 * 1000);
      const dateStr = dayDate.toISOString().split('T')[0];
      const count = dailyChecks[dateStr] || 0;
      const requiredForDay =
        dateStr > currentAppDate
          ? tasksCount
          : getRequiredTasksCountForDate(
              dateStr,
              challenge.start_date,
              tasksAddedDates,
              tasksCount
            );

      let status: 'done' | 'partial' | 'today' | 'ahead' = 'ahead';

      if (dateStr < currentAppDate) {
        if (requiredForDay > 0 && count >= requiredForDay) {
          status = 'done';
        } else {
          status = 'partial';
        }
      } else if (dateStr === currentAppDate) {
        status = 'today';
      } else {
        status = 'ahead';
      }

      days.push({
        dayNumber: i,
        dateStr,
        status,
        checksCount: count,
        totalTasks: requiredForDay,
      });
    }

    return days;
  }, [challenge, dailyChecks, currentAppDate, tasksCount, tasksAddedDates]);

  // Heatmap Summary Counters
  const heatmapSummary = useMemo(() => {
    let done = 0;
    let partial = 0;
    let ahead = 0;

    heatmapDays.forEach((d) => {
      if (d.status === 'done') done++;
      else if (d.status === 'partial') partial++;
      else if (d.status === 'ahead') ahead++;
      else if (d.status === 'today') {
        if (d.totalTasks > 0 && d.checksCount >= d.totalTasks) done++;
        else partial++;
      }
    });

    return { done, partial, daysToGo: ahead };
  }, [heatmapDays]);

  // Weekly Recap calculation
  const weeklyRecap = useMemo(() => {
    if (!challenge) return null;

    if (dayNumber > 7) {
      const lastCompletedWeek = Math.floor((dayNumber - 1) / 7);
      const weekStartDay = (lastCompletedWeek - 1) * 7 + 1;
      const weekEndDay = lastCompletedWeek * 7;

      let fullyDoneCount = 0;
      const missedDayNumbers: number[] = [];

      for (let i = weekStartDay; i <= weekEndDay; i++) {
        const d = heatmapDays[i - 1];
        if (d && d.totalTasks > 0 && d.checksCount >= d.totalTasks) {
          fullyDoneCount++;
        } else {
          missedDayNumbers.push(i);
        }
      }

      let detail = 'Perfect week!';
      if (missedDayNumbers.length === 1) {
        detail = `Day ${missedDayNumbers[0]} was your only miss.`;
      } else if (missedDayNumbers.length > 1) {
        detail = `Days ${missedDayNumbers.join(', ')} were missed.`;
      }

      return {
        title: `Week ${lastCompletedWeek} recap`,
        boldText: `${fullyDoneCount} of 7 days fully done. ${detail}`,
      };
    } else {
      let fullyDone = 0;
      for (let i = 1; i <= Math.max(1, dayNumber - 1); i++) {
        const d = heatmapDays[i - 1];
        if (d && d.totalTasks > 0 && d.checksCount >= d.totalTasks) {
          fullyDone++;
        }
      }

      return {
        title: 'Week 1 in progress',
        boldText: `${fullyDone} of ${Math.max(1, dayNumber - 1)} completed days fully done.`,
      };
    }
  }, [challenge, dayNumber, heatmapDays]);

  const analysisReport = useMemo(() => {
    if (!challenge) return null;
    return buildArcAnalysisReport({
      challengeName: challenge.name,
      startDateStr: challenge.start_date,
      lengthDays: challenge.length_days,
      currentAppDateStr: currentAppDate,
      graceDaysUsed: streakInfo.graceDaysUsed,
      graceDaysRemaining: streakInfo.graceDaysRemaining,
      currentStreak: streakInfo.currentStreak,
      tasks: tasksList,
      dailyChecks,
      checkedTaskIdsByDate,
      urgeLogs,
      dontDoItems,
    });
  }, [
    challenge,
    currentAppDate,
    streakInfo,
    tasksList,
    dailyChecks,
    checkedTaskIdsByDate,
    urgeLogs,
    dontDoItems,
  ]);

  // Show end-of-challenge download popup every time on the final day / completion until downloaded
  useEffect(() => {
    if (!challenge || !isChallengeEnd) {
      setShowAnalysisPopup(false);
      return;
    }

    let localFlag = false;
    try {
      localFlag = localStorage.getItem(`arc_analysis_downloaded_${challenge.id}`) === '1';
    } catch {
      localFlag = false;
    }

    const doneFlag = Boolean(challenge.analysis_downloaded_at) || localFlag;
    setAnalysisDownloaded(doneFlag);
    setShowAnalysisPopup(!doneFlag);
  }, [challenge, isChallengeEnd]);

  const handleDownloadAnalysis = async () => {
    if (!challenge || !analysisReport) return;

    try {
      const blob = new Blob([analysisReport.reportText], {
        type: 'text/plain;charset=utf-8',
      });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = analysisReport.filename;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
    } catch (err) {
      console.error('Download failed:', err);
      return;
    }

    try {
      localStorage.setItem(`arc_analysis_downloaded_${challenge.id}`, '1');
    } catch {
      // Ignore storage error
    }

    setAnalysisDownloaded(true);
    setShowAnalysisPopup(false);

    // Best-effort DB sync (ignored cleanly if migration column isn't added yet)
    if (navigator.onLine) {
      supabase
        .from('challenges')
        .update({ analysis_downloaded_at: new Date().toISOString() })
        .eq('id', challenge.id)
        .then(() => {}, () => {});
    }
  };

  const handleAddDontDo = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = newDontDoText.trim();
    if (!trimmed) return;

    setSavingDontDo(true);
    const tempId = `local-${Date.now()}`;
    const optimistic = [...dontDoItems, { id: tempId, content: trimmed }];
    setDontDoItems(optimistic);
    setNewDontDoText('');

    if (userId) {
      try {
        localStorage.setItem(`arc_dont_do_${userId}`, JSON.stringify(optimistic));
      } catch {
        // Ignore storage error
      }
    }

    try {
      if (userId && navigator.onLine) {
        const { data, error } = await supabase
          .from('dont_do_items')
          .insert({
            user_id: userId,
            content: trimmed,
            position: dontDoItems.length,
          })
          .select('id, content')
          .single();

        if (!error && data) {
          const synced = optimistic.map((item) =>
            item.id === tempId ? { id: data.id as string, content: data.content as string } : item
          );
          setDontDoItems(synced);
          try {
            localStorage.setItem(`arc_dont_do_${userId}`, JSON.stringify(synced));
          } catch {
            // Ignore storage error
          }
        }
      }
    } finally {
      setSavingDontDo(false);
    }
  };

  const handleRemoveDontDo = async (id: string) => {
    const next = dontDoItems.filter((item) => item.id !== id);
    setDontDoItems(next);

    if (userId) {
      try {
        localStorage.setItem(`arc_dont_do_${userId}`, JSON.stringify(next));
      } catch {
        // Ignore storage error
      }
    }

    if (userId && navigator.onLine && !id.startsWith('local-')) {
      supabase
        .from('dont_do_items')
        .delete()
        .eq('id', id)
        .eq('user_id', userId)
        .then(() => {}, () => {});
    }
  };

  if (loading) {
    return <ProgressSkeleton />;
  }

  if (loadError) {
    return (
      <div className="flex-1 flex flex-col justify-center px-4 sm:px-5 min-h-screen bg-frost max-w-mobile mx-auto w-full pb-[88px]">
        <ErrorMessage message={loadError} onRetry={() => loadProgressData(true)} />
      </div>
    );
  }

  if (!challenge) {
    return (
      <div className="flex-1 flex flex-col justify-center px-4 sm:px-5 min-h-screen bg-frost max-w-mobile mx-auto w-full pb-[88px]">
        <EmptyState
          title="No active challenge"
          description="Start a challenge to begin tracking your transformation heatmap and consistency."
          actionText="Start challenge"
          actionHref="/new"
        />
        <BottomNav />
      </div>
    );
  }

  return (
    <div className="flex-1 flex flex-col justify-between min-h-screen bg-frost max-w-mobile mx-auto w-full pb-[88px]">
      {/* Top Header */}
      <header className="px-4 sm:px-5 pt-6 pb-2">
        <Logo size="sm" showText={true} />
      </header>

      {/* Main Content */}
      <main className="flex-1 px-4 sm:px-5 pt-3">
        {/* Title */}
        <h1 className="font-heading font-bold text-[30px] sm:text-[34px] leading-tight text-ink">
          Progress
        </h1>
        <p className="mt-0.5 text-sm sm:text-base text-ink-muted">
          Day {dayNumber} of {challenge.length_days}
        </p>

        {/* 3 Stat Cards Row */}
        <div className="mt-5 grid grid-cols-3 gap-2.5">
          {/* Stat 1: Current Streak */}
          <div className="bg-white rounded-[20px] border border-[#E2E8F0] p-3 sm:p-3.5 shadow-[0_6px_24px_-8px_rgba(15,27,45,0.06)]">
            <p className="font-heading font-bold text-xl sm:text-2xl text-ink leading-tight">
              {streakInfo.currentStreak} days
            </p>
            <p className="text-[11px] sm:text-xs text-ink-muted mt-1 leading-tight">
              Current streak
            </p>
          </div>

          {/* Stat 2: Tasks Done % */}
          <div className="bg-white rounded-[20px] border border-[#E2E8F0] p-3 sm:p-3.5 shadow-[0_6px_24px_-8px_rgba(15,27,45,0.06)]">
            <p className="font-heading font-bold text-xl sm:text-2xl text-ink leading-tight">
              {tasksDonePercent}%
            </p>
            <p className="text-[11px] sm:text-xs text-ink-muted mt-1 leading-tight">
              Tasks done
            </p>
          </div>

          {/* Stat 3: Grace Days Left */}
          <div className="bg-white rounded-[20px] border border-[#E2E8F0] p-3 sm:p-3.5 shadow-[0_6px_24px_-8px_rgba(15,27,45,0.06)]">
            <p className="font-heading font-bold text-xl sm:text-2xl text-ink leading-tight">
              {streakInfo.graceDaysRemaining} left
            </p>
            <p className="text-[11px] sm:text-xs text-ink-muted mt-1 leading-tight">
              Grace days
            </p>
          </div>
        </div>

        {/* Heatmap Card */}
        <div className="mt-4 bg-white rounded-[20px] border border-[#E2E8F0] p-4 sm:p-5 shadow-[0_6px_24px_-8px_rgba(15,27,45,0.06)]">
          {/* Header */}
          <div className="flex items-center justify-between mb-4">
            <h3 className="font-heading font-bold text-base text-ink">
              {challenge.length_days}-day map
            </h3>
            <span className="text-xs text-ink-muted">
              Day 1 to Day {challenge.length_days}
            </span>
          </div>

          {/* 10-column CSS Grid */}
          <div className="grid grid-cols-10 gap-1 sm:gap-2">
            {heatmapDays.map((day) => {
              const isSelected = selectedDayNumber === day.dayNumber;
              return (
                <button
                  key={day.dayNumber}
                  type="button"
                  onClick={() =>
                    setSelectedDayNumber((prev) =>
                      prev === day.dayNumber ? null : day.dayNumber
                    )
                  }
                  aria-label={`Day ${day.dayNumber} (${day.dateStr}): ${day.checksCount} of ${day.totalTasks} tasks done`}
                  aria-pressed={isSelected}
                  title={`Day ${day.dayNumber}: ${day.checksCount}/${day.totalTasks} done`}
                  className={`aspect-square rounded-[6px] sm:rounded-[8px] transition-all flex items-center justify-center focus-visible:ring-2 focus-visible:ring-accent ${
                    day.status === 'done'
                      ? 'bg-accent'
                      : day.status === 'partial'
                      ? 'bg-[#9DB6F2]'
                      : day.status === 'today'
                      ? 'border-2 border-accent bg-white shadow-2xs'
                      : 'bg-[#EEF2F6]'
                  } ${isSelected ? 'ring-2 ring-ink ring-offset-1 scale-105' : ''}`}
                />
              );
            })}
          </div>

          {/* Selected Day Task Breakdown */}
          {selectedDayNumber !== null && (() => {
            const selectedDay = heatmapDays[selectedDayNumber - 1];
            if (!selectedDay) return null;
            const checkedSet = new Set(checkedTaskIdsByDate[selectedDay.dateStr] || []);

            return (
              <div className="mt-4 p-3.5 rounded-xl bg-frost border border-card-border space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <p className="font-heading font-bold text-sm text-ink">
                      Day {selectedDay.dayNumber} · {selectedDay.dateStr}
                    </p>
                    <p className="text-xs text-ink-muted">
                      {selectedDay.status === 'ahead'
                        ? 'Upcoming day'
                        : `${selectedDay.checksCount} of ${selectedDay.totalTasks} tasks completed`}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setSelectedDayNumber(null)}
                    className="text-xs font-semibold text-accent hover:underline px-2 py-1"
                  >
                    Close
                  </button>
                </div>

                {tasksList.length > 0 && selectedDay.status !== 'ahead' && (
                  <ul className="space-y-1.5">
                    {tasksList
                      .filter(
                        (t) =>
                          (t.added_date || challenge.start_date) <= selectedDay.dateStr
                      )
                      .map((t) => {
                        const done = checkedSet.has(t.id);
                        return (
                          <li
                            key={t.id}
                            className="flex items-center gap-2 text-xs text-ink"
                          >
                            <span
                              className={`w-4 h-4 rounded-full flex items-center justify-center shrink-0 ${
                                done
                                  ? 'bg-accent text-white'
                                  : 'border border-[#CBD5E1] bg-white text-transparent'
                              }`}
                            >
                              ✓
                            </span>
                            <span className={done ? 'font-medium' : 'text-ink-muted'}>
                              {t.label}
                            </span>
                          </li>
                        );
                      })}
                  </ul>
                )}
              </div>
            );
          })()}

          {/* Legend */}
          <div className="mt-4 pt-3 border-t border-card-border/60 flex items-center justify-between text-xs text-ink-muted">
            <div className="flex items-center gap-1.5">
              <div className="w-3.5 h-3.5 rounded-[4px] bg-accent" />
              <span>Done</span>
            </div>
            <div className="flex items-center gap-1.5">
              <div className="w-3.5 h-3.5 rounded-[4px] bg-[#9DB6F2]" />
              <span>Partial</span>
            </div>
            <div className="flex items-center gap-1.5">
              <div className="w-3.5 h-3.5 rounded-[4px] border-2 border-accent bg-white" />
              <span>Today</span>
            </div>
            <div className="flex items-center gap-1.5">
              <div className="w-3.5 h-3.5 rounded-[4px] bg-[#EEF2F6]" />
              <span>Ahead</span>
            </div>
          </div>

          {/* Text Summary line */}
          <p className="mt-3 text-xs text-ink-muted">
            {heatmapSummary.done} done, {heatmapSummary.partial} partial,{' '}
            {heatmapSummary.daysToGo} days to go.
          </p>
        </div>

        {/* Weekly Recap Card */}
        {weeklyRecap && (
          <div className="mt-4 bg-white rounded-[20px] border border-[#E2E8F0] p-4 sm:p-5 shadow-[0_6px_24px_-8px_rgba(15,27,45,0.06)]">
            <div className="flex items-center justify-between gap-2">
              <h3 className="font-heading font-bold text-base text-ink">
                {weeklyRecap.title}
              </h3>
              {isChallengeEnd && analysisReport && (
                <button
                  type="button"
                  onClick={handleDownloadAnalysis}
                  className="text-xs font-semibold text-accent hover:underline min-h-[36px] px-1"
                >
                  {analysisDownloaded ? 'Download again' : 'Download analysis'}
                </button>
              )}
            </div>
            <p className="mt-2 text-sm text-ink leading-snug">
              {weeklyRecap.boldText}
            </p>
          </div>
        )}

        {/* Don't-Do List (Point-Wise Notes) */}
        <section
          aria-label="Don't-Do List"
          className="mt-4 bg-white rounded-[20px] border border-[#E2E8F0] p-4 sm:p-5 shadow-[0_6px_24px_-8px_rgba(15,27,45,0.06)]"
        >
          <div className="flex items-center justify-between gap-2">
            <h3 className="font-heading font-bold text-base text-ink">
              Don&rsquo;t-Do List
            </h3>
            <span className="text-xs text-ink-muted">
              {dontDoItems.length} {dontDoItems.length === 1 ? 'rule' : 'rules'}
            </span>
          </div>

          {dontDoItems.length > 0 ? (
            <ol className="mt-3 space-y-2">
              {dontDoItems.map((item, idx) => (
                <li
                  key={item.id}
                  className="flex items-center justify-between gap-2 rounded-xl bg-frost px-3.5 py-2.5 border border-[#E2E8F0]/70"
                >
                  <div className="flex items-start gap-2.5 min-w-0 flex-1">
                    <span className="text-xs font-bold text-ink-muted mt-0.5 shrink-0">
                      {idx + 1}.
                    </span>
                    <span className="text-sm text-ink break-words leading-snug">
                      {item.content}
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => handleRemoveDontDo(item.id)}
                    aria-label={`Remove ${item.content}`}
                    className="w-9 h-11 flex items-center justify-center rounded-lg text-ink-muted hover:text-red-600 hover:bg-red-50 transition-colors shrink-0"
                  >
                    <svg
                      className="w-4 h-4 stroke-current"
                      viewBox="0 0 24 24"
                      fill="none"
                      strokeWidth="2.2"
                      strokeLinecap="round"
                    >
                      <line x1="18" y1="6" x2="6" y2="18" />
                      <line x1="6" y1="6" x2="18" y2="18" />
                    </svg>
                  </button>
                </li>
              ))}
            </ol>
          ) : (
            <p className="mt-2.5 text-xs text-ink-muted">
              Add things you will not do during this Arc.
            </p>
          )}

          <form onSubmit={handleAddDontDo} className="mt-3 flex items-center gap-2">
            <input
              type="text"
              value={newDontDoText}
              onChange={(e) => setNewDontDoText(e.target.value)}
              maxLength={140}
              placeholder="e.g. No Instagram after 9 PM"
              aria-label="Add something not to do"
              className="flex-1 min-w-0 h-[44px] px-3.5 rounded-xl bg-frost border border-[#CBD5E1] text-sm text-ink placeholder:text-[#94A3B8] focus:border-accent focus:ring-1 focus:ring-accent outline-none"
            />
            <button
              type="submit"
              disabled={savingDontDo || !newDontDoText.trim()}
              className="h-[44px] px-4 rounded-xl bg-ink hover:bg-slate-800 text-white text-xs font-semibold disabled:opacity-40 transition-colors shrink-0 min-h-touch"
            >
              Add
            </button>
          </form>
        </section>
      </main>

      {/* End-of-Challenge Analysis Download Popup */}
      {showAnalysisPopup && analysisReport && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="arc-analysis-modal-title"
          className="fixed inset-0 z-50 bg-[#0F1B2D]/45 backdrop-blur-xs flex items-center justify-center p-4"
        >
          <div className="w-full max-w-[360px] bg-white rounded-[24px] border border-[#E2E8F0] p-5 shadow-xl space-y-4">
            <div className="flex items-start justify-between gap-3">
              <div>
                <span className="inline-block text-[11px] font-bold uppercase tracking-wider text-accent bg-accent-tint px-2.5 py-0.5 rounded-full">
                  {lifecycle?.isCompleted ? 'Arc Complete' : `Day ${challenge.length_days} Complete`}
                </span>
                <h2
                  id="arc-analysis-modal-title"
                  className="mt-2 font-heading font-bold text-xl text-ink leading-tight"
                >
                  Download your Arc analysis
                </h2>
                <p className="mt-1 text-xs text-ink-muted">
                  Full {challenge.length_days}-day breakdown of streaks, weekly score, habits, and Urge SOS stats.
                </p>
              </div>
            </div>

            <div className="grid grid-cols-3 gap-2">
              <div className="rounded-xl bg-frost p-2.5 text-center border border-[#E2E8F0]">
                <p className="font-heading font-bold text-base text-ink">
                  {analysisReport.overallPercent}%
                </p>
                <p className="text-[11px] text-ink-muted">Overall</p>
              </div>
              <div className="rounded-xl bg-frost p-2.5 text-center border border-[#E2E8F0]">
                <p className="font-heading font-bold text-base text-ink">
                  {analysisReport.fullyDoneDays}/{challenge.length_days}
                </p>
                <p className="text-[11px] text-ink-muted">Full days</p>
              </div>
              <div className="rounded-xl bg-frost p-2.5 text-center border border-[#E2E8F0]">
                <p className="font-heading font-bold text-base text-ink">
                  {analysisReport.bestStreak}d
                </p>
                <p className="text-[11px] text-ink-muted">Best streak</p>
              </div>
            </div>

            <div className="space-y-2 pt-1">
              <button
                type="button"
                onClick={handleDownloadAnalysis}
                className="w-full h-[46px] rounded-xl bg-accent hover:bg-accent-hover text-white font-semibold text-sm transition-colors flex items-center justify-center gap-2 min-h-touch"
              >
                <svg
                  className="w-4 h-4 stroke-current"
                  viewBox="0 0 24 24"
                  fill="none"
                  strokeWidth="2.2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                >
                  <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
                  <polyline points="7 10 12 15 17 10" />
                  <line x1="12" y1="15" x2="12" y2="3" />
                </svg>
                <span>Download Analysis</span>
              </button>
              <button
                type="button"
                onClick={() => setShowAnalysisPopup(false)}
                className="w-full h-[44px] rounded-xl border border-[#E2E8F0] bg-white hover:bg-frost text-ink-muted font-semibold text-xs transition-colors min-h-touch"
              >
                Not now
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Bottom Navigation */}
      <BottomNav />
    </div>
  );
}
