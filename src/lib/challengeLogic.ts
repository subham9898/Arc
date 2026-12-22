/**
 * Pure functions for Arc challenge day calculation, rollover, backfill, and streak tracking with grace days.
 * Plan Reference: PLAN.md (Sections 4 & 5)
 */

export interface StreakResult {
  currentStreak: number;
  graceDaysRemaining: number;
  graceDaysUsed: number;
  isTodayComplete: boolean;
  isYesterdayComplete: boolean;
}

/**
 * Calculates the effective application calendar date (YYYY-MM-DD) based on the user's rollover hour.
 * Default rollover is 4 AM local time (night owls are not penalised).
 */
export function getCurrentAppDate(
  now: Date = new Date(),
  rolloverHour: number = 4,
  timeZone?: string
): string {
  const tz = timeZone || Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
  
  // Shift the time by -rolloverHour so that hours before rolloverHour belong to the previous day
  const shifted = new Date(now.getTime() - rolloverHour * 60 * 60 * 1000);
  
  // Format in ISO YYYY-MM-DD in the target time zone
  const formatter = new Intl.DateTimeFormat('en-CA', {
    timeZone: tz,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  });
  
  return formatter.format(shifted);
}

/**
 * Gets the previous calendar date (YYYY-MM-DD).
 */
export function getYesterdayDate(dateStr: string): string {
  const [year, month, day] = dateStr.split('-').map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  date.setUTCDate(date.getUTCDate() - 1);
  return date.toISOString().split('T')[0];
}

/**
 * Determines whether backfilling yesterday's tasks is allowed.
 * Rule: Yesterday's tasks can be ticked until noon local time.
 */
export function isBackfillAllowed(
  now: Date = new Date(),
  timeZone?: string
): boolean {
  const tz = timeZone || Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
  const hourFormatter = new Intl.DateTimeFormat('en-US', {
    timeZone: tz,
    hour: 'numeric',
    hour12: false,
  });
  const currentHour = parseInt(hourFormatter.format(now), 10);
  return currentHour < 12;
}

/**
 * Calculates the 1-indexed day number ("Day X of N") for a challenge.
 * Returns 1 on start date, clamped to lengthDays.
 */
export function calculateDayNumber(
  startDateStr: string,
  currentAppDateStr: string,
  lengthDays: number
): number {
  const [sYear, sMonth, sDay] = startDateStr.split('-').map(Number);
  const [cYear, cMonth, cDay] = currentAppDateStr.split('-').map(Number);
  
  const startUtc = Date.UTC(sYear, sMonth - 1, sDay);
  const currentUtc = Date.UTC(cYear, cMonth - 1, cDay);
  
  const diffDays = Math.floor((currentUtc - startUtc) / (1000 * 60 * 60 * 24));
  
  if (diffDays < 0) return 0;
  return Math.min(diffDays + 1, lengthDays);
}

export interface ChallengeLifecycleStatus {
  isNotStartedYet: boolean;
  isCompleted: boolean;
  isLastDay: boolean;
  daysUntilStart: number;
  elapsedCalendarDays: number;
}

/**
 * Determines whether a challenge has not started yet, is active, on its last day, or completed.
 */
export function getChallengeLifecycleStatus(
  startDateStr: string,
  currentAppDateStr: string,
  lengthDays: number
): ChallengeLifecycleStatus {
  const [sYear, sMonth, sDay] = startDateStr.split('-').map(Number);
  const [cYear, cMonth, cDay] = currentAppDateStr.split('-').map(Number);

  const startUtc = Date.UTC(sYear, sMonth - 1, sDay);
  const currentUtc = Date.UTC(cYear, cMonth - 1, cDay);

  const diffDays = Math.floor((currentUtc - startUtc) / (1000 * 60 * 60 * 24));
  const elapsedCalendarDays = diffDays + 1;

  return {
    isNotStartedYet: diffDays < 0,
    isCompleted: elapsedCalendarDays > lengthDays,
    isLastDay: elapsedCalendarDays === lengthDays,
    daysUntilStart: diffDays < 0 ? Math.abs(diffDays) : 0,
    elapsedCalendarDays,
  };
}

/**
 * Returns how many tasks were active on a specific app calendar date.
 * Tasks added mid-challenge only count from their added_date forward.
 */
