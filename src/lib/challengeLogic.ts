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

/**
 * Calculates current streak and remaining grace days.
 * Rule:
 * - 2 grace days per challenge, used automatically on a missed day so the streak does not reset.
 * - Today does not break the streak if it's still in progress.
 */
export function calculateStreakAndGraceDays(params: {
  startDateStr: string;
  currentAppDateStr: string;
  totalTasksCount: number;
  dailyChecksCount: Record<string, number>;
  graceDaysTotal?: number;
}): StreakResult {
  const {
    startDateStr,
    currentAppDateStr,
    totalTasksCount,
    dailyChecksCount,
    graceDaysTotal = 2,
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
  const isYesterdayComplete =
    (dailyChecksCount[yesterdayStr] || 0) >= totalTasksCount;
  const isTodayComplete =
    (dailyChecksCount[currentAppDateStr] || 0) >= totalTasksCount;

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

    if (checks >= totalTasksCount) {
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
  undoneCount: number;
  warningMessage: string | null;
  lockInMessage: string | null;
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
  const hourFormatter = new Intl.DateTimeFormat('en-US', {
    timeZone: tz,
    hour: 'numeric',
    hour12: false,
  });
  const currentHour = parseInt(hourFormatter.format(now), 10);

  // Evening window: 9 PM (21:00) through rolloverHour (e.g. 04:00)
  const isEveningWindow = currentHour >= 21 || currentHour < rolloverHour;

  let hoursUntilRollover = 0;
  if (currentHour >= 21) {
    hoursUntilRollover = 24 - currentHour + rolloverHour;
  } else if (currentHour < rolloverHour) {
    hoursUntilRollover = rolloverHour - currentHour;
  }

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
    undoneCount,
    warningMessage,
    lockInMessage,
  };
}
