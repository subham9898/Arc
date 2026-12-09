'use client';

import React, { useEffect, useState, useMemo, useCallback } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { createClient } from '@/utils/supabase/client';
import { BottomNav } from '@/components/BottomNav';
import { Logo } from '@/components/Logo';
import { Avatar } from '@/components/Avatar';
import { SquadStrip } from '@/components/SquadStrip';
import { TodaySkeleton } from '@/components/Skeletons';
import { ErrorMessage } from '@/components/ErrorMessage';
import { EmptyState } from '@/components/EmptyState';
import {
  getCurrentAppDate,
  getYesterdayDate,
  isBackfillAllowed,
  calculateDayNumber,
  calculateStreakAndGraceDays,
  getGraceShieldStatus,
  getChallengeLifecycleStatus,
} from '@/lib/challengeLogic';
import {
  loadTodayFromCache,
  saveTodayToCache,
  queueOfflineAction,
  syncOfflineQueue,
} from '@/lib/offlineSync';
import {
  getCachedAuthUser,
  getTodayCache,
  setTodayCache,
  isCacheFresh,
  updateTodayChecksInCache,
  updateTodayTasksOrderInCache,
  addTaskToTodayCache,
  clearAllAppCaches,
} from '@/lib/appCache';
import { fetchActiveSquadForUser } from '@/lib/squadService';
import {
  initializeNativeAlarms,
  scheduleGraceShieldAlert,
  cancelGraceShieldAlert,
} from '@/lib/nativeAlarms';

interface TaskItem {
  id: string;
  label: string;
  position: number;
  remind_minutes: number | null;
  remind_style: string;
  added_date?: string | null;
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
  const [loadError, setLoadError] = useState<string | null>(null);
  const [userEmail, setUserEmail] = useState<string | null>(null);
  const [userId, setUserId] = useState<string | null>(null);
  const [displayName, setDisplayName] = useState<string | null>(null);
  const [avatarUrl, setAvatarUrl] = useState<string | null>(null);
  const [squadId, setSquadId] = useState<string | null>(null);
  const [challenge, setChallenge] = useState<ChallengeData | null>(null);
  const [tasks, setTasks] = useState<TaskItem[]>([]);
  const [checksByDate, setChecksByDate] = useState<Record<string, Set<string>>>({});

  const [isReordering, setIsReordering] = useState<boolean>(false);
  const [dragIndex, setDragIndex] = useState<number | null>(null);
  const [savingOrder, setSavingOrder] = useState<boolean>(false);

  // Mid-challenge add task state (adding allowed, removing remains locked)
  const [isAddingTask, setIsAddingTask] = useState<boolean>(false);
  const [newTaskLabel, setNewTaskLabel] = useState<string>('');
  const [addingTaskSaving, setAddingTaskSaving] = useState<boolean>(false);
  
  const [rolloverHour, setRolloverHour] = useState<number>(4);
  const [userTimezone, setUserTimezone] = useState<string>('UTC');
  const [viewDateMode, setViewDateMode] = useState<'today' | 'yesterday'>('today');
  
  const [actionError, setActionError] = useState<string | null>(null);
  const [isOffline, setIsOffline] = useState<boolean>(false);
  const [syncedNotice, setSyncedNotice] = useState<string | null>(null);
  const [shareToast, setShareToast] = useState<boolean>(false);
  const [receivedNudges, setReceivedNudges] = useState<Array<{ id: string; senderName: string }>>([]);
  const [nudgesDismissed, setNudgesDismissed] = useState<boolean>(false);

  // Monitor online / offline status
  useEffect(() => {
    setIsOffline(!navigator.onLine);

    const handleOnline = async () => {
      setIsOffline(false);
      const synced = await syncOfflineQueue(supabase);
      if (synced > 0) {
        setSyncedNotice(`Synced ${synced} offline check${synced > 1 ? 's' : ''}!`);
        setTimeout(() => setSyncedNotice(null), 3500);
      }
    };

    const handleOffline = () => {
      setIsOffline(true);
    };

    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);

    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, [supabase]);