export function getRequiredTasksCountForDate(
  dateStr: string,
  startDateStr: string,
  tasksAddedDates?: Array<string | null | undefined>,
  fallbackTotalCount: number = 0
): number {
  if (!tasksAddedDates || tasksAddedDates.length === 0) {
    return fallbackTotalCount;
  }
  return tasksAddedDates.filter((d) => (d || startDateStr) <= dateStr).length;
}

/**
 * Calculates total completion percentage across active challenge days,
 * counting tasks added mid-challenge only from the day they were added.
 */
export function calculateTasksDonePercent(params: {
  startDateStr: string;
  currentAppDateStr: string;
  lengthDays: number;
  dailyChecksCount: Record<string, number>;
  totalTasksCount: number;
  tasksAddedDates?: Array<string | null | undefined>;
}): number {
  const {
    startDateStr,
    currentAppDateStr,
    lengthDays,
    dailyChecksCount,
    totalTasksCount,
    tasksAddedDates,
  } = params;

  if (totalTasksCount <= 0 || currentAppDateStr < startDateStr) return 0;

  const [sYear, sMonth, sDay] = startDateStr.split('-').map(Number);
  const [cYear, cMonth, cDay] = currentAppDateStr.split('-').map(Number);

  const startUtc = Date.UTC(sYear, sMonth - 1, sDay);
  const maxEndUtc = startUtc + (lengthDays - 1) * 24 * 60 * 60 * 1000;
  const effectiveEndUtc = Math.min(Date.UTC(cYear, cMonth - 1, cDay), maxEndUtc);

  let totalDue = 0;
  let totalChecks = 0;
  let iterUtc = startUtc;

  while (iterUtc <= effectiveEndUtc) {
    const dateStr = new Date(iterUtc).toISOString().split('T')[0];
    const req = getRequiredTasksCountForDate(
      dateStr,
      startDateStr,
      tasksAddedDates,
      totalTasksCount
    );
    totalDue += req;
    totalChecks += dailyChecksCount[dateStr] || 0;
    iterUtc += 24 * 60 * 60 * 1000;
  }

  if (totalDue === 0) return 0;
  return Math.min(100, Math.round((totalChecks / totalDue) * 100));
}

/**
 * Calculates current streak and remaining grace days.
 * Rule:
 * - 2 grace days per challenge, used automatically on a missed day so the streak does not reset.
 * - Today does not break the streak if it's still in progress.
 * - Tasks added mid-challenge only count from their added_date forward.
 */
export function calculateStreakAndGraceDays(params: {
  startDateStr: string;
  currentAppDateStr: string;
  totalTasksCount: number;
  dailyChecksCount: Record<string, number>;
  graceDaysTotal?: number;
  tasksAddedDates?: Array<string | null | undefined>;
}): StreakResult {
  const {
    startDateStr,
    currentAppDateStr,
    totalTasksCount,
    dailyChecksCount,
    graceDaysTotal = 2,
    tasksAddedDates,
  } = params;

  if (totalTasksCount <= 0) {
    return {
      currentStreak: 0,
      graceDaysRemaining: graceDaysTotal,
      graceDaysUsed: 0,
      isTodayComplete: false,
      isYesterdayComplete: false,
    };
  }

  const [sYear, sMonth, sDay] = startDateStr.split('-').map(Number);
  const [cYear, cMonth, cDay] = currentAppDateStr.split('-').map(Number);

  const startUtc = Date.UTC(sYear, sMonth - 1, sDay);
  const currentUtc = Date.UTC(cYear, cMonth - 1, cDay);

  let currentStreak = 0;
  let graceDaysRemaining = graceDaysTotal;
  let graceDaysUsed = 0;

  const yesterdayStr = getYesterdayDate(currentAppDateStr);
  const yesterdayRequired = getRequiredTasksCountForDate(
    yesterdayStr,
    startDateStr,
    tasksAddedDates,
    totalTasksCount
  );
  const todayRequired = getRequiredTasksCountForDate(
    currentAppDateStr,
    startDateStr,
    tasksAddedDates,
    totalTasksCount
  );

  const isYesterdayComplete =
    yesterdayRequired > 0 && (dailyChecksCount[yesterdayStr] || 0) >= yesterdayRequired;
  const isTodayComplete =
    todayRequired > 0 && (dailyChecksCount[currentAppDateStr] || 0) >= todayRequired;

  // If current date is before start date
  if (currentUtc < startUtc) {
    return {
      currentStreak: 0,
      graceDaysRemaining: graceDaysTotal,
      graceDaysUsed: 0,
      isTodayComplete: false,
      isYesterdayComplete: false,
    };
  }

  // Iterate day by day from startDate up to yesterday
  let iterUtc = startUtc;
  while (iterUtc < currentUtc) {
    const iterDate = new Date(iterUtc);
    const dateStr = iterDate.toISOString().split('T')[0];
    const checks = dailyChecksCount[dateStr] || 0;
    const dayRequired = getRequiredTasksCountForDate(
      dateStr,
      startDateStr,
      tasksAddedDates,
      totalTasksCount
    );

    if (dayRequired <= 0 || checks >= dayRequired) {
      currentStreak += 1;
    } else {
      // Missed day
      if (graceDaysRemaining > 0) {
        graceDaysRemaining -= 1;
        graceDaysUsed += 1;
        // Streak is preserved through grace day
      } else {
        // No grace days left: streak resets
        currentStreak = 0;
      }
    }

    iterUtc += 24 * 60 * 60 * 1000;
  }

  // If today is complete, add 1 to streak
  if (isTodayComplete) {
    currentStreak += 1;
  }

  return {
    currentStreak,
    graceDaysRemaining,
    graceDaysUsed,
    isTodayComplete,
    isYesterdayComplete,
  };
}

