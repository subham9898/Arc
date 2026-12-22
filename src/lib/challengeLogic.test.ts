import { test } from 'node:test';
import assert from 'node:assert';
import {
  getCurrentAppDate,
  getYesterdayDate,
  isBackfillAllowed,
  calculateDayNumber,
  calculateStreakAndGraceDays,
  calculateTasksDonePercent,
  getGraceShieldStatus,
  getChallengeLifecycleStatus,
  getCurrentTimePhase,
  getSleepGateStatus,
  getWakeWindowStatus,
} from './challengeLogic.ts';

test('Day rollover rule: before rollover hour belongs to previous day', () => {
  // 3:30 AM on Nov 30 in UTC
  const preRollover = new Date('2026-11-30T03:30:00Z');
  const appDate = getCurrentAppDate(preRollover, 4, 'UTC');
  assert.strictEqual(appDate, '2026-11-29');

  // 4:00 AM on Nov 30 in UTC
  const atRollover = new Date('2026-11-30T04:00:00Z');
  const appDateAt = getCurrentAppDate(atRollover, 4, 'UTC');
  assert.strictEqual(appDateAt, '2026-11-30');

  // 11:00 PM on Nov 30 in UTC
  const postRollover = new Date('2026-11-30T23:00:00Z');
  const appDatePost = getCurrentAppDate(postRollover, 4, 'UTC');
  assert.strictEqual(appDatePost, '2026-11-30');
});

test('Backfill window: allowed until noon local time', () => {
  const morning = new Date('2026-11-30T11:45:00Z');
  assert.strictEqual(isBackfillAllowed(morning, 'UTC'), true);

  const exactlyNoon = new Date('2026-11-30T12:00:00Z');
  assert.strictEqual(isBackfillAllowed(exactlyNoon, 'UTC'), false);

  const afternoon = new Date('2026-11-30T15:00:00Z');
  assert.strictEqual(isBackfillAllowed(afternoon, 'UTC'), false);
});

test('Day number calculation: 1-indexed and correctly clamped', () => {
  assert.strictEqual(calculateDayNumber('2026-11-01', '2026-11-01', 60), 1);
  assert.strictEqual(calculateDayNumber('2026-11-01', '2026-11-12', 60), 12);
  assert.strictEqual(calculateDayNumber('2026-11-01', '2027-01-15', 60), 60);
  assert.strictEqual(calculateDayNumber('2026-11-05', '2026-11-01', 60), 0);
});

test('Yesterday date calculation', () => {
  assert.strictEqual(getYesterdayDate('2026-12-01'), '2026-11-30');
  assert.strictEqual(getYesterdayDate('2026-01-01'), '2025-12-31');
});

test('Streak and grace days: perfect streak', () => {
  const result = calculateStreakAndGraceDays({
    startDateStr: '2026-11-01',
    currentAppDateStr: '2026-11-04',
    totalTasksCount: 3,
    dailyChecksCount: {
      '2026-11-01': 3,
      '2026-11-02': 3,
      '2026-11-03': 3,
      '2026-11-04': 3, // today is complete
    },
    graceDaysTotal: 2,
  });

  assert.strictEqual(result.currentStreak, 4);
  assert.strictEqual(result.graceDaysRemaining, 2);
  assert.strictEqual(result.graceDaysUsed, 0);
  assert.strictEqual(result.isTodayComplete, true);
});

test('Streak and grace days: automatic grace day on miss protects streak', () => {
  // Day 1: done, Day 2: missed, Day 3: done, Day 4 (today): in progress (1 of 3)
  const result = calculateStreakAndGraceDays({
    startDateStr: '2026-11-01',
    currentAppDateStr: '2026-11-04',
    totalTasksCount: 3,
    dailyChecksCount: {
      '2026-11-01': 3,
      '2026-11-02': 1, // missed day
      '2026-11-03': 3,
      '2026-11-04': 1, // today in progress
    },
    graceDaysTotal: 2,
  });

  // Streak preserved thanks to 1 grace day used for Day 2
  assert.strictEqual(result.currentStreak, 2);
  assert.strictEqual(result.graceDaysRemaining, 1);
  assert.strictEqual(result.graceDaysUsed, 1);
  assert.strictEqual(result.isTodayComplete, false);
});

test('Streak and grace days: exhausts grace days and resets streak', () => {
  // Day 1: done, Day 2: miss (uses grace 1), Day 3: miss (uses grace 2), Day 4: miss (streak resets), Day 5: done
  const result = calculateStreakAndGraceDays({
    startDateStr: '2026-11-01',
    currentAppDateStr: '2026-11-05',
    totalTasksCount: 3,
    dailyChecksCount: {
      '2026-11-01': 3,
      '2026-11-02': 0, // grace day 1 used
      '2026-11-03': 0, // grace day 2 used
      '2026-11-04': 0, // no grace days left -> streak resets to 0
      '2026-11-05': 3, // today complete -> streak becomes 1
    },
    graceDaysTotal: 2,
  });

  assert.strictEqual(result.currentStreak, 1);
  assert.strictEqual(result.graceDaysRemaining, 0);
  assert.strictEqual(result.graceDaysUsed, 2);
  assert.strictEqual(result.isTodayComplete, true);
});

test('Grace shield status: warns during evening countdown when tasks are undone', () => {
  // 9:30 PM (21:30) with 2 of 5 tasks undone
  const eveningDate = new Date('2026-11-30T21:30:00Z');
  const status = getGraceShieldStatus({
    now: eveningDate,
    rolloverHour: 4,
    timeZone: 'UTC',
    totalTasks: 5,
    doneCount: 3,
    graceDaysRemaining: 2,
    dayNumber: 12,
  });

  assert.strictEqual(status.isEveningWindow, true);
  assert.strictEqual(status.shouldShowWarning, true);
  assert.strictEqual(status.undoneCount, 2);
  assert.match(status.warningMessage || '', /2 tasks left today/);
  assert.match(status.warningMessage || '', /2 grace days will be consumed/);
});

