'use client';

import React, { useState, useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { createClient } from '@/utils/supabase/client';
import {
  getCachedAuthUser,
  ensureUserProfile,
  invalidateAllDataCaches,
} from '@/lib/appCache';

interface TaskDraft {
  id: string;
  label: string;
  remindMinutes: number | null;
}

const DEFAULT_TASKS: TaskDraft[] = [
  { id: '1', label: 'Wake up by 6:30', remindMinutes: 375 }, // 6:15 AM
  { id: '2', label: 'Workout 45 min', remindMinutes: 405 }, // 6:45 AM
  { id: '3', label: 'Read 10 pages', remindMinutes: 1290 }, // 9:30 PM
  { id: '4', label: 'Drink 3 L water', remindMinutes: 900 }, // 3:00 PM
  { id: '5', label: 'No sugar', remindMinutes: null }, // Remind me
  { id: '6', label: 'Lights out by 11', remindMinutes: 1260 }, // 10:30 PM
];

function formatMinutesToTime(minutes: number | null): string {
  if (minutes === null || minutes === undefined) return 'Remind me';
  const hours24 = Math.floor(minutes / 60);
  const mins = minutes % 60;
  const period = hours24 >= 12 ? 'PM' : 'AM';
  const hours12 = hours24 % 12 === 0 ? 12 : hours24 % 12;
  const minsFormatted = mins < 10 ? `0${mins}` : mins;
  return `${hours12}:${minsFormatted} ${period}`;
}

function timeStringToMinutes(timeStr: string): number | null {
  if (!timeStr) return null;
  const [hStr, mStr] = timeStr.split(':');
  const h = parseInt(hStr, 10);
  const m = parseInt(mStr, 10);
  if (isNaN(h) || isNaN(m)) return null;
  return h * 60 + m;
}

function minutesToTimeString(minutes: number | null): string {
  if (minutes === null || minutes === undefined) return '09:00';
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return `${h < 10 ? `0${h}` : h}:${m < 10 ? `0${m}` : m}`;
}

export default function NewChallengePage() {
  const router = useRouter();
  const supabase = createClient();

  const [name, setName] = useState('');
  const [lengthDays, setLengthDays] = useState<number>(60);
  const [isCustomLength, setIsCustomLength] = useState(false);
  const [customDaysInput, setCustomDaysInput] = useState('45');
  const [startDate, setStartDate] = useState<Date>(new Date());
  const [tasks, setTasks] = useState<TaskDraft[]>(DEFAULT_TASKS);
  const [newTaskInput, setNewTaskInput] = useState('');
  const [isAddingTask, setIsAddingTask] = useState(false);

  // Time picker modal state for a specific task
  const [editingTaskIndex, setEditingTaskIndex] = useState<number | null>(null);
  const [timePickerValue, setTimePickerValue] = useState('08:00');

  const [loading, setLoading] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  // Ensure user is signed in
  useEffect(() => {
    async function checkAuth() {
      const user = await getCachedAuthUser(supabase);
      if (!user) {
        router.replace('/login');
      }
    }
    checkAuth();
  }, [router, supabase]);

  const formatLocalYmd = (d: Date): string => {
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return `${y}-${m}-${day}`;
  };

  const todayYmd = formatLocalYmd(new Date());
  const tomorrowDateObj = new Date();
  tomorrowDateObj.setDate(tomorrowDateObj.getDate() + 1);
  const tomorrowYmd = formatLocalYmd(tomorrowDateObj);
  const selectedStartYmd = formatLocalYmd(startDate);

  const handleSelectStartYmd = (ymd: string) => {
    if (!ymd) return;
    const [y, m, d] = ymd.split('-').map(Number);
    if (!y || !m || !d) return;
    setStartDate(new Date(y, m - 1, d, 12, 0, 0));
  };

  // Formatted start and end dates
  const startFormatted = new Intl.DateTimeFormat('en-GB', {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
  }).format(startDate);

  const effectiveDays = isCustomLength
    ? Math.max(1, parseInt(customDaysInput, 10) || 1)
    : lengthDays;

  const endDate = new Date(startDate);
  endDate.setDate(endDate.getDate() + effectiveDays - 1);

  const endFormatted = new Intl.DateTimeFormat('en-GB', {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
  }).format(endDate);

  const handleSelectLength = (days: number) => {
    setIsCustomLength(false);
    setLengthDays(days);
  };

  const handleSelectCustom = () => {
    setIsCustomLength(true);
  };

  const handleAddTask = () => {
    const trimmed = newTaskInput.trim();
    if (!trimmed) {
      setIsAddingTask(false);
      return;
    }
    if (tasks.length >= 10) {
      setErrorMessage('You can have at most 10 daily tasks.');
      return;
    }
    setTasks([
      ...tasks,
      {
        id: Date.now().toString(),
        label: trimmed,
        remindMinutes: null,
      },
    ]);
    setNewTaskInput('');
    setIsAddingTask(false);
    setErrorMessage(null);
  };

  const handleRemoveTask = (index: number) => {
    if (tasks.length <= 1) {
      setErrorMessage('A challenge must have at least 1 task.');
      return;
    }
    setTasks(tasks.filter((_, i) => i !== index));
    setErrorMessage(null);
  };

  // Read draft reminders when returning from /reminder/draft
  useEffect(() => {
    const checkDrafts = () => {
      setTasks((prevTasks) =>
        prevTasks.map((t, idx) => {
          const draftKey = `arc_draft_reminder_${idx}`;
          const raw = localStorage.getItem(draftKey);
          if (raw) {
            try {
              const parsed = JSON.parse(raw);
              return { ...t, remindMinutes: parsed.remindMinutes };
            } catch {
              return t;
            }
          }
          return t;
        })
      );
    };

    checkDrafts();
    window.addEventListener('focus', checkDrafts);
    return () => window.removeEventListener('focus', checkDrafts);
  }, []);

  const handleOpenReminder = (index: number) => {
    const task = tasks[index];
    router.push(
      `/reminder/draft?index=${index}&label=${encodeURIComponent(task.label)}&minutes=${task.remindMinutes ?? ''}`
    );
  };

  const handleSaveReminder = () => {
    if (editingTaskIndex === null) return;
    const minutes = timeStringToMinutes(timePickerValue);
    setTasks(
      tasks.map((t, i) => (i === editingTaskIndex ? { ...t, remindMinutes: minutes } : t))
    );
    setEditingTaskIndex(null);
  };

  const handleClearReminder = () => {
    if (editingTaskIndex === null) return;
    setTasks(
      tasks.map((t, i) => (i === editingTaskIndex ? { ...t, remindMinutes: null } : t))
    );
    setEditingTaskIndex(null);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMessage(null);

    const trimmedName = name.trim();
    if (!trimmedName) {
      setErrorMessage('Please enter a challenge name (e.g. Winter Arc).');
      return;
    }

    if (tasks.length < 1) {
      setErrorMessage('Please add at least 1 daily task.');
      return;
    }

    if (tasks.length > 10) {
      setErrorMessage('A challenge can have at most 10 daily tasks.');
      return;
    }

    setLoading(true);

    try {
      const user = await getCachedAuthUser(supabase);

      if (!user) {
        router.replace('/login');
        return;
      }

      await ensureUserProfile(supabase, user);

      // Format start date as YYYY-MM-DD
      const startYear = startDate.getFullYear();
      const startMonth = String(startDate.getMonth() + 1).padStart(2, '0');
      const startDay = String(startDate.getDate()).padStart(2, '0');
      const startDateStr = `${startYear}-${startMonth}-${startDay}`;

      // 1. Insert challenge
      const { data: challengeData, error: challengeError } = await supabase
        .from('challenges')
        .insert({
          owner_id: user.id,
          name: trimmedName,
          start_date: startDateStr,
          length_days: effectiveDays,
          grace_days_total: 2,
        })
        .select('id')
        .single();

      if (challengeError) {
        throw new Error(challengeError.message);
      }

      // 2. Insert tasks
      const taskRows = tasks.map((t, idx) => {
        let remindStyle = 'notification';
        let skipIfDone = true;
        let followUp = true;
        try {
          const raw = localStorage.getItem(`arc_draft_reminder_${idx}`);
          if (raw) {
            const parsed = JSON.parse(raw);
            if (parsed.remindStyle === 'alarm' || parsed.remindStyle === 'notification') {
              remindStyle = parsed.remindStyle;
            }
            if (typeof parsed.skipIfDone === 'boolean') skipIfDone = parsed.skipIfDone;
            if (typeof parsed.followUp === 'boolean') followUp = parsed.followUp;
            localStorage.removeItem(`arc_draft_reminder_${idx}`);
          }
        } catch {
          // Ignore malformed draft
        }
        return {
          challenge_id: challengeData.id,
          label: t.label,
          position: idx,
          remind_minutes: t.remindMinutes,
          remind_style: remindStyle,
          skip_if_done: skipIfDone,
          follow_up: followUp,
        };
      });

      const { error: tasksError } = await supabase.from('tasks').insert(taskRows);

      if (tasksError) {
        throw new Error(tasksError.message);
      }

      invalidateAllDataCaches();
      router.push('/today');
      router.refresh();
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Failed to create challenge.';
      setErrorMessage(msg);
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="flex-1 flex flex-col justify-between min-h-screen bg-frost max-w-mobile mx-auto w-full px-5 pt-6 pb-8">
      <div>
        {/* Top Header with Back button */}
        <div className="flex items-center -ml-2 mb-4">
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
              stroke="currentColor"
              strokeWidth="2.4"
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              <polyline points="15 18 9 12 15 6" />
            </svg>
          </button>
        </div>

        {/* Page Title */}
        <h1 className="font-heading font-bold text-[34px] tracking-tight text-ink">
          New challenge
        </h1>

        {/* Error notification if validation fails */}
        {errorMessage && (
          <div
            role="alert"
            className="mt-4 p-3.5 rounded-[14px] bg-red-50 border border-red-200 text-sm text-red-700 flex items-start gap-2.5"
          >
            <svg
              className="w-4 h-4 text-red-500 shrink-0 mt-0.5"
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

        <form onSubmit={handleSubmit} className="mt-6 space-y-6">
          {/* Challenge Name Field */}
          <div>
            <label
              htmlFor="challenge-name"
              className="block text-sm font-semibold text-ink mb-2"
            >
              Name
            </label>
            <input
              id="challenge-name"
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="e.g. Winter Arc"
              required
              className="w-full h-[52px] px-4 rounded-[14px] bg-white border border-[#CBD5E1] text-base text-ink placeholder:text-[#94A3B8] focus:border-accent focus:ring-1 focus:ring-accent outline-none transition-all shadow-2xs"
            />
          </div>

          {/* Length Field */}
          <div>
            <label className="block text-sm font-semibold text-ink mb-2">
              Length
            </label>
            <div className="grid grid-cols-4 gap-2">
              {[30, 60, 90].map((days) => {
                const isSelected = !isCustomLength && lengthDays === days;
                return (
                  <button
                    key={days}
                    type="button"
                    onClick={() => handleSelectLength(days)}
                    className={`h-[48px] rounded-[14px] text-sm font-semibold transition-all min-h-touch flex items-center justify-center ${
                      isSelected
                        ? 'bg-accent text-white shadow-xs'
                        : 'bg-white border border-[#CBD5E1] text-ink hover:bg-slate-50'
                    }`}
                  >
                    {days} days
                  </button>
                );
              })}

              <button
                type="button"
                onClick={handleSelectCustom}
                className={`h-[48px] rounded-[14px] text-sm font-semibold transition-all min-h-touch flex items-center justify-center ${
                  isCustomLength
                    ? 'bg-accent text-white shadow-xs'
                    : 'bg-white border border-[#CBD5E1] text-ink hover:bg-slate-50'
                }`}
              >
                Custom
              </button>
            </div>

            {/* Custom Length Input if Custom is active */}
            {isCustomLength && (
              <div className="mt-3 flex items-center gap-2">
                <input
                  type="number"
                  min={1}
                  max={365}
                  value={customDaysInput}
                  onChange={(e) => setCustomDaysInput(e.target.value)}
                  className="w-24 h-[44px] px-3 rounded-[12px] bg-white border border-[#CBD5E1] text-sm font-semibold text-ink outline-none focus:border-accent"
                />
                <span className="text-sm font-medium text-ink-muted">days total</span>
              </div>
            )}

            {/* Start Date Selector */}
            <div className="mt-4">
              <label
                htmlFor="start-date-input"
                className="block text-xs font-semibold text-ink-muted mb-2"
              >
                Start date
              </label>
              <div className="flex items-center gap-2 flex-wrap">
                <button
                  type="button"
                  onClick={() => handleSelectStartYmd(todayYmd)}
                  className={`h-[44px] px-3.5 rounded-[12px] text-xs font-semibold transition-all min-h-touch ${
                    selectedStartYmd === todayYmd
                      ? 'bg-ink text-white'
                      : 'bg-white border border-[#CBD5E1] text-ink hover:bg-slate-50'
                  }`}
                >
                  Today
                </button>
                <button
                  type="button"
                  onClick={() => handleSelectStartYmd(tomorrowYmd)}
                  className={`h-[44px] px-3.5 rounded-[12px] text-xs font-semibold transition-all min-h-touch ${
                    selectedStartYmd === tomorrowYmd
                      ? 'bg-ink text-white'
                      : 'bg-white border border-[#CBD5E1] text-ink hover:bg-slate-50'
                  }`}
                >
                  Tomorrow
                </button>
                <input
                  id="start-date-input"
                  type="date"
                  min={todayYmd}
                  value={selectedStartYmd}
                  onChange={(e) => handleSelectStartYmd(e.target.value)}
                  className="flex-1 min-w-[140px] h-[44px] px-3 rounded-[12px] bg-white border border-[#CBD5E1] text-xs font-semibold text-ink outline-none focus:border-accent"
                />
              </div>
            </div>

            {/* Starts / Ends Line */}
            <p className="mt-3 text-[14px] text-ink-muted">
              Starts {startFormatted} · Ends {endFormatted}
            </p>
          </div>

          {/* Daily Tasks Section */}
          <div>
            <div className="flex items-center justify-between mb-2">
              <label className="text-sm font-semibold text-ink">
                Daily tasks
              </label>
              <span className="text-sm text-ink-muted">
                {tasks.length} task{tasks.length !== 1 ? 's' : ''}
              </span>
            </div>

            {/* Card enclosing all tasks */}
            <div className="bg-white rounded-[16px] border border-card-border overflow-hidden shadow-2xs divide-y divide-[#F1F5F9]">
              {tasks.map((task, index) => (
                <div
                  key={task.id}
                  className="px-4 py-3.5 flex items-center justify-between gap-3 min-h-[52px]"
                >
                  {/* Task Name */}
                  <span className="text-base text-ink font-medium flex-1 truncate">
                    {task.label}
                  </span>

                  {/* Reminder Chip */}
                  <button
                    type="button"
                    onClick={() => handleOpenReminder(index)}
                    className="shrink-0 h-[32px] px-3 rounded-full bg-accent-tint hover:bg-blue-100 text-accent text-xs font-semibold flex items-center gap-1.5 transition-colors"
                  >
                    <svg
                      className="w-3.5 h-3.5 stroke-accent"
                      viewBox="0 0 24 24"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="2"
                    >
                      <path d="M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9" />
                      <path d="M13.73 21a2 2 0 0 1-3.46 0" />
                    </svg>
                    <span>{formatMinutesToTime(task.remindMinutes)}</span>
                  </button>

                  {/* Remove Button */}
                  <button
                    type="button"
                    onClick={() => handleRemoveTask(index)}
                    aria-label={`Remove ${task.label}`}
                    className="w-8 h-8 flex items-center justify-center rounded-lg text-ink-muted hover:text-ink hover:bg-slate-100 transition-colors"
                  >
                    <svg
                      className="w-4 h-4 stroke-current"
                      viewBox="0 0 24 24"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="2"
                    >
                      <line x1="18" y1="6" x2="6" y2="18" />
                      <line x1="6" y1="6" x2="18" y2="18" />
                    </svg>
                  </button>
                </div>
              ))}

              {/* Add task row / input */}
              {isAddingTask ? (
                <div className="px-4 py-3 flex items-center gap-2">
                  <input
                    type="text"
                    autoFocus
                    value={newTaskInput}
                    onChange={(e) => setNewTaskInput(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        handleAddTask();
                      } else if (e.key === 'Escape') {
                        setIsAddingTask(false);
                      }
                    }}
                    placeholder="Task name (e.g. Read 10 pages)"
                    className="flex-1 h-[40px] px-3 rounded-[10px] bg-slate-50 border border-[#CBD5E1] text-sm text-ink outline-none focus:border-accent"
                  />
                  <button
                    type="button"
                    onClick={handleAddTask}
                    className="h-[40px] px-3 rounded-[10px] bg-accent text-white text-xs font-semibold"
                  >
                    Add
                  </button>
                  <button
                    type="button"
                    onClick={() => setIsAddingTask(false)}
                    className="h-[40px] px-2 text-xs text-ink-muted hover:text-ink"
                  >
                    Cancel
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  disabled={tasks.length >= 10}
                  onClick={() => setIsAddingTask(true)}
                  className="w-full px-4 py-3.5 flex items-center justify-between text-left hover:bg-slate-50 transition-colors disabled:opacity-50"
                >
                  <span className="text-base text-ink-muted">Add a task</span>
                  <svg
                    className="w-5 h-5 text-accent stroke-current"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2.5"
                  >
                    <line x1="12" y1="5" x2="12" y2="19" />
                    <line x1="5" y1="12" x2="19" y2="12" />
                  </svg>
                </button>
              )}
            </div>
          </div>

          {/* Lock note matching screenshot 2 */}
          <div className="flex items-start gap-2.5 pt-1 text-[13px] text-ink-muted leading-snug">
            <svg
              className="w-4 h-4 text-ink-muted shrink-0 mt-0.5"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
            >
              <rect x="3" y="11" width="18" height="11" rx="2" ry="2" />
              <path d="M7 11V7a5 5 0 0 1 10 0v4" />
            </svg>
            <p>
              Tasks lock when Day 1 starts. Reminder times can still change.
            </p>
          </div>

          {/* Start Challenge CTA Button */}
          <div className="pt-4">
            <button
              type="submit"
              disabled={loading}
              className="w-full h-[52px] rounded-[14px] bg-accent hover:bg-accent-hover text-white font-semibold text-base flex items-center justify-center transition-colors active:scale-[0.99] disabled:opacity-70 disabled:cursor-not-allowed shadow-xs min-h-touch"
            >
              {loading ? (
                <span className="flex items-center gap-2">
                  <svg
                    className="animate-spin h-5 w-5 text-white"
                    xmlns="http://www.w3.org/2000/svg"
                    fill="none"
                    viewBox="0 0 24 24"
                  >
                    <circle
                      className="opacity-25"
                      cx="12"
                      cy="12"
                      r="10"
                      stroke="currentColor"
                      strokeWidth="4"
                    />
                    <path
                      className="opacity-75"
                      fill="currentColor"
                      d="M4 12a8 8 0 018-8v4a4 4 0 00-4 4H4z"
                    />
                  </svg>
                  Starting challenge...
                </span>
              ) : (
                'Start challenge'
              )}
            </button>
          </div>
        </form>
      </div>

      {/* Reminder Time Picker Modal */}
      {editingTaskIndex !== null && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 backdrop-blur-xs p-4">
          <div className="bg-white rounded-[20px] p-6 w-full max-w-xs shadow-xl border border-card-border animate-in fade-in zoom-in-95">
            <h3 className="font-heading font-bold text-lg text-ink">
              Reminder time
            </h3>
            <p className="text-xs text-ink-muted mt-1">
              Select what time to receive daily reminder
            </p>

            <div className="mt-4">
              <input
                type="time"
                value={timePickerValue}
                onChange={(e) => setTimePickerValue(e.target.value)}
                className="w-full h-[48px] px-3 rounded-[12px] bg-slate-50 border border-[#CBD5E1] text-lg font-semibold text-center text-ink outline-none focus:border-accent"
              />
            </div>

            <div className="mt-5 space-y-2">
              <button
                type="button"
                onClick={handleSaveReminder}
                className="w-full h-[44px] rounded-[12px] bg-accent text-white font-semibold text-sm"
              >
                Set reminder
              </button>
              <button
                type="button"
                onClick={handleClearReminder}
                className="w-full h-[44px] rounded-[12px] bg-slate-100 hover:bg-slate-200 text-ink font-medium text-sm transition-colors"
              >
                Remove reminder
              </button>
              <button
                type="button"
                onClick={() => setEditingTaskIndex(null)}
                className="w-full h-[36px] text-xs text-ink-muted hover:text-ink font-medium"
              >
                Cancel
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
