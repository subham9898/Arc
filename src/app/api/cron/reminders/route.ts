import { NextResponse } from 'next/server';
import { getCurrentAppDate } from '@/lib/challengeLogic';
import { getSupabaseAdmin, sendPushToUser } from '@/lib/webPushServer';

export const dynamic = 'force-dynamic';

function getLocalMinutesOfDay(now: Date, timeZone: string): number {
  const formatter = new Intl.DateTimeFormat('en-US', {
    timeZone,
    hour: 'numeric',
    minute: 'numeric',
    hour12: false,
  });
  const parts = formatter.formatToParts(now);
  const rawHour = parseInt(parts.find((p) => p.type === 'hour')?.value || '0', 10);
  const hour = rawHour % 24;
  const minute = parseInt(parts.find((p) => p.type === 'minute')?.value || '0', 10);
  return hour * 60 + minute;
}

export async function GET(request: Request) {
  // Verify cron secret when configured (Vercel Cron passes Authorization: Bearer <CRON_SECRET>)
  const cronSecret = process.env.CRON_SECRET;
  if (cronSecret) {
    const authHeader = request.headers.get('authorization');
    if (authHeader !== `Bearer ${cronSecret}`) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }
  }

  const admin = getSupabaseAdmin();
  if (!admin) {
    return NextResponse.json({
      ok: false,
      skipped: 'SUPABASE_SERVICE_ROLE_KEY not configured',
    });
  }

  try {
    const now = new Date();

    // Fetch tasks that have a configured reminder, along with challenge & profile info
    const { data: tasks, error: tasksError } = await admin
      .from('tasks')
      .select(
        'id, label, remind_minutes, remind_style, skip_if_done, follow_up, challenges!inner(id, owner_id, start_date, length_days)'
      )
      .not('remind_minutes', 'is', null);

    if (tasksError) {
      throw tasksError;
    }

    if (!tasks || tasks.length === 0) {
      return NextResponse.json({ ok: true, processed: 0, sent: 0 });
    }

    // Collect distinct owner IDs and fetch their profiles
    const ownerIds = Array.from(
      new Set(
        tasks.map((t) => {
          const ch = Array.isArray(t.challenges) ? t.challenges[0] : t.challenges;
          return ch.owner_id as string;
        })
      )
    );

    const { data: profiles } = await admin
      .from('profiles')
      .select('id, timezone, day_rollover_hour')
      .in('id', ownerIds);

    const profileMap = new Map(
      (profiles || []).map((p) => [
        p.id as string,
        {
          timezone: (p.timezone as string) || 'UTC',
          rolloverHour: (p.day_rollover_hour as number) ?? 4,
        },
      ])
    );

    let sentTotal = 0;
    let dueCount = 0;

    for (const task of tasks) {
      const ch = Array.isArray(task.challenges) ? task.challenges[0] : task.challenges;
      const ownerId = ch.owner_id as string;
      const profile = profileMap.get(ownerId) || { timezone: 'UTC', rolloverHour: 4 };

      const ownerAppDate = getCurrentAppDate(now, profile.rolloverHour, profile.timezone);

      // Only send reminders while the challenge is active
      if (ownerAppDate < ch.start_date) continue;
      const [sY, sM, sD] = (ch.start_date as string).split('-').map(Number);
      const endDateObj = new Date(Date.UTC(sY, sM - 1, sD + ch.length_days - 1));
      const endDateStr = endDateObj.toISOString().split('T')[0];
      if (ownerAppDate > endDateStr) continue;

      const localMins = getLocalMinutesOfDay(now, profile.timezone);
      const remindMins = task.remind_minutes as number;

      // Primary 5-minute window
      const isPrimaryDue = localMins >= remindMins && localMins < remindMins + 5;
      // Single follow-up 30 minutes later
      const isFollowUpDue =
        Boolean(task.follow_up) &&
        localMins >= remindMins + 30 &&
        localMins < remindMins + 35;
      // Alarm style: repeat every 5 minutes for 30 minutes until checked
      const isAlarmRepeatDue =
        task.remind_style === 'alarm' &&
        localMins >= remindMins &&
        localMins <= remindMins + 30;

      if (!isPrimaryDue && !isFollowUpDue && !isAlarmRepeatDue) {
        continue;
      }

      dueCount++;

      // Skip if task is already ticked for owner's app date
      if (task.skip_if_done || isFollowUpDue || isAlarmRepeatDue) {
        const { data: checkRow } = await admin
          .from('task_checks')
          .select('id')
          .eq('task_id', task.id)
          .eq('date', ownerAppDate)
          .maybeSingle();

        if (checkRow) {
          continue;
        }
      }

      const pushRes = await sendPushToUser(ownerId, {
        title: isFollowUpDue ? 'Arc · Follow-up reminder' : 'Arc · Task reminder',
        body: task.label,
        taskId: task.id,
        date: ownerAppDate,
        remindStyle: task.remind_style as 'notification' | 'alarm',
        tag: `arc-task-${task.id}-${ownerAppDate}`,
        url: '/today',
        kind: 'reminder',
      });

      sentTotal += pushRes.sent;
    }

    return NextResponse.json({
      ok: true,
      evaluated: tasks.length,
      due: dueCount,
      sent: sentTotal,
    });
  } catch (err: unknown) {
    console.error('Cron reminders error:', err);
    return NextResponse.json({ ok: false, error: 'Cron failed' }, { status: 500 });
  }
}
