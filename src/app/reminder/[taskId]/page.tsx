'use client';

import React, { useEffect, useState, useMemo, Suspense } from 'react';
import { useParams, useRouter, useSearchParams } from 'next/navigation';
import { createClient } from '@/utils/supabase/client';
import {
  isNativeApp,
  requestAlarmPermissions,
  scheduleNativeTaskAlarm,
  cancelNativeTaskAlarm,
} from '@/lib/nativeAlarms';
import {
  getCachedAuthUser,
  updateTodayTaskReminderInCache,
  updateTodayTaskLabelInCache,
} from '@/lib/appCache';
import { subscribeUserToWebPush } from '@/lib/webPushClient';

function ReminderEditor() {
  const params = useParams();
  const searchParams = useSearchParams();
  const router = useRouter();
  const supabase = createClient();

  const taskId = params?.taskId as string;
  const isDraft = taskId === 'draft';
  const draftIndex = searchParams.get('index');

  const [loading, setLoading] = useState(!isDraft);
  const [taskLabel, setTaskLabel] = useState('Workout 45 min');
  const [initialTaskLabel, setInitialTaskLabel] = useState('Workout 45 min');
  const [challengeLength, setChallengeLength] = useState(60);

  // Form values
  const [remindMinutes, setRemindMinutes] = useState<number>(405); // Default 6:45 AM (405 mins)
  const [remindStyle, setRemindStyle] = useState<'notification' | 'alarm'>('notification');
  const [skipIfDone, setSkipIfDone] = useState<boolean>(true);
  const [followUp, setFollowUp] = useState<boolean>(true);
  const [phase, setPhase] = useState<'morning' | 'day' | 'night'>('day');
  const [place, setPlace] = useState<string>('');
  const [minFloor, setMinFloor] = useState<string>('');
  const [isFirstWin, setIsFirstWin] = useState<boolean>(false);

  // Modal for "See how it looks"
  const [showPreviewModal, setShowPreviewModal] = useState<boolean>(false);
  const [saving, setSaving] = useState<boolean>(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  useEffect(() => {
    async function loadTask() {
      if (isDraft) {
        // Read draft from query params or localStorage
        const draftLabel = searchParams.get('label') || 'New Task';
        const draftMin = searchParams.get('minutes');
        setTaskLabel(draftLabel);
        if (draftMin && draftMin !== 'null') {
          setRemindMinutes(parseInt(draftMin, 10));
        }
        setLoading(false);
        return;
      }

      try {
        const initialRes = await supabase
          .from('tasks')
          .select('id, label, remind_minutes, remind_style, skip_if_done, follow_up, phase, place, min_floor, is_first_win, challenges(length_days)')
          .eq('id', taskId)
          .single();

        interface LoadedTask {
          id: string;
          label: string;
          remind_minutes: number | null;
          remind_style: string | null;
          skip_if_done: boolean | null;
          follow_up: boolean | null;
          phase?: 'morning' | 'day' | 'night' | null;
          place?: string | null;
          min_floor?: string | null;
          is_first_win?: boolean | null;
          challenges: { length_days: number } | { length_days: number }[] | null;
        }

        let task: LoadedTask | null = initialRes.data as LoadedTask | null;

        if (initialRes.error) {
          const fallbackRes = await supabase
            .from('tasks')
            .select('id, label, remind_minutes, remind_style, skip_if_done, follow_up, challenges(length_days)')
            .eq('id', taskId)
            .single();
          if (fallbackRes.error || !fallbackRes.data) {
            throw new Error('Task not found');
          }
          task = fallbackRes.data as unknown as LoadedTask;
        } else if (!task) {
          throw new Error('Task not found');
        }

        setTaskLabel(task.label);
        setInitialTaskLabel(task.label);
        if (task.remind_minutes !== null && task.remind_minutes !== undefined) {
          setRemindMinutes(task.remind_minutes);
        }
        setRemindStyle((task.remind_style as 'notification' | 'alarm') || 'notification');
        setSkipIfDone(task.skip_if_done ?? true);
        setFollowUp(task.follow_up ?? true);
        if (task.phase === 'morning' || task.phase === 'day' || task.phase === 'night') {
          setPhase(task.phase);
        }
        setPlace(task.place || '');
        setMinFloor(task.min_floor || '');
        setIsFirstWin(Boolean(task.is_first_win));

        const ch = Array.isArray(task.challenges) ? task.challenges[0] : task.challenges;
        if (ch?.length_days) {
          setChallengeLength(ch.length_days);
        }
      } catch (err: unknown) {
        console.error('Error loading task for reminder:', err);
        setErrorMessage('Could not load task reminder details.');
      } finally {
        setLoading(false);
      }
    }

    loadTask();
  }, [taskId, isDraft, searchParams, supabase]);

  // Adjust time by delta minutes (+15 / -15)
  const handleStepMinutes = (delta: number) => {
    setRemindMinutes((prev) => (prev + delta + 1440) % 1440);
  };

  // Convert minutes into 12-hour display format: "6:45" and "AM"
  const timeDisplay = useMemo(() => {
    const hours24 = Math.floor(remindMinutes / 60);
    const mins = remindMinutes % 60;
    const period = hours24 >= 12 ? 'PM' : 'AM';
    const hours12 = hours24 % 12 === 0 ? 12 : hours24 % 12;
    const formattedMins = mins < 10 ? `0${mins}` : mins;
    return {
      timeStr: `${hours12}:${formattedMins}`,
      period,
    };
  }, [remindMinutes]);

  // Save action
  const handleSave = async () => {
    setSaving(true);
    setErrorMessage(null);

    if (isDraft) {
      // Store in localStorage for the /new draft to read back
      if (draftIndex !== null) {
        const draftKey = `arc_draft_reminder_${draftIndex}`;
        localStorage.setItem(
          draftKey,
          JSON.stringify({
            remindMinutes,
            remindStyle,
            skipIfDone,
            followUp,
          })
        );
      }
      router.back();
      return;
    }

    try {
      const trimmedLabel = taskLabel.trim();
      if (!trimmedLabel) {
        setErrorMessage('Task name cannot be empty.');
        setSaving(false);
        return;
      }

      const trimmedPlace = place.trim() || null;
      const trimmedFloor = minFloor.trim() || null;

      if (trimmedLabel !== initialTaskLabel) {
        const { error: renameRpcErr } = await supabase.rpc('rename_challenge_task', {
          p_task_id: taskId,
          p_label: trimmedLabel,
        });
        if (renameRpcErr) {
          const msgLower = renameRpcErr.message.toLowerCase();
          if (
            renameRpcErr.code === '42883' ||
            renameRpcErr.code === 'PGRST202' ||
            msgLower.includes('could not find the function') ||
            msgLower.includes('does not exist')
          ) {
            const { error: labelUpdErr } = await supabase
              .from('tasks')
              .update({ label: trimmedLabel })
              .eq('id', taskId);
            if (labelUpdErr) throw labelUpdErr;
          } else {
            throw renameRpcErr;
          }
        }
        updateTodayTaskLabelInCache(taskId, trimmedLabel);
      }

      // 1. Save reminder + focus settings
      let { error } = await supabase
        .from('tasks')
        .update({
          remind_minutes: remindMinutes,
          remind_style: remindStyle,
          skip_if_done: skipIfDone,
          follow_up: followUp,
          phase,
          place: trimmedPlace,
          min_floor: trimmedFloor,
          is_first_win: isFirstWin,
        })
        .eq('id', taskId);

      if (error && (error.message.includes('phase') || error.message.includes('place'))) {
        const fallbackRes = await supabase
          .from('tasks')
          .update({
            remind_minutes: remindMinutes,
            remind_style: remindStyle,
            skip_if_done: skipIfDone,
            follow_up: followUp,
          })
          .eq('id', taskId);
        error = fallbackRes.error;
      }

      if (error) throw error;

      // 2. Schedule native alarm or register Web Push after saving reminder (calm moment)
      if (isNativeApp()) {
        await requestAlarmPermissions();
        await scheduleNativeTaskAlarm({
          id: taskId,
          label: taskLabel,
          remindMinutes,
          remindStyle,
        });
      } else {
        const user = await getCachedAuthUser(supabase);
        if (user) {
          await subscribeUserToWebPush(supabase, user.id);
        } else {
          await requestAlarmPermissions();
        }
      }

      updateTodayTaskReminderInCache(taskId, remindMinutes, remindStyle, {
        phase,
        place: trimmedPlace,
        min_floor: trimmedFloor,
        is_first_win: isFirstWin,
      });
      router.push('/today');
      router.refresh();
    } catch (err: unknown) {
      console.error('Failed to save reminder:', err);
      const msg = err instanceof Error ? err.message : 'Failed to save reminder.';
      setErrorMessage(msg);
      setSaving(false);
    }
  };

  // Remove reminder action
  const handleRemove = async () => {
    setSaving(true);
    setErrorMessage(null);

    if (isDraft) {
      if (draftIndex !== null) {
        localStorage.removeItem(`arc_draft_reminder_${draftIndex}`);
      }
      router.back();
      return;
    }

    try {
      if (isNativeApp()) {
        await cancelNativeTaskAlarm(taskId);
      }

      const { error } = await supabase
        .from('tasks')
        .update({
          remind_minutes: null,
        })
        .eq('id', taskId);

      if (error) throw error;

      updateTodayTaskReminderInCache(taskId, null, 'notification');
      router.push('/today');
      router.refresh();
    } catch (err: unknown) {
      console.error('Failed to remove reminder:', err);
      const msg = err instanceof Error ? err.message : 'Failed to remove reminder.';
      setErrorMessage(msg);
      setSaving(false);
    }
  };

  if (loading) {
    return (
      <div className="flex-1 flex items-center justify-center min-h-screen bg-frost">
        <div className="w-8 h-8 rounded-full border-2 border-accent border-t-transparent animate-spin" />
      </div>
    );
  }

  return (
    <div className="flex-1 flex flex-col justify-between min-h-screen bg-frost max-w-mobile mx-auto w-full px-5 pt-6 pb-8">
      <div>
        {/* Top Header with Back button */}
        <div className="flex items-center -ml-2 mb-3">
          <button
            type="button"
            onClick={() => router.back()}
            aria-label="Back"
            className="w-11 h-11 flex items-center justify-center rounded-full hover:bg-slate-200/50 text-ink transition-colors"
          >
            <svg
              className="w-6 h-6 stroke-ink"
              viewBox="0 0 24 24"
              fill="none"
              strokeWidth="2.4"
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              <polyline points="15 18 9 12 15 6" />
            </svg>
          </button>
        </div>

        {/* Title & Editable Task Name */}
        <h1 className="font-heading font-bold text-[34px] tracking-tight text-ink">
          Task & Reminder
        </h1>
        {isDraft ? (
          <p className="mt-0.5 text-base text-ink-muted truncate">{taskLabel}</p>
        ) : (
          <div className="mt-2">
            <label htmlFor="editTaskLabelInput" className="sr-only">
              Task name
            </label>
            <input
              id="editTaskLabelInput"
              type="text"
              maxLength={80}
              value={taskLabel}
              onChange={(e) => setTaskLabel(e.target.value)}
              placeholder="Task name"
              className="w-full h-[44px] px-3.5 rounded-xl bg-white border border-card-border text-sm sm:text-base font-medium text-ink focus:border-accent focus:ring-1 focus:ring-accent outline-none"
            />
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

        {/* Time Adjuster Card matching screenshot 6 */}
        <div className="mt-5 bg-white rounded-[20px] border border-card-border p-6 shadow-2xs">
          <div className="flex items-center justify-between">
            {/* -15 button */}
            <button
              type="button"
              aria-label="Subtract 15 minutes"
              onClick={() => handleStepMinutes(-15)}
              className="w-14 h-14 rounded-full bg-slate-100 hover:bg-slate-200 active:scale-95 text-ink font-semibold text-lg flex items-center justify-center transition-all select-none focus-visible:ring-2 focus-visible:ring-accent"
            >
              &minus;15
            </button>

            {/* Time display */}
            <div className="text-center">
              <div className="flex items-baseline justify-center">
                <span className="font-heading font-bold text-[48px] text-ink tracking-tight leading-none">
                  {timeDisplay.timeStr}
                </span>
                <span className="font-heading font-bold text-xl text-ink ml-1.5">
                  {timeDisplay.period}
                </span>
              </div>
            </div>

            {/* +15 button */}
            <button
              type="button"
              aria-label="Add 15 minutes"
              onClick={() => handleStepMinutes(15)}
              className="w-14 h-14 rounded-full bg-slate-100 hover:bg-slate-200 active:scale-95 text-ink font-semibold text-lg flex items-center justify-center transition-all select-none focus-visible:ring-2 focus-visible:ring-accent"
            >
              +15
            </button>
          </div>
        </div>

        {/* Alert Style Section */}
        <div className="mt-6">
          <label className="block text-sm font-semibold text-ink mb-2">
            Alert style
          </label>
          <div className="grid grid-cols-2 gap-3">
            {/* Notification button */}
            <button
              type="button"
              onClick={() => setRemindStyle('notification')}
              className={`h-[48px] rounded-[14px] text-sm font-semibold transition-all min-h-touch flex items-center justify-center ${
                remindStyle === 'notification'
                  ? 'bg-accent text-white shadow-xs'
                  : 'bg-white border border-[#CBD5E1] text-ink hover:bg-slate-50'
              }`}
            >
              Notification
            </button>

            {/* Alarm button */}
            <button
              type="button"
              onClick={() => setRemindStyle('alarm')}
              className={`h-[48px] rounded-[14px] text-sm font-semibold transition-all min-h-touch flex items-center justify-center ${
                remindStyle === 'alarm'
                  ? 'bg-accent text-white shadow-xs'
                  : 'bg-white border border-[#CBD5E1] text-ink hover:bg-slate-50'
              }`}
            >
              Alarm
            </button>
          </div>
        </div>

        {/* Switches Card */}
        <div className="mt-5 bg-white rounded-[16px] border border-card-border p-4 shadow-2xs divide-y divide-[#F1F5F9]">
          {/* Switch 1: Skip if already done */}
          <div className="pb-3.5 flex items-center justify-between gap-3">
            <div>
              <p className="text-sm font-semibold text-ink">
                Skip if already done
              </p>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={skipIfDone}
              onClick={() => setSkipIfDone(!skipIfDone)}
              className={`relative inline-flex h-7 w-12 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors duration-200 ease-in-out focus:outline-none ${
                skipIfDone ? 'bg-accent' : 'bg-slate-300'
              }`}
            >
              <span
                className={`pointer-events-none inline-block h-6 w-6 transform rounded-full bg-white shadow-md ring-0 transition duration-200 ease-in-out ${
                  skipIfDone ? 'translate-x-5' : 'translate-x-0'
                }`}
              />
            </button>
          </div>

          {/* Switch 2: One follow-up */}
          <div className="pt-3.5 flex items-center justify-between gap-3">
            <div>
              <p className="text-sm font-semibold text-ink">
                One follow-up
              </p>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={followUp}
              onClick={() => setFollowUp(!followUp)}
              className={`relative inline-flex h-7 w-12 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors duration-200 ease-in-out focus:outline-none ${
                followUp ? 'bg-accent' : 'bg-slate-300'
              }`}
            >
              <span
                className={`pointer-events-none inline-block h-6 w-6 transform rounded-full bg-white shadow-md ring-0 transition duration-200 ease-in-out ${
                  followUp ? 'translate-x-5' : 'translate-x-0'
                }`}
              />
            </button>
          </div>
        </div>

        {/* Task Phase, First Win, Floor & Place (for saved tasks) */}
        {!isDraft && (
          <div className="mt-5 bg-white rounded-[16px] border border-card-border p-4 shadow-2xs space-y-4">
            {/* Time Block */}
            <div>
              <div className="flex items-center justify-between mb-2">
                <label className="text-xs font-semibold text-ink-muted">
                  Time block
                </label>
                {phase !== 'night' && (
                  <button
                    type="button"
                    onClick={() => {
                      setPhase('night');
                      if (remindMinutes < 18 * 60) setRemindMinutes(19 * 60 + 30);
                    }}
                    className="text-xs font-semibold text-accent hover:underline"
                  >
                    Move to evening (7:30 PM)
                  </button>
                )}
              </div>
              <div className="grid grid-cols-3 gap-2">
                {(['morning', 'day', 'night'] as const).map((p) => (
                  <button
                    key={p}
                    type="button"
                    onClick={() => setPhase(p)}
                    className={`h-[44px] rounded-xl text-xs font-semibold capitalize transition-all min-h-touch ${
                      phase === p
                        ? 'bg-ink text-white'
                        : 'bg-frost border border-[#CBD5E1] text-ink hover:bg-slate-100'
                    }`}
                  >
                    {p}
                  </button>
                ))}
              </div>
            </div>

            {/* Pin as First Win */}
            <div className="flex items-center justify-between gap-3 pt-1 border-t border-[#F1F5F9]">
              <p className="text-sm font-semibold text-ink">
                Pin as first task
              </p>
              <button
                type="button"
                role="switch"
                aria-checked={isFirstWin}
                onClick={() => setIsFirstWin(!isFirstWin)}
                className={`relative inline-flex h-7 w-12 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors duration-200 ease-in-out focus:outline-none ${
                  isFirstWin ? 'bg-accent' : 'bg-slate-300'
                }`}
              >
                <span
                  className={`pointer-events-none inline-block h-6 w-6 transform rounded-full bg-white shadow-md ring-0 transition duration-200 ease-in-out ${
                    isFirstWin ? 'translate-x-5' : 'translate-x-0'
                  }`}
                />
              </button>
            </div>

            {/* Minimum Floor */}
            <div>
              <label
                htmlFor="task-min-floor"
                className="block text-xs font-semibold text-ink-muted mb-1"
              >
                Minimum floor (optional)
              </label>
              <input
                id="task-min-floor"
                type="text"
                value={minFloor}
                onChange={(e) => setMinFloor(e.target.value)}
                maxLength={40}
                placeholder="e.g. 2 pages, 1 mala"
                className="w-full h-[44px] px-3 rounded-xl bg-frost border border-[#CBD5E1] text-sm text-ink placeholder:text-[#94A3B8] focus:border-accent outline-none"
              />
            </div>

            {/* Place Anchor */}
            <div>
              <label
                htmlFor="task-place"
                className="block text-xs font-semibold text-ink-muted mb-1.5"
              >
                Place (optional)
              </label>
              <div className="flex items-center gap-1.5 flex-wrap mb-2">
                {['HR office', 'Home', 'Gym'].map((preset) => (
                  <button
                    key={preset}
                    type="button"
                    onClick={() => setPlace(place === preset ? '' : preset)}
                    className={`px-3 py-1.5 rounded-full text-xs font-semibold transition-colors min-h-[34px] ${
                      place === preset
                        ? 'bg-accent text-white'
                        : 'bg-frost border border-[#CBD5E1] text-ink-muted hover:text-ink'
                    }`}
                  >
                    {preset}
                  </button>
                ))}
              </div>
              <input
                id="task-place"
                type="text"
                value={place}
                onChange={(e) => setPlace(e.target.value)}
                maxLength={32}
                placeholder="e.g. HR office"
                className="w-full h-[44px] px-3 rounded-xl bg-frost border border-[#CBD5E1] text-sm text-ink placeholder:text-[#94A3B8] focus:border-accent outline-none"
              />
            </div>
          </div>
        )}

        {/* Link: See how it looks > */}
        <div className="mt-4">
          <button
            type="button"
            onClick={() => setShowPreviewModal(true)}
            className="text-sm font-semibold text-accent flex items-center gap-1 hover:underline cursor-pointer"
          >
            <span>See how it looks</span>
            <svg
              className="w-4 h-4 stroke-current"
              viewBox="0 0 24 24"
              fill="none"
              strokeWidth="2.5"
            >
              <polyline points="9 18 15 12 9 6" />
            </svg>
          </button>
        </div>
      </div>

      {/* Buttons at bottom */}
      <div className="pt-6 space-y-2">
        <button
          type="button"
          disabled={saving}
          onClick={handleSave}
          className="w-full h-[52px] rounded-[14px] bg-accent hover:bg-accent-hover text-white font-semibold text-base flex items-center justify-center transition-colors active:scale-[0.99] disabled:opacity-70 shadow-xs min-h-touch"
        >
          {saving ? 'Saving...' : 'Save reminder'}
        </button>

        <button
          type="button"
          disabled={saving}
          onClick={handleRemove}
          className="w-full py-2.5 text-center text-sm font-medium text-ink-muted hover:text-red-600 transition-colors cursor-pointer"
        >
          Remove reminder
        </button>
      </div>

      {/* Preview Modal: "How it looks" matching screenshot 7 */}
      {showPreviewModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 backdrop-blur-xs p-4">
          <div className="bg-[#F4F7FA] rounded-[24px] p-5 w-full max-w-sm max-h-[90vh] overflow-y-auto shadow-2xl border border-card-border animate-in fade-in zoom-in-95">
            {/* Modal Header */}
            <div className="flex items-center justify-between mb-4">
              <h3 className="font-heading font-bold text-xl text-ink">
                How it looks
              </h3>
              <button
                type="button"
                onClick={() => setShowPreviewModal(false)}
                className="w-8 h-8 rounded-full bg-slate-200/60 flex items-center justify-center text-ink"
              >
                &times;
              </button>
            </div>

            {/* Notification Style Preview */}
            <div className="mb-4">
              <p className="text-xs font-semibold text-ink-muted mb-1.5 uppercase tracking-wider">
                Notification style
              </p>
              <div className="bg-white rounded-2xl p-4 border border-card-border shadow-md">
                <div className="flex items-center justify-between mb-1">
                  <div className="flex items-center gap-1.5">
                    <div className="w-4 h-4 rounded bg-accent flex items-center justify-center text-white text-[10px]">
                      &#10003;
                    </div>
                    <span className="text-xs font-semibold text-ink">Arc</span>
                  </div>
                  <span className="text-[11px] text-ink-muted">now</span>
                </div>
                <p className="font-heading font-bold text-sm text-ink mt-1">
                  {taskLabel}
                </p>
                <p className="text-xs text-ink-muted">
                  Day 12. 3 of 6 done today.
                </p>
                <div className="grid grid-cols-2 gap-2 mt-3">
                  <div className="h-8 rounded-lg bg-accent/10 text-accent font-semibold text-xs flex items-center justify-center">
                    Mark done
                  </div>
                  <div className="h-8 rounded-lg bg-slate-100 text-ink font-semibold text-xs flex items-center justify-center">
                    Snooze 10 min
                  </div>
                </div>
              </div>
            </div>

            {/* Alarm Style Preview */}
            <div className="mb-4">
              <p className="text-xs font-semibold text-ink-muted mb-1.5 uppercase tracking-wider">
                Alarm style
              </p>
              <div className="bg-[#1D4CB8] text-white rounded-2xl p-4 shadow-lg">
                <div className="flex items-center justify-between mb-1">
                  <div className="flex items-center gap-1.5">
                    <div className="w-4 h-4 rounded bg-white flex items-center justify-center text-accent text-[10px]">
                      &#10003;
                    </div>
                    <span className="text-xs font-semibold text-white">Arc</span>
                  </div>
                  <span className="text-[11px] text-white/70">now</span>
                </div>
                <p className="font-heading font-bold text-sm text-white mt-1">
                  {taskLabel}
                </p>
                <p className="text-xs text-white/80">
                  Still not ticked. Repeats every 5 minutes until you respond.
                </p>
                <div className="grid grid-cols-2 gap-2 mt-3">
                  <div className="h-8 rounded-lg bg-white text-accent font-semibold text-xs flex items-center justify-center">
                    Mark done
                  </div>
                  <div className="h-8 rounded-lg bg-blue-900/60 text-white font-semibold text-xs flex items-center justify-center">
                    Snooze 10 min
                  </div>
                </div>
              </div>
            </div>

            <button
              type="button"
              onClick={() => setShowPreviewModal(false)}
              className="w-full h-[40px] rounded-[10px] bg-ink text-white font-semibold text-xs"
            >
              Close preview
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

export default function ReminderPage() {
  return (
    <Suspense
      fallback={
        <div className="flex-1 flex items-center justify-center min-h-screen bg-frost">
          <div className="w-8 h-8 rounded-full border-2 border-accent border-t-transparent animate-spin" />
        </div>
      }
    >
      <ReminderEditor />
    </Suspense>
  );
}