export interface GraceShieldStatus {
  isEveningWindow: boolean;
  shouldShowWarning: boolean;
  hoursUntilRollover: number;
  minutesUntilRollover: number;
  countdownLabel: string;
  undoneCount: number;
  warningMessage: string | null;
  lockInMessage: string | null;
}

/**
 * Formats minutes remaining into a crisp label (e.g. "4h 20m", "5h", "45m").
 */
export function formatCountdownMinutes(totalMinutes: number): string {
  const clamped = Math.max(0, Math.round(totalMinutes));
  const hours = Math.floor(clamped / 60);
  const mins = clamped % 60;
  if (hours > 0 && mins > 0) return `${hours}h ${mins}m`;
  if (hours > 0) return `${hours}h`;
  return `${mins}m`;
}

/**
 * Calculates the Grace Shield alert status before the daily rollover cutoff.
 * Warns users from 9:00 PM until the rollover cutoff (default 4 AM) if tasks are undone,
 * reminding them that an incomplete day burns 1 grace day.
 */
export function getGraceShieldStatus(params: {
  now?: Date;
  rolloverHour?: number;
  timeZone?: string;
  totalTasks: number;
  doneCount: number;
  graceDaysRemaining: number;
  graceDaysTotal?: number;
  dayNumber: number;
}): GraceShieldStatus {
  const {
    now = new Date(),
    rolloverHour = 4,
    timeZone,
    totalTasks,
    doneCount,
    graceDaysRemaining,
    graceDaysTotal = 2,
    dayNumber,
  } = params;

  const tz = timeZone || Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
  const timeFormatter = new Intl.DateTimeFormat('en-US', {
    timeZone: tz,
    hour: 'numeric',
    minute: 'numeric',
    hour12: false,
  });
  const parts = timeFormatter.formatToParts(now);
  const rawHour = parseInt(parts.find((p) => p.type === 'hour')?.value || '0', 10);
  const currentHour = rawHour % 24;
  const currentMinute = parseInt(parts.find((p) => p.type === 'minute')?.value || '0', 10);

  // Evening window: 9 PM (21:00) through rolloverHour (e.g. 04:00)
  const isEveningWindow = currentHour >= 21 || currentHour < rolloverHour;

  const currentTotalMins = currentHour * 60 + currentMinute;
  const rolloverTotalMins = rolloverHour * 60;
  let minutesUntilRollover = 0;

  if (currentHour >= 21) {
    minutesUntilRollover = 24 * 60 - currentTotalMins + rolloverTotalMins;
  } else if (currentHour < rolloverHour) {
    minutesUntilRollover = Math.max(0, rolloverTotalMins - currentTotalMins);
  }

  const hoursUntilRollover = Math.floor(minutesUntilRollover / 60);
  const countdownLabel = formatCountdownMinutes(minutesUntilRollover);

  const undoneCount = Math.max(0, totalTasks - doneCount);
  const isLockedIn = totalTasks > 0 && doneCount >= totalTasks;
  const shouldShowWarning = isEveningWindow && undoneCount > 0;

  let warningMessage: string | null = null;
  if (shouldShowWarning) {
    const s = undoneCount === 1 ? '' : 's';
    const rolloverFormatted = `${rolloverHour % 12 === 0 ? 12 : rolloverHour % 12}:00 AM`;
    const gracePlural = graceDaysRemaining === 1 ? 'grace day' : 'grace days';
    warningMessage = `${undoneCount} task${s} left today. Finish before ${rolloverFormatted} or 1 of your ${graceDaysRemaining} ${gracePlural} will be consumed.`;
  }

  let lockInMessage: string | null = null;
  if (isLockedIn) {
    lockInMessage = `Day ${dayNumber} locked in! ${graceDaysRemaining} of ${graceDaysTotal} grace days intact.`;
  }

  return {
    isEveningWindow,
    shouldShowWarning,
    hoursUntilRollover,
    minutesUntilRollover,
    countdownLabel,
    undoneCount,
    warningMessage,
    lockInMessage,
  };
}

