export interface AnalysisTaskInput {
  id: string;
  label: string;
  added_date?: string | null;
  phase?: string | null;
  place?: string | null;
  min_floor?: string | null;
  is_first_win?: boolean;
}

export interface AnalysisUrgeInput {
  outcome: 'resisted' | 'slipped';
  trigger_tag?: string | null;
}

export interface AnalysisDontDoInput {
  content: string;
}

export interface ArcAnalysisSummary {
  endDateStr: string;
  bestStreak: number;
  fullyDoneDays: number;
  partialDays: number;
  missedZeroDays: number;
  totalChecksDone: number;
  totalPossibleChecks: number;
  overallPercent: number;
  reportText: string;
  filename: string;
}

function addDaysUtc(dateStr: string, offsetDays: number): string {
  const [y, m, d] = dateStr.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + offsetDays));
  return dt.toISOString().split('T')[0];
}

/**
 * Builds a complete, human-readable end-of-challenge Arc analysis summary and downloadable text report.
 */
export function buildArcAnalysisReport(params: {
  challengeName: string;
  startDateStr: string;
  lengthDays: number;
  currentAppDateStr: string;
  graceDaysUsed: number;
  graceDaysRemaining: number;
  currentStreak: number;
  tasks: AnalysisTaskInput[];
  dailyChecks: Record<string, number>;
  checkedTaskIdsByDate: Record<string, string[]>;
  urgeLogs?: AnalysisUrgeInput[];
  dontDoItems?: AnalysisDontDoInput[];
}): ArcAnalysisSummary {
  const {
    challengeName,
    startDateStr,
    lengthDays,
    currentAppDateStr,
    graceDaysUsed,
    graceDaysRemaining,
    currentStreak,
    tasks,
    dailyChecks,
    checkedTaskIdsByDate,
    urgeLogs = [],
    dontDoItems = [],
  } = params;

  const endDateStr = addDaysUtc(startDateStr, Math.max(0, lengthDays - 1));
  const evaluatedEndDate = currentAppDateStr < endDateStr ? currentAppDateStr : endDateStr;

  let bestStreak = 0;
  let runningStreak = 0;
  let fullyDoneDays = 0;
  let partialDays = 0;
  let missedZeroDays = 0;
  let totalChecksDone = 0;
  let totalPossibleChecks = 0;

  const dayRows: Array<{
    dayNumber: number;
    dateStr: string;
    done: number;
    req: number;
    state: 'DONE' | 'PARTIAL' | 'MISSED';
  }> = [];

  for (let i = 1; i <= lengthDays; i++) {
    const dStr = addDaysUtc(startDateStr, i - 1);
    if (dStr > evaluatedEndDate) break;

    const req = tasks.filter((t) => (t.added_date || startDateStr) <= dStr).length;
    const done = Math.min(dailyChecks[dStr] || 0, req);
    totalChecksDone += done;
    totalPossibleChecks += req;

    if (req > 0 && done >= req) {
      fullyDoneDays++;
      runningStreak++;
      if (runningStreak > bestStreak) bestStreak = runningStreak;
      dayRows.push({ dayNumber: i, dateStr: dStr, done, req, state: 'DONE' });
    } else if (done > 0) {
      partialDays++;
      runningStreak = 0;
      dayRows.push({ dayNumber: i, dateStr: dStr, done, req, state: 'PARTIAL' });
    } else {
      missedZeroDays++;
      runningStreak = 0;
      dayRows.push({ dayNumber: i, dateStr: dStr, done, req, state: 'MISSED' });
    }
  }

  const overallPercent =
    totalPossibleChecks > 0 ? Math.round((totalChecksDone / totalPossibleChecks) * 100) : 0;

  // Weekly breakdown
  const totalWeeks = Math.ceil(dayRows.length / 7);
  const weekLines: string[] = [];
  for (let w = 0; w < totalWeeks; w++) {
    const slice = dayRows.slice(w * 7, (w + 1) * 7);
    const fullInWeek = slice.filter((r) => r.state === 'DONE').length;
    weekLines.push(
      `  Week ${w + 1} (Days ${slice[0].dayNumber}-${slice[slice.length - 1].dayNumber}): ${fullInWeek}/${slice.length} days fully done`
    );
  }

  // Per-task consistency
  const taskStats = tasks.map((task) => {
    const activeStart = task.added_date || startDateStr;
    let activeDays = 0;
    let completedDays = 0;

    dayRows.forEach((r) => {
      if (r.dateStr >= activeStart) {
        activeDays++;
        const ids = checkedTaskIdsByDate[r.dateStr] || [];
        if (ids.includes(task.id)) completedDays++;
      }
    });

    const pct = activeDays > 0 ? Math.round((completedDays / activeDays) * 100) : 0;
    const tags = [
      task.is_first_win ? '1st win' : null,
      task.phase ? task.phase : null,
      task.place ? task.place : null,
      task.min_floor ? `floor: ${task.min_floor}` : null,
    ].filter(Boolean);

    return {
      label: task.label,
      completedDays,
      activeDays,
      pct,
      tagText: tags.length > 0 ? ` [${tags.join(' | ')}]` : '',
    };
  });

  taskStats.sort((a, b) => b.pct - a.pct);

  // Urge SOS summary
  const resistedCount = urgeLogs.filter((u) => u.outcome === 'resisted').length;
  const slippedCount = urgeLogs.filter((u) => u.outcome === 'slipped').length;
  const triggerCounts: Record<string, number> = {};
  urgeLogs.forEach((u) => {
    if (u.outcome === 'slipped' && u.trigger_tag) {
      triggerCounts[u.trigger_tag] = (triggerCounts[u.trigger_tag] || 0) + 1;
    }
  });
  const topTriggers = Object.entries(triggerCounts)
    .sort((a, b) => b[1] - a[1])
    .map(([tag, cnt]) => `${tag} (${cnt})`);

  // Missed / partial days highlight
  const incompleteDays = dayRows
    .filter((r) => r.state !== 'DONE')
    .map((r) => `  - Day ${r.dayNumber} (${r.dateStr}): ${r.done}/${r.req} tasks`);

  const lines: string[] = [
    '============================================================',
    `ARC CHALLENGE ANALYSIS — ${challengeName.toUpperCase()}`,
    '============================================================',
    `Period:           ${startDateStr} to ${endDateStr} (${lengthDays} days)`,
    `Generated on:     ${currentAppDateStr}`,
    '',
    '1. OVERVIEW',
    '------------------------------------------------------------',
    `Overall Completion: ${overallPercent}% (${totalChecksDone} / ${totalPossibleChecks} task check-ins)`,
    `Days Fully Done:    ${fullyDoneDays} of ${dayRows.length}`,
    `Partial Days:       ${partialDays}`,
    `Missed Days (0):    ${missedZeroDays}`,
    `Ending Streak:      ${currentStreak} days`,
    `Best Streak:        ${bestStreak} days`,
    `Grace Days:         ${graceDaysUsed} used, ${graceDaysRemaining} remaining`,
    '',
    '2. WEEKLY CONSISTENCY',
    '------------------------------------------------------------',
    ...(weekLines.length > 0 ? weekLines : ['  No completed weeks recorded yet.']),
    '',
    '3. HABIT BREAKDOWN (STRONGEST TO NEEDS FOCUS)',
    '------------------------------------------------------------',
    ...(taskStats.length > 0
      ? taskStats.map(
          (t) =>
            `  - ${t.label}: ${t.pct}% (${t.completedDays}/${t.activeDays} days)${t.tagText}`
        )
      : ['  No tasks recorded.']),
    '',
    '4. INCOMPLETE / MISSED DAYS',
    '------------------------------------------------------------',
    ...(incompleteDays.length > 0
      ? incompleteDays
      : ['  Zero incomplete days. Clean sweep!']),
    '',
    '5. WILLPOWER & URGE SOS',
    '------------------------------------------------------------',
    `  Urges resisted:   ${resistedCount}`,
    `  Slips logged:     ${slippedCount}`,
    `  Trigger patterns: ${topTriggers.length > 0 ? topTriggers.join(', ') : 'None recorded'}`,
    '',
    "6. DON'T-DO RULES",
    '------------------------------------------------------------',
    ...(dontDoItems.length > 0
      ? dontDoItems.map((d, idx) => `  ${idx + 1}. ${d.content}`)
      : ["  No Don't-Do rules recorded."]),
    '',
    '============================================================',
    'Keep what worked. Adjust the floor on what slipped. Start the next Arc.',
    '============================================================',
  ];

  const safeSlug = challengeName
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '') || 'arc';

  return {
    endDateStr,
    bestStreak,
    fullyDoneDays,
    partialDays,
    missedZeroDays,
    totalChecksDone,
    totalPossibleChecks,
    overallPercent,
    reportText: lines.join('\n'),
    filename: `${safeSlug}-${lengthDays}d-analysis-${startDateStr}.txt`,
  };
}