  // Load today data with SWR memory + offline cache fallback
  const loadTodayData = useCallback(async (force = false) => {
    setLoadError(null);

    // 1. Hydrate immediately from fast SWR cache or offline fallback
    const swrCached = getTodayCache();
    const offlineCached = loadTodayFromCache();

    if (swrCached) {
      const setsMap: Record<string, Set<string>> = {};
      Object.keys(swrCached.checksByDate).forEach((d) => {
        setsMap[d] = new Set(swrCached.checksByDate[d]);
      });
      setUserId(swrCached.userId);
      setUserEmail(swrCached.userEmail);
      setDisplayName(swrCached.displayName || null);
      setAvatarUrl(swrCached.avatarUrl || null);
      setUserTimezone(swrCached.timezone);
      setRolloverHour(swrCached.rolloverHour);
      setSquadId(swrCached.squadId);
      setChallenge(swrCached.challenge);
      setTasks(swrCached.tasks);
      setChecksByDate(setsMap);
      setLoading(false);

      if (!force && isCacheFresh(swrCached.fetchedAt)) {
        return;
      }
    } else if (offlineCached.challenge) {
      setChallenge(offlineCached.challenge);
      setTasks(offlineCached.tasks);
      setChecksByDate(offlineCached.checksByDate);
      setLoading(false);
    }

    try {
      const user = await getCachedAuthUser(supabase);

      if (!user) {
        if (!swrCached && !offlineCached.challenge) {
          router.replace('/login');
          return;
        }
      } else {
        const emailLabel = user.email ?? 'Member';
        setUserEmail(emailLabel);
        setUserId(user.id);

        const userSwr = getTodayCache(user.id);
        if (userSwr && !force && isCacheFresh(userSwr.fetchedAt)) {
          setLoading(false);
          return;
        }

        // Start squad lookup in background so it never blocks rendering Today's tasks
        let resolvedSquadId: string | null = userSwr?.squadId ?? null;
        fetchActiveSquadForUser(supabase, user)
          .then((activeSquad) => {
            resolvedSquadId = activeSquad?.id ?? null;
            setSquadId(resolvedSquadId);
            const latestToday = getTodayCache(user.id);
            if (latestToday && latestToday.squadId !== resolvedSquadId) {
              setTodayCache({ ...latestToday, squadId: resolvedSquadId });
            }
          })
          .catch((err) => {
            console.warn('Squad lookup note:', err);
          });

        // Fetch profile and latest challenge in parallel (graceful fallback if avatar_url migration not run yet)
        const profileQuery = supabase
          .from('profiles')
          .select('display_name, username, avatar_url, timezone, day_rollover_hour')
          .eq('id', user.id)
          .maybeSingle();

        const [initialProfileRes, challengeRes] = await Promise.all([
          profileQuery,
          supabase
            .from('challenges')
            .select('id, name, start_date, length_days, grace_days_total')
            .eq('owner_id', user.id)
            .order('created_at', { ascending: false })
            .limit(1),
        ]);

        let profileData: {
          display_name?: string | null;
          username?: string | null;
          avatar_url?: string | null;
          timezone?: string | null;
          day_rollover_hour?: number | null;
        } | null = initialProfileRes.data;

        if (initialProfileRes.error && initialProfileRes.error.message.includes('avatar_url')) {
          const fallbackRes = await supabase
            .from('profiles')
            .select('display_name, username, timezone, day_rollover_hour')
            .eq('id', user.id)
            .maybeSingle();
          profileData = fallbackRes.data;
        }

        const tz =
          profileData?.timezone ||
          Intl.DateTimeFormat().resolvedOptions().timeZone ||
          'UTC';
        const rHour = profileData?.day_rollover_hour ?? 4;
        const resolvedName =
          profileData?.display_name ||
          profileData?.username ||
          emailLabel.split('@')[0] ||
          'Member';
        const resolvedAvatar = profileData?.avatar_url || null;

        setDisplayName(resolvedName);
        setAvatarUrl(resolvedAvatar);
        setUserTimezone(tz);
        setRolloverHour(rHour);

        if (challengeRes.error) {
          console.error('Challenge fetch error:', challengeRes.error.message);
        }

        const challenges = challengeRes.data;
        if (!challenges || challenges.length === 0) {
          router.replace('/new');
          return;
        }

        const activeChallenge = challenges[0];
        setChallenge(activeChallenge);

        // Fetch tasks and checks in parallel (graceful fallback if added_date migration hasn't run yet)
        const [initialTaskRes, checkRes] = await Promise.all([
          supabase
            .from('tasks')
            .select('id, label, position, remind_minutes, remind_style, added_date')
            .eq('challenge_id', activeChallenge.id)
            .order('position', { ascending: true }),
          supabase
            .from('task_checks')
            .select('id, task_id, date')
            .eq('user_id', user.id)
            .gte('date', activeChallenge.start_date),
        ]);

        let currentTasks: TaskItem[] = (initialTaskRes.data as TaskItem[]) || [];

        if (initialTaskRes.error && initialTaskRes.error.message.includes('added_date')) {
          const fallbackTaskRes = await supabase
            .from('tasks')
            .select('id, label, position, remind_minutes, remind_style')
            .eq('challenge_id', activeChallenge.id)
            .order('position', { ascending: true });
          currentTasks = (fallbackTaskRes.data || []).map((t) => ({
            ...(t as TaskItem),
            added_date: activeChallenge.start_date,
          }));
        } else if (initialTaskRes.error) {
          console.error('Tasks fetch error:', initialTaskRes.error.message);
        }

        if (checkRes.error) {
          console.error('Checks fetch error:', checkRes.error.message);
        }

        setTasks(currentTasks);

        const dateMap: Record<string, Set<string>> = {};
        const serializableDateMap: Record<string, string[]> = {};

        (checkRes.data || []).forEach((c: TaskCheckItem) => {
          if (!dateMap[c.date]) {
            dateMap[c.date] = new Set<string>();
            serializableDateMap[c.date] = [];
          }
          dateMap[c.date].add(c.task_id);
          serializableDateMap[c.date].push(c.task_id);
        });

        setChecksByDate(dateMap);

        saveTodayToCache({
          challenge: activeChallenge,
          tasks: currentTasks,
          checksByDate: serializableDateMap,
        });
        setTodayCache({
          userId: user.id,
          userEmail: emailLabel,
          displayName: resolvedName,
          avatarUrl: resolvedAvatar,
          timezone: tz,
          rolloverHour: rHour,
          squadId: resolvedSquadId,
          challenge: activeChallenge,
          tasks: currentTasks,
          checksByDate: serializableDateMap,
        });
      }
    } catch (err: unknown) {
      console.error('Failed to load Today data from network:', err);
      if (!swrCached && !offlineCached.challenge) {
        setLoadError('Unable to connect. Please check your internet connection and try again.');
      }
    } finally {
      setLoading(false);
    }
  }, [router, supabase]);

