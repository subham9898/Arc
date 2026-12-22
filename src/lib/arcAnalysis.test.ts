import { test } from 'node:test';
import assert from 'node:assert';
import { buildArcAnalysisReport } from './arcAnalysis.ts';

test('buildArcAnalysisReport calculates streaks, weekly breakdown, habits, urges, and dont-dos', () => {
  const summary = buildArcAnalysisReport({
    challengeName: '30-Day Focus Arc',
    startDateStr: '2026-11-01',
    lengthDays: 7,
    currentAppDateStr: '2026-11-07',
    graceDaysUsed: 1,
    graceDaysRemaining: 1,
    currentStreak: 4,
    tasks: [
      { id: 't1', label: 'Sadhana', added_date: '2026-11-01', phase: 'morning', is_first_win: true },
      { id: 't2', label: 'Read book', added_date: '2026-11-04', place: 'HR office', min_floor: '2 pages' },
    ],
    dailyChecks: {
      '2026-11-01': 1,
      '2026-11-02': 1,
      '2026-11-03': 0,
      '2026-11-04': 2,
      '2026-11-05': 2,
      '2026-11-06': 2,
      '2026-11-07': 2,
    },
    checkedTaskIdsByDate: {
      '2026-11-01': ['t1'],
      '2026-11-02': ['t1'],
      '2026-11-03': [],
      '2026-11-04': ['t1', 't2'],
      '2026-11-05': ['t1', 't2'],
      '2026-11-06': ['t1', 't2'],
      '2026-11-07': ['t1', 't2'],
    },
    urgeLogs: [
      { outcome: 'resisted' },
      { outcome: 'resisted' },
      { outcome: 'slipped', trigger_tag: 'Late night' },
    ],
    dontDoItems: [{ content: 'No Instagram after 9 PM' }],
  });

  assert.strictEqual(summary.endDateStr, '2026-11-07');
  assert.strictEqual(summary.fullyDoneDays, 6);
  assert.strictEqual(summary.missedZeroDays, 1);
  assert.strictEqual(summary.bestStreak, 4);
  assert.strictEqual(summary.totalChecksDone, 10);
  assert.strictEqual(summary.totalPossibleChecks, 11);
  assert.strictEqual(summary.overallPercent, 91);
  assert.ok(summary.reportText.includes('Week 1 (Days 1-7): 6/7 days fully done'));
  assert.ok(summary.reportText.includes('Urges resisted:   2'));
  assert.ok(summary.reportText.includes('Trigger patterns: Late night (1)'));
  assert.ok(summary.reportText.includes('1. No Instagram after 9 PM'));
  assert.strictEqual(summary.filename, '30-day-focus-arc-7d-analysis-2026-11-01.txt');
});
