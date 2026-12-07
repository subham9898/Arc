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
    let hasSnoozeCol = true;

    // Fetch tasks with either a scheduled reminder OR an active snooze
    let queryRes = await admin
      .from('tasks')
      .select(
        'id, label, remind_minutes, remind_style, skip_if_done, follow_up, snoozed_until, challenges!inner(id, owner_id, start_date, length_days)'
      )
      .or('remind_minutes.not.is.null,snoozed_until.not.is.null');

    // Graceful fallback if snoozed_until migration has not been applied yet
    if (queryRes.error && queryRes.error.message.includes('snoozed_until')) {
      hasSnoozeCol = false;
      queryRes = (await admin
        .from('tasks')
        .select(
          'id, label, remind_minutes, remind_style, skip_if_done, follow_up, challenges!inner(id, owner_id, start_date, length_days)'
        )
        .not('remind_minutes', 'is', null)) as typeof queryRes;
    }

    if (queryRes.error) {
      throw queryRes.error;
    }

    const tasks = queryRes.data;
    if (!tasks || tasks.length === 0) {
      return NextResponse.json({ ok: true, processed: 0, sent: 0 });
    }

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

      if (ownerAppDate < ch.start_date) continue;
      const [sY, sM, sD] = (ch.start_date as string).split('-').map(Number);
      const endDateObj = new Date(Date.UTC(sY, sM - 1, sD + ch.length_days - 1));
      const endDateStr = endDateObj.toISOString().split('T')[0];
      if (ownerAppDate > endDateStr) continue;

      const snoozedUntilRaw = hasSnoozeCol
        ? (task as { snoozed_until?: string | null }).snoozed_until
        : null;
      const isSnoozeDue =
        Boolean(snoozedUntilRaw) && new Date(snoozedUntilRaw!).getTime() <= now.getTime();

      const localMins = getLocalMinutesOfDay(now, profile.timezone);
      const remindMins = task.remind_minutes as number | null;

      const isPrimaryDue =
        remindMins !== null && localMins >= remindMins && localMins < remindMins + 5;
      const isFollowUpDue =
        remindMins !== null &&
        Boolean(task.follow_up) &&
        localMins >= remindMins + 30 &&
        localMins < remindMins + 35;
      const isAlarmRepeatDue =
        remindMins !== null &&
        task.remind_style === 'alarm' &&
        localMins >= remindMins &&
        localMins <= remindMins + 30;

      if (!isSnoozeDue && !isPrimaryDue && !isFollowUpDue && !isAlarmRepeatDue) {
        continue;
      }

      dueCount++;

      // Clear due snooze regardless of whether task is checked
      if (isSnoozeDue && hasSnoozeCol) {
        await admin.from('tasks').update({ snoozed_until: null }).eq('id', task.id);
      }

      if (task.skip_if_done || isFollowUpDue || isAlarmRepeatDue || isSnoozeDue) {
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

      const title = isSnoozeDue
        ? 'Arc · Snoozed reminder'
        : isFollowUpDue
        ? 'Arc · Follow-up reminder'
        : 'Arc · Task reminder';

      const pushRes = await sendPushToUser(ownerId, {
        title,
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