export type TaskPhase = 'morning' | 'day' | 'night';

function getLocalHourAndMinute(now: Date, timeZone?: string): { hour: number; minute: number } {
  const tz = timeZone || Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
  const formatter = new Intl.DateTimeFormat('en-US', {
    timeZone: tz,
    hour: 'numeric',
    minute: 'numeric',
    hour12: false,
  });
  const parts = formatter.formatToParts(now);
  const rawHour = parseInt(parts.find((p) => p.type === 'hour')?.value || '0', 10);
  const minute = parseInt(parts.find((p) => p.type === 'minute')?.value || '0', 10);
  return { hour: rawHour % 24, minute };
}

/**
 * Determines the current daily block: Morning (rollover–11 AM), Day (11 AM–7 PM), or Night (7 PM–rollover).
 */
export function getCurrentTimePhase(
  now: Date = new Date(),
  rolloverHour: number = 4,
  timeZone?: string
): TaskPhase {
  const { hour } = getLocalHourAndMinute(now, timeZone);
  if (hour >= rolloverHour && hour < 11) return 'morning';
  if (hour >= 11 && hour < 19) return 'day';
  return 'night';
}

export interface SleepGateStatus {
  isWindDown: boolean;
  isLightsOut: boolean;
  minutesUntilSleep: number;
  countdownLabel: string;
  sleepLabel: string;
}

/**
 * Calculates Wind-Down (45 min before target sleepHour) and Lights-Out gate status.
 */
export function getSleepGateStatus(params: {
  now?: Date;
  sleepHour?: number;
  rolloverHour?: number;
  timeZone?: string;
}): SleepGateStatus {
  const { now = new Date(), sleepHour = 22, rolloverHour = 4, timeZone } = params;
  const { hour, minute } = getLocalHourAndMinute(now, timeZone);
  const currentTotalMins = hour * 60 + minute;
  const sleepTotalMins = sleepHour * 60;

  const isLightsOut = hour >= sleepHour || hour < rolloverHour;
  const diffToSleep = sleepTotalMins - currentTotalMins;
  const isWindDown = !isLightsOut && diffToSleep > 0 && diffToSleep <= 45;
  const minutesUntilSleep = isWindDown ? diffToSleep : 0;

  const period = sleepHour >= 12 ? 'PM' : 'AM';
  const h12 = sleepHour % 12 === 0 ? 12 : sleepHour % 12;

  return {
    isWindDown,
    isLightsOut,
    minutesUntilSleep,
    countdownLabel: formatCountdownMinutes(minutesUntilSleep),
    sleepLabel: `${h12}:00 ${period}`,
  };
}

export type WakeWindowStatus = 'early' | 'on_time' | 'late';

/**
 * Checks if current local time falls within the user's target wake window (e.g. 4:00 AM–5:15 AM).
 */
export function getWakeWindowStatus(params: {
  now?: Date;
  wakeStartMins?: number;
  wakeEndMins?: number;
  timeZone?: string;
}): WakeWindowStatus {
  const { now = new Date(), wakeStartMins = 240, wakeEndMins = 315, timeZone } = params;
  const { hour, minute } = getLocalHourAndMinute(now, timeZone);
  const totalMins = hour * 60 + minute;
  if (totalMins < wakeStartMins) return 'early';
  if (totalMins <= wakeEndMins) return 'on_time';
  return 'late';
}