  useEffect(() => {
    loadTodayData();
    initializeNativeAlarms((tId) => {
      handleToggleTask(tId);
    });
  }, [loadTodayData]);

  // Compute application dates
  const todayAppDate = useMemo(() => {
    return getCurrentAppDate(new Date(), rolloverHour, userTimezone);
  }, [rolloverHour, userTimezone]);

  // Fetch today's received Squad nudges and subscribe to real-time nudges
  useEffect(() => {
    if (!userId || !todayAppDate) return;
    let active = true;

    async function fetchReceivedNudges() {
      try {
        const { data: nudgeRows, error } = await supabase
          .from('nudges')
          .select('id, from_user')
          .eq('to_user', userId)
          .eq('date', todayAppDate);

        if (error || !nudgeRows || nudgeRows.length === 0) {
          if (active) setReceivedNudges([]);
          return;
        }

        const senderIds = Array.from(new Set(nudgeRows.map((n) => n.from_user as string)));
        const { data: senderProfiles } = await supabase
          .from('profiles')
          .select('id, display_name, username')
          .in('id', senderIds);

        const nameMap = new Map(
          (senderProfiles || []).map((p) => [
            p.id as string,
            (p.display_name as string) || (p.username as string) || 'Squad mate',
          ])
        );

        if (active) {
          setReceivedNudges(
            nudgeRows.map((n) => ({
              id: n.id as string,
              senderName: nameMap.get(n.from_user as string) || 'Squad mate',
            }))
          );
        }
      } catch {
        // Non-fatal
      }
    }

    fetchReceivedNudges();

    const nudgeChannel = supabase
      .channel(`nudges-${userId}`)
      .on(
        'postgres_changes',
        {
          event: 'INSERT',
          schema: 'public',
          table: 'nudges',
          filter: `to_user=eq.${userId}`,
        },
        () => {
          setNudgesDismissed(false);
          fetchReceivedNudges();
        }
      )
      .subscribe();

    return () => {
      active = false;
      supabase.removeChannel(nudgeChannel);
    };
  }, [userId, todayAppDate, supabase]);

  const yesterdayAppDate = useMemo(() => {
    return getYesterdayDate(todayAppDate);
  }, [todayAppDate]);

  const backfillAllowed = useMemo(() => {
    return isBackfillAllowed(new Date(), userTimezone);
  }, [userTimezone]);

  const activeDateStr = viewDateMode === 'today' ? todayAppDate : yesterdayAppDate;

  // Day number & challenge lifecycle
  const dayNumber = useMemo(() => {
    if (!challenge) return 1;
    return calculateDayNumber(challenge.start_date, todayAppDate, challenge.length_days);
  }, [challenge, todayAppDate]);

  const lifecycle = useMemo(() => {
    if (!challenge) return null;
    return getChallengeLifecycleStatus(challenge.start_date, todayAppDate, challenge.length_days);
  }, [challenge, todayAppDate]);

  const tasksAddedDates = useMemo(() => {
    if (!challenge || tasks.length === 0) return undefined;
    return tasks.map((t) => t.added_date || challenge.start_date);
  }, [challenge, tasks]);

