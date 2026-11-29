import { test } from 'node:test';
import assert from 'node:assert';
import {
  getCurrentAppDate,
  getYesterdayDate,
  isBackfillAllowed,
  calculateDayNumber,
  calculateStreakAndGraceDays,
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