test('Grace shield status: does not warn during daytime', () => {
  // 2:00 PM (14:00) with undone tasks
  const afternoonDate = new Date('2026-11-30T14:00:00Z');
  const status = getGraceShieldStatus({
    now: afternoonDate,
    rolloverHour: 4,
    timeZone: 'UTC',
    totalTasks: 5,
    doneCount: 2,
    graceDaysRemaining: 2,
    dayNumber: 12,
  });

  assert.strictEqual(status.isEveningWindow, false);
  assert.strictEqual(status.shouldShowWarning, false);
});

test('Grace shield status: confirms lock-in when all tasks are complete', () => {
  const status = getGraceShieldStatus({
    now: new Date('2026-11-30T21:30:00Z'),
    rolloverHour: 4,
    timeZone: 'UTC',
    totalTasks: 5,
    doneCount: 5,
    graceDaysRemaining: 2,
    dayNumber: 12,
  });

  assert.strictEqual(status.shouldShowWarning, false);
  assert.match(status.lockInMessage || '', /Day 12 locked in/);
});

test('Grace shield status: shows exact hours and minutes until cutoff (11:40 PM -> 4h 20m)', () => {
  const status = getGraceShieldStatus({
    now: new Date('2026-11-30T23:40:00Z'),
    rolloverHour: 4,
    timeZone: 'UTC',
    totalTasks: 5,
    doneCount: 2,
    graceDaysRemaining: 2,
    dayNumber: 12,
  });

  assert.strictEqual(status.isEveningWindow, true);
  assert.strictEqual(status.minutesUntilRollover, 260);
  assert.strictEqual(status.hoursUntilRollover, 4);
  assert.strictEqual(status.countdownLabel, '4h 20m');
});

test('Challenge lifecycle status: not started, active, last day, and completed', () => {
  const beforeStart = getChallengeLifecycleStatus('2026-12-10', '2026-12-08', 30);
  assert.strictEqual(beforeStart.isNotStartedYet, true);
  assert.strictEqual(beforeStart.daysUntilStart, 2);
  assert.strictEqual(beforeStart.isCompleted, false);

  const lastDay = getChallengeLifecycleStatus('2026-11-01', '2026-11-30', 30);
  assert.strictEqual(lastDay.isLastDay, true);
  assert.strictEqual(lastDay.isCompleted, false);

  const completed = getChallengeLifecycleStatus('2026-11-01', '2026-12-01', 30);
  assert.strictEqual(completed.isCompleted, true);
  assert.strictEqual(completed.elapsedCalendarDays, 31);
});

test('Mid-challenge added task: preserves past days streak, grace days, and done %', () => {
  const tasksAddedDates = ['2026-11-01', '2026-11-01', '2026-11-04'];

  const result = calculateStreakAndGraceDays({
    startDateStr: '2026-11-01',
    currentAppDateStr: '2026-11-04',
    totalTasksCount: 3,
    tasksAddedDates,
    dailyChecksCount: {
      '2026-11-01': 2,
      '2026-11-02': 2,
      '2026-11-03': 2,
      '2026-11-04': 3, // newly added task completed today too
    },
    graceDaysTotal: 2,
  });

  assert.strictEqual(result.currentStreak, 4);
  assert.strictEqual(result.graceDaysRemaining, 2);
  assert.strictEqual(result.graceDaysUsed, 0);
  assert.strictEqual(result.isTodayComplete, true);

  const pct = calculateTasksDonePercent({
    startDateStr: '2026-11-01',
    currentAppDateStr: '2026-11-04',
    lengthDays: 30,
    dailyChecksCount: {
      '2026-11-01': 2,
      '2026-11-02': 2,
      '2026-11-03': 2,
      '2026-11-04': 3,
    },
    totalTasksCount: 3,
    tasksAddedDates,
  });

  // 9 due total (2+2+2+3), 9 completed -> 100%
  assert.strictEqual(pct, 100);
});

test('Time phase, sleep gate, and wake window status', () => {
  assert.strictEqual(getCurrentTimePhase(new Date('2026-12-01T05:00:00Z'), 4, 'UTC'), 'morning');
  assert.strictEqual(getCurrentTimePhase(new Date('2026-12-01T14:00:00Z'), 4, 'UTC'), 'day');
  assert.strictEqual(getCurrentTimePhase(new Date('2026-12-01T21:30:00Z'), 4, 'UTC'), 'night');

  const windDown = getSleepGateStatus({
    now: new Date('2026-12-01T21:30:00Z'),
    sleepHour: 22,
    rolloverHour: 4,
    timeZone: 'UTC',
  });
  assert.strictEqual(windDown.isWindDown, true);
  assert.strictEqual(windDown.isLightsOut, false);
  assert.strictEqual(windDown.minutesUntilSleep, 30);

  const lightsOut = getSleepGateStatus({
    now: new Date('2026-12-01T22:15:00Z'),
    sleepHour: 22,
    rolloverHour: 4,
    timeZone: 'UTC',
  });
  assert.strictEqual(lightsOut.isLightsOut, true);
  assert.strictEqual(lightsOut.sleepLabel, '10:00 PM');

  assert.strictEqual(
    getWakeWindowStatus({ now: new Date('2026-12-01T04:45:00Z'), timeZone: 'UTC' }),
    'on_time'
  );
  assert.strictEqual(
    getWakeWindowStatus({ now: new Date('2026-12-01T06:30:00Z'), timeZone: 'UTC' }),
    'late'
  );
});