  // Visible tasks for the currently viewed date (backfill hides tasks added today)
  const visibleTasks = useMemo(() => {
    if (!challenge) return tasks;
    if (viewDateMode === 'today') return tasks;
    return tasks.filter(
      (t) => (t.added_date || challenge.start_date) <= activeDateStr
    );
  }, [challenge, tasks, viewDateMode, activeDateStr]);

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
      tasksAddedDates,
      dailyChecksCount: counts,
      graceDaysTotal: challenge.grace_days_total ?? 2,
    });
  }, [challenge, tasks.length, tasksAddedDates, checksByDate, todayAppDate]);

  const activeCheckedSet = useMemo(() => {
    return checksByDate[activeDateStr] || new Set<string>();
  }, [checksByDate, activeDateStr]);

  const doneCount = useMemo(() => {
    if (visibleTasks.length === 0) return 0;
    return visibleTasks.filter((t) => activeCheckedSet.has(t.id)).length;
  }, [visibleTasks, activeCheckedSet]);
  const totalCount = visibleTasks.length;
  const progressPercent = totalCount > 0 ? Math.round((doneCount / totalCount) * 100) : 0;
  const isAllDone = totalCount > 0 && doneCount === totalCount;

  // Grace Shield status
  const graceShield = useMemo(() => {
    return getGraceShieldStatus({
      now: new Date(),
      rolloverHour,
      timeZone: userTimezone,
      totalTasks: totalCount,
      doneCount,
      graceDaysRemaining: streakInfo.graceDaysRemaining,
      graceDaysTotal: challenge?.grace_days_total ?? 2,
      dayNumber,
    });
  }, [rolloverHour, userTimezone, totalCount, doneCount, streakInfo.graceDaysRemaining, challenge, dayNumber]);

  // Synchronize Grace Shield native alert
  useEffect(() => {
    if (isAllDone) {
      cancelGraceShieldAlert();
    } else if (graceShield.shouldShowWarning) {
      scheduleGraceShieldAlert(graceShield.undoneCount);
    }
  }, [isAllDone, graceShield.shouldShowWarning, graceShield.undoneCount]);

  // Share Day Lock-in to clipboard
  const handleShareLockIn = async () => {
    if (!challenge) return;
    const text = `Day ${dayNumber} of ${challenge.length_days} locked in on Arc! 🔥 ${streakInfo.currentStreak}-day streak · ${streakInfo.graceDaysRemaining} grace days left. Show up every day.`;
    try {
      await navigator.clipboard.writeText(text);
      setShareToast(true);
      setTimeout(() => setShareToast(false), 3000);
    } catch {
      // Fallback
    }
  };

  // Next reminder text
  const nextReminderText = useMemo(() => {
    if (tasks.length === 0) return null;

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

    const upcomingTasks = tasks.filter((t) => {
      if (t.remind_minutes === null || t.remind_minutes === undefined) return false;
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

  // Formatted date string for header
  const formattedHeaderDate = useMemo(() => {
    const [y, m, d] = activeDateStr.split('-').map(Number);
    const dateObj = new Date(Date.UTC(y, m - 1, d, 12, 0, 0));
    return new Intl.DateTimeFormat('en-GB', {
      weekday: 'long',
      day: 'numeric',
      month: 'short',
    }).format(dateObj);
  }, [activeDateStr]);

  // Optimistic Toggle Handler with Offline Queue Sync
  const handleToggleTask = async (taskId: string) => {
    setActionError(null);
    const isCurrentlyChecked = activeCheckedSet.has(taskId);

    // 1. Optimistic Update
    const nextCheckedSet = new Set(activeCheckedSet);

    if (isCurrentlyChecked) {
      nextCheckedSet.delete(taskId);
    } else {
      nextCheckedSet.add(taskId);
    }

    const nextDateMap = {
      ...checksByDate,
      [activeDateStr]: nextCheckedSet,
    };
    setChecksByDate(nextDateMap);

    if (userId) {
      updateTodayChecksInCache(userId, nextDateMap);
    }

    // 2. Persist or queue offline
    if (userId) {
      if (!navigator.onLine) {
        queueOfflineAction({
          type: isCurrentlyChecked ? 'uncheck' : 'check',
          taskId,
          userId,
          date: activeDateStr,
        });
        return;
      }

      try {
        if (isCurrentlyChecked) {
          const { error } = await supabase
            .from('task_checks')
            .delete()
            .eq('task_id', taskId)
            .eq('user_id', userId)
            .eq('date', activeDateStr);

          if (error) throw error;
        } else {
          const { error } = await supabase.from('task_checks').insert({
            task_id: taskId,
            user_id: userId,
            date: activeDateStr,
          });

          if (error) throw error;
        }
      } catch (err: unknown) {
        console.error('Failed to update task check online, queuing offline:', err);
        queueOfflineAction({
          type: isCurrentlyChecked ? 'uncheck' : 'check',
          taskId,
          userId,
          date: activeDateStr,
        });
        setActionError('Saved offline. Changes will sync when reconnected.');
      }
    }
  };

  // Handle ?markDone=<taskId> deep link from notification action fallback
  useEffect(() => {
    if (loading || typeof window === 'undefined' || tasks.length === 0) return;
    const params = new URLSearchParams(window.location.search);
    const markDoneId = params.get('markDone');
    if (!markDoneId) return;

    const cleanUrl = window.location.pathname;
    window.history.replaceState({}, '', cleanUrl);

    if (tasks.some((t) => t.id === markDoneId) && !activeCheckedSet.has(markDoneId)) {
      handleToggleTask(markDoneId);
    }
  }, [loading, tasks, activeCheckedSet]);

  // Task reordering handler (drag or Up/Down buttons)
  const handleMoveTask = async (fromIndex: number, toIndex: number) => {
    if (
      !challenge ||
      fromIndex === toIndex ||
      fromIndex < 0 ||
      toIndex < 0 ||
      fromIndex >= tasks.length ||
      toIndex >= tasks.length
    ) {
      return;
    }

    setActionError(null);
    const previousTasks = tasks;
    const reordered = [...tasks];
    const [moved] = reordered.splice(fromIndex, 1);
    reordered.splice(toIndex, 0, moved);

    const updatedWithPositions = reordered.map((t, idx) => ({
      ...t,
      position: idx,
    }));

    setTasks(updatedWithPositions);
    updateTodayTasksOrderInCache(updatedWithPositions);

    if (!navigator.onLine) {
      setActionError('Reordered locally. Reconnect before saving order permanently.');
      return;
    }

    setSavingOrder(true);
    try {
      const taskIds = updatedWithPositions.map((t) => t.id);
      const { error: rpcErr } = await supabase.rpc('reorder_challenge_tasks', {
        p_challenge_id: challenge.id,
        p_task_ids: taskIds,
      });

      if (rpcErr) {
        // Fallback if new RPC migration has not been run yet
        const msgLower = rpcErr.message.toLowerCase();
        if (
          rpcErr.code === '42883' ||
          rpcErr.code === 'PGRST202' ||
          msgLower.includes('could not find the function') ||
          msgLower.includes('does not exist')
        ) {
          for (const item of updatedWithPositions) {
            const { error: updErr } = await supabase
              .from('tasks')
              .update({ position: item.position })
              .eq('id', item.id);
            if (updErr) throw updErr;
          }
        } else {
          throw rpcErr;
        }
      }
    } catch (err: unknown) {
      console.error('Reorder failed:', err);
      setTasks(previousTasks);
      updateTodayTasksOrderInCache(previousTasks);
      const msg = err instanceof Error ? err.message : '';
      if (msg.toLowerCase().includes('locked')) {
        setActionError(
          'Database trigger still blocks reordering. Run supabase/migrations/20261208000000_profile_avatars_and_task_reorder.sql in Supabase SQL Editor.'
        );
      } else {
        setActionError('Could not save task order. Please try again.');
      }
    } finally {
      setSavingOrder(false);
    }
  };

  // Add new task during active challenge (cannot remove existing tasks)
  const handleAddMidChallengeTask = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!challenge || !userId) return;

    const trimmed = newTaskLabel.trim();
    if (!trimmed) return;
    if (tasks.length >= 10) {
      setActionError('You can have at most 10 daily tasks.');
      return;
    }

    setActionError(null);
    setAddingTaskSaving(true);

    try {
      const { data: rpcData, error: rpcError } = await supabase.rpc('add_challenge_task', {
        p_challenge_id: challenge.id,
        p_label: trimmed,
        p_added_date: todayAppDate,
      });

      let createdTask: TaskItem | null = null;

      if (!rpcError && rpcData) {
        const row = Array.isArray(rpcData) ? rpcData[0] : rpcData;
        if (row?.id) {
          createdTask = row as TaskItem;
        }
      } else if (rpcError) {
        const msgLower = rpcError.message.toLowerCase();
        if (
          rpcError.code === '42883' ||
          rpcError.code === 'PGRST202' ||
          msgLower.includes('could not find the function') ||
          msgLower.includes('does not exist')
        ) {
          // Fallback if RPC migration not yet run
          const nextPos = tasks.length > 0 ? Math.max(...tasks.map((t) => t.position)) + 1 : 0;
          const { data: inserted, error: insErr } = await supabase
            .from('tasks')
            .insert({
              challenge_id: challenge.id,
              label: trimmed,
              position: nextPos,
              remind_style: 'notification',
              skip_if_done: true,
              follow_up: true,
            })
            .select('id, label, position, remind_minutes, remind_style')
            .single();

          if (insErr) throw insErr;
          createdTask = { ...(inserted as TaskItem), added_date: todayAppDate };
        } else {
          throw rpcError;
        }
      }

      if (createdTask) {
        setTasks((prev) => [...prev, createdTask!]);
        addTaskToTodayCache(createdTask);
        setNewTaskLabel('');
        setIsAddingTask(false);
      }
    } catch (err: unknown) {
      console.error('Add task failed:', err);
      const msg = err instanceof Error ? err.message : '';
      if (msg.toLowerCase().includes('locked')) {
        setActionError(
          'Database trigger still blocks adding tasks. Run supabase/migrations/20261209000000_mid_challenge_add_tasks.sql in Supabase SQL Editor.'
        );
      } else {
        setActionError(msg || 'Could not add task. Please try again.');
      }
    } finally {
      setAddingTaskSaving(false);
    }
  };

  const handleSignOut = async () => {
    clearAllAppCaches();
    await supabase.auth.signOut();
    router.push('/login');
    router.refresh();
  };

  if (loading) {
    return <TodaySkeleton />;
  }

  if (loadError) {
    return (
      <div className="flex-1 flex flex-col justify-center px-5 min-h-screen bg-frost max-w-mobile mx-auto w-full pb-[88px]">
        <ErrorMessage message={loadError} onRetry={() => loadTodayData(true)} />
      </div>
    );
  }

  if (!challenge) {
    return (
      <div className="flex-1 flex flex-col justify-center px-5 min-h-screen bg-frost max-w-mobile mx-auto w-full pb-[88px]">
        <EmptyState
          title="No active challenge"
          description="You don't have an active challenge yet. Start your transformation challenge to show up every day."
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
      <header className="px-4 sm:px-5 pt-6 pb-2 flex items-center justify-between gap-2">
        <Logo size="sm" showText={true} />
        <div className="flex items-center gap-2">
          <Link
            href="/settings"
            aria-label="Profile and Settings"
            title={displayName || userEmail || 'Settings'}
            className="h-11 pl-1.5 pr-3 rounded-full border border-[#E2E8F0] bg-white hover:bg-slate-50 text-ink flex items-center gap-2 transition-all shadow-2xs focus-visible:ring-2 focus-visible:ring-accent"
          >
            <Avatar
              avatarUrl={avatarUrl}
              name={displayName || userEmail || 'You'}
              seed={userId || userEmail || 'you'}
              size="xs"
            />
            <span className="text-xs font-semibold text-ink max-w-[76px] truncate">
              {displayName || 'Profile'}
            </span>
          </Link>
          <button
            type="button"
            onClick={handleSignOut}
            aria-label="Sign out of Arc"
            className="text-xs font-semibold text-ink-muted hover:text-ink px-3 py-2 rounded-full border border-[#E2E8F0] bg-white hover:bg-slate-50 transition-colors min-h-touch flex items-center shadow-2xs focus-visible:ring-2 focus-visible:ring-accent"
          >
            Sign out
          </button>
        </div>
      </header>

      {/* Main Content */}
      <main className="flex-1 px-4 sm:px-5 pt-3">
        {/* Offline / Synced Notice Banners */}
        {isOffline && (
          <div
            role="status"
            className="mb-3 p-2.5 rounded-xl bg-amber-50 border border-amber-200/80 text-xs text-amber-800 flex items-center gap-2"
          >
            <span className="w-2 h-2 rounded-full bg-amber-500 animate-pulse shrink-0" />
            <span>Offline mode. Tasks will sync automatically when back online.</span>
          </div>
        )}

        {syncedNotice && (
          <div
            role="status"
            className="mb-3 p-2.5 rounded-xl bg-green-50 border border-green-200 text-xs text-green-800 flex items-center gap-2"
          >
            <span className="w-2 h-2 rounded-full bg-green-500 shrink-0" />
            <span>{syncedNotice}</span>
          </div>
        )}

        {/* Date Display */}
        <p className="text-[15px] font-normal text-ink-muted tracking-tight">
          {formattedHeaderDate}
        </p>

        {/* Day X of N & Streak Pill */}
        <div className="mt-1 flex items-baseline justify-between">
          <h1 className="font-heading font-bold text-[30px] sm:text-[34px] leading-tight text-ink">
            Day {dayNumber}{' '}
            <span className="text-[20px] sm:text-[22px] font-normal text-ink-muted">
              of {challenge.length_days}
            </span>
          </h1>

          <span className="inline-flex items-center px-3 py-1 rounded-full text-xs font-semibold bg-accent-tint text-accent">
            {streakInfo.currentStreak}-day streak
          </span>
        </div>

        {/* Progress Bar */}
        <div className="mt-3 w-full bg-[#E3E9F2] h-2 rounded-full overflow-hidden">
          <div
            className="bg-gradient-to-r from-[#2358D8] to-[#4B7FF7] h-full rounded-full transition-all duration-300 ease-out"
            style={{ width: `${progressPercent}%` }}
          />
        </div>

        {/* Status Line + Reorder Toggle */}
        <div className="mt-2.5 flex items-center justify-between gap-2 text-xs sm:text-sm text-ink-muted">
          <span className="min-w-0">
            {doneCount} of {totalCount} done
            {nextReminderText ? ` · Next reminder ${nextReminderText}` : ''}
          </span>
          <div className="flex items-center gap-2 shrink-0">
            {viewDateMode === 'yesterday' && (
              <span className="text-xs font-semibold text-amber-700 bg-amber-50 px-2 py-0.5 rounded-full">
                Backfilling yesterday
              </span>
            )}
            {tasks.length > 1 && (
              <button
                type="button"
                onClick={() => setIsReordering((prev) => !prev)}
                aria-pressed={isReordering}
                className={`px-3 py-1 rounded-full text-xs font-semibold transition-all min-h-[34px] flex items-center gap-1 ${
                  isReordering
                    ? 'bg-ink text-white shadow-xs'
                    : 'bg-white border border-[#E2E8F0] text-ink-muted hover:text-ink shadow-2xs'
                }`}
              >
                {isReordering ? (savingOrder ? 'Saving...' : 'Done ordering') : 'Reorder'}
              </button>
            )}
          </div>
        </div>

        {/* Backfill Selector */}
        {backfillAllowed && (
          <div className="mt-3 flex items-center gap-2">
            <button
              type="button"
              onClick={() => setViewDateMode('today')}
              className={`px-3 py-1.5 rounded-full text-xs font-semibold transition-colors min-h-touch flex items-center ${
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
              className={`px-3 py-1.5 rounded-full text-xs font-semibold transition-colors min-h-touch flex items-center ${
                viewDateMode === 'yesterday'
                  ? 'bg-ink text-white'
                  : 'bg-white text-ink-muted border border-card-border hover:bg-slate-50'
              }`}
            >
              Yesterday (until 12 PM)
            </button>
          </div>
        )}

        {/* Action Error / Offline Queue Notice */}
        {actionError && (
          <div
            role="alert"
            className="mt-4 p-3 rounded-[12px] bg-amber-50 border border-amber-200 text-xs text-amber-800 flex items-center justify-between gap-2"
          >
            <span>{actionError}</span>
            <button
              type="button"
              onClick={() => setActionError(null)}
              className="text-xs font-semibold hover:underline"
            >
              Dismiss
            </button>
          </div>
        )}

        {/* Squad Strip */}
        <SquadStrip squadId={squadId} />

        {/* Arc Complete Finale Card */}
        {lifecycle?.isCompleted && (
          <div className="mt-4 p-5 rounded-2xl bg-white border-2 border-accent shadow-sm space-y-3">
            <div>
              <span className="inline-block px-2.5 py-0.5 rounded-full text-[11px] font-semibold bg-accent-tint text-accent">
                Challenge finished
              </span>
              <h2 className="mt-2 font-heading font-bold text-xl text-ink">
                {challenge.name} Complete!
              </h2>
              <p className="mt-1 text-xs text-ink-muted leading-relaxed">
                You completed your {challenge.length_days}-day arc with a {streakInfo.currentStreak}-day streak and {streakInfo.graceDaysRemaining} grace days intact.
              </p>
            </div>
            <div className="flex items-center gap-2">
              <Link
                href="/new"
                className="flex-1 h-[46px] rounded-[12px] bg-accent hover:bg-accent-hover text-white font-semibold text-sm flex items-center justify-center min-h-touch"
              >
                Start next arc
              </Link>
              <button
                type="button"
                onClick={handleShareLockIn}
                className="h-[46px] px-4 rounded-[12px] border border-card-border bg-frost text-ink font-semibold text-xs hover:bg-slate-100 min-h-touch"
              >
                {shareToast ? 'Copied!' : 'Share'}
              </button>
            </div>
          </div>
        )}

        {/* Future Challenge Start Notice */}
        {lifecycle?.isNotStartedYet && (
          <div
            role="status"
            className="mt-4 p-4 rounded-2xl bg-accent-tint/70 border border-accent/20 text-xs text-ink"
          >
            <span className="font-semibold text-accent">
              Starts in {lifecycle.daysUntilStart} day{lifecycle.daysUntilStart === 1 ? '' : 's'}
            </span>{' '}
            ({challenge.start_date}). Task list locks once Day 1 begins.
          </div>
        )}

        {/* Received Squad Nudges Alert */}
        {!nudgesDismissed && !isAllDone && receivedNudges.length > 0 && (
          <div
            role="status"
            className="mt-4 p-3.5 rounded-2xl bg-accent-tint border border-accent/25 flex items-center justify-between gap-3"
          >
            <div className="flex items-center gap-2.5 min-w-0">
              <div className="w-8 h-8 rounded-full bg-accent text-white flex items-center justify-center shrink-0">
                <svg
                  className="w-4 h-4 stroke-current"
                  viewBox="0 0 24 24"
                  fill="none"
                  strokeWidth="2.2"
                >
                  <path d="M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9" />
                  <path d="M13.73 21a2 2 0 0 1-3.46 0" />
                </svg>
              </div>
              <p className="text-xs font-medium text-ink leading-snug">
                <span className="font-bold">
                  {receivedNudges.map((n) => n.senderName).join(', ')}
                </span>{' '}
                nudged you today — finish your remaining tasks!
              </p>
            </div>
            <button
              type="button"
              onClick={() => setNudgesDismissed(true)}
              aria-label="Dismiss nudge alert"
              className="text-xs font-semibold text-accent hover:underline shrink-0 min-h-touch px-1"
            >
              Dismiss
            </button>
          </div>
        )}

        {/* Grace Shield Countdown Warning (Evening window with tasks remaining) */}
        {graceShield.shouldShowWarning && viewDateMode === 'today' && (
          <div
            role="alert"
            className="mt-4 p-4 rounded-2xl bg-gradient-to-r from-amber-500/10 via-amber-50/60 to-orange-500/10 border border-amber-300/80 shadow-2xs animate-in fade-in"
          >
            <div className="flex items-center justify-between mb-1.5">
              <div className="flex items-center gap-2">
                <div className="w-6 h-6 rounded-lg bg-amber-500/20 text-amber-700 flex items-center justify-center font-bold text-xs">
                  🛡️
                </div>
                <span className="font-heading font-bold text-sm text-amber-900">
                  Grace Shield Alert
                </span>
              </div>
              <span className="text-[11px] font-semibold text-amber-700 bg-amber-100/80 px-2 py-0.5 rounded-full">
                {graceShield.countdownLabel} until cutoff
              </span>
            </div>

            <p className="text-xs text-amber-800 leading-relaxed font-medium">
              {graceShield.warningMessage}
            </p>
          </div>
        )}

        {/* Day Lock-in Card (When all tasks for today are checked) */}
        {isAllDone && (
          <div className="mt-4 p-5 rounded-2xl bg-gradient-to-br from-accent/10 via-white to-accent/5 border-2 border-accent/30 shadow-xs animate-in fade-in duration-300">
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-start gap-3">
                <div className="w-10 h-10 rounded-xl bg-accent text-white flex items-center justify-center font-bold text-lg shrink-0 shadow-2xs">
                  ✓
                </div>
                <div>
                  <h3 className="font-heading font-bold text-lg text-ink leading-tight">
                    Day {dayNumber} Locked In
                  </h3>
                  <p className="text-xs text-ink-muted mt-1 leading-snug">
                    {streakInfo.graceDaysRemaining} of {challenge.grace_days_total} grace days intact · {streakInfo.currentStreak}-day streak
                  </p>
                </div>
              </div>

              {/* Share button */}
              <button
                type="button"
                onClick={handleShareLockIn}
                aria-label="Share Day progress"
                className="shrink-0 px-3 py-1.5 rounded-lg border border-accent/20 bg-accent-tint text-accent font-semibold text-xs hover:bg-blue-100 transition-colors flex items-center gap-1.5 min-h-touch"
              >
                <svg
                  className="w-3.5 h-3.5 stroke-current"
                  viewBox="0 0 24 24"
                  fill="none"
                  strokeWidth="2.5"
                >
                  <circle cx="18" cy="5" r="3" />
                  <circle cx="6" cy="12" r="3" />
                  <circle cx="18" cy="19" r="3" />
                  <line x1="8.59" y1="13.51" x2="15.42" y2="17.49" />
                  <line x1="15.41" y1="6.51" x2="8.59" y2="10.49" />
                </svg>
                <span>{shareToast ? 'Copied!' : 'Share'}</span>
              </button>
            </div>
          </div>
        )}

        {/* Task Rows List */}
        <div className="mt-4 space-y-2.5">
          {visibleTasks.map((task, idx) => {
            const isChecked = activeCheckedSet.has(task.id);

            if (isReordering) {
              return (
                <div
                  key={task.id}
                  draggable
                  onDragStart={() => setDragIndex(idx)}
                  onDragOver={(e) => e.preventDefault()}
                  onDrop={() => {
                    if (dragIndex !== null && dragIndex !== idx) {
                      handleMoveTask(dragIndex, idx);
                    }
                    setDragIndex(null);
                  }}
                  onDragEnd={() => setDragIndex(null)}
                  className={`bg-white rounded-[20px] border border-[#E2E8F0] px-3.5 py-3 flex items-center justify-between gap-2 min-h-[60px] shadow-[0_4px_18px_-6px_rgba(15,27,45,0.06)] transition-all ${
                    dragIndex === idx ? 'opacity-60 scale-[0.99] border-accent' : ''
                  }`}
                >
                  <div className="flex items-center gap-3 min-w-0 flex-1">
                    <span
                      aria-hidden="true"
                      className="text-ink-muted cursor-grab active:cursor-grabbing px-1 select-none"
                    >
                      <svg className="w-4 h-4 fill-current" viewBox="0 0 16 16">
                        <circle cx="5" cy="4" r="1.3" />
                        <circle cx="11" cy="4" r="1.3" />
                        <circle cx="5" cy="8" r="1.3" />
                        <circle cx="11" cy="8" r="1.3" />
                        <circle cx="5" cy="12" r="1.3" />
                        <circle cx="11" cy="12" r="1.3" />
                      </svg>
                    </span>
                    <span className="text-sm sm:text-base font-medium text-ink break-words">
                      {task.label}
                    </span>
                  </div>

                  <div className="flex items-center gap-1 shrink-0">
                    <button
                      type="button"
                      disabled={idx === 0 || savingOrder}
                      onClick={() => handleMoveTask(idx, idx - 1)}
                      aria-label={`Move ${task.label} up`}
                      className="w-10 h-11 rounded-xl border border-[#E2E8F0] bg-frost hover:bg-slate-200/70 text-ink flex items-center justify-center disabled:opacity-30 transition-colors"
                    >
                      <svg
                        className="w-4 h-4 stroke-current"
                        viewBox="0 0 24 24"
                        fill="none"
                        strokeWidth="2.4"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                      >
                        <polyline points="18 15 12 9 6 15" />
                      </svg>
                    </button>
                    <button
                      type="button"
                      disabled={idx === tasks.length - 1 || savingOrder}
                      onClick={() => handleMoveTask(idx, idx + 1)}
                      aria-label={`Move ${task.label} down`}
                      className="w-10 h-11 rounded-xl border border-[#E2E8F0] bg-frost hover:bg-slate-200/70 text-ink flex items-center justify-center disabled:opacity-30 transition-colors"
                    >
                      <svg
                        className="w-4 h-4 stroke-current"
                        viewBox="0 0 24 24"
                        fill="none"
                        strokeWidth="2.4"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                      >
                        <polyline points="6 9 12 15 18 9" />
                      </svg>
                    </button>
                  </div>
                </div>
              );
            }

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
                className={`bg-white rounded-[20px] border border-[#E2E8F0] p-4 flex items-center justify-between min-h-[60px] transition-all shadow-[0_4px_18px_-6px_rgba(15,27,45,0.06)] cursor-pointer select-none active:scale-[0.99] hover:border-slate-300 focus-visible:ring-2 focus-visible:ring-accent ${
                  isChecked ? 'bg-slate-50/80 border-[#E2E8F0]/70' : ''
                }`}
              >
                {/* Circle Checkbox */}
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

                {/* Right: Reminder Chip / Link */}
                <button
                  type="button"
                  aria-label={`Configure reminder for ${task.label}`}
                  onClick={(e) => {
                    e.stopPropagation();
                    router.push(`/reminder/${task.id}`);
                  }}
                  className="ml-2 text-xs text-ink-muted hover:text-accent hover:bg-slate-100 py-2 px-2.5 rounded-lg transition-colors flex items-center gap-1.5 select-none shrink-0 min-h-touch focus-visible:ring-2 focus-visible:ring-accent"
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

          {/* Add Task Mid-Challenge (viewDateMode === 'today', non-completed, max 10) */}
          {!isReordering && !lifecycle?.isCompleted && viewDateMode === 'today' && tasks.length < 10 && (
            isAddingTask ? (
              <form
                onSubmit={handleAddMidChallengeTask}
                className="bg-white rounded-[20px] border border-[#E2E8F0] p-3 shadow-[0_4px_18px_-6px_rgba(15,27,45,0.06)] flex items-center gap-2"
              >
                <input
                  type="text"
                  autoFocus
                  value={newTaskLabel}
                  onChange={(e) => setNewTaskLabel(e.target.value)}
                  maxLength={80}
                  placeholder="New daily task"
                  aria-label="New daily task"
                  className="flex-1 min-w-0 h-[44px] px-3.5 rounded-xl bg-frost border border-[#CBD5E1] text-sm text-ink placeholder:text-[#94A3B8] focus:border-accent focus:ring-1 focus:ring-accent outline-none"
                />
                <button
                  type="submit"
                  disabled={addingTaskSaving || !newTaskLabel.trim()}
                  className="h-[44px] px-4 rounded-xl bg-accent hover:bg-accent-hover text-white text-xs font-semibold disabled:opacity-50 min-h-touch shrink-0"
                >
                  {addingTaskSaving ? 'Adding...' : 'Add'}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setIsAddingTask(false);
                    setNewTaskLabel('');
                  }}
                  className="h-[44px] px-2.5 text-xs font-semibold text-ink-muted hover:text-ink min-h-touch shrink-0"
                >
                  Cancel
                </button>
              </form>
            ) : (
              <button
                type="button"
                onClick={() => setIsAddingTask(true)}
                className="w-full bg-white/80 hover:bg-white rounded-[20px] border border-dashed border-[#CBD5E1] hover:border-accent/50 px-4 py-3.5 flex items-center justify-between min-h-[56px] transition-all text-ink-muted hover:text-accent"
              >
                <span className="text-sm font-semibold">Add a task</span>
                <svg
                  className="w-5 h-5 stroke-current"
                  viewBox="0 0 24 24"
                  fill="none"
                  strokeWidth="2.4"
                  strokeLinecap="round"
                >
                  <line x1="12" y1="5" x2="12" y2="19" />
                  <line x1="5" y1="12" x2="19" y2="12" />
                </svg>
              </button>
            )
          )}
        </div>
      </main>

      {/* Bottom Navigation */}
      <BottomNav />
    </div>
  );
};
