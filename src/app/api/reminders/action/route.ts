import { NextResponse } from 'next/server';
import { createClient } from '@/utils/supabase/server';
import { getCurrentAppDate } from '@/lib/challengeLogic';

export const dynamic = 'force-dynamic';

export async function POST(request: Request) {
  try {
    const supabase = createClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();

    if (!user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const body = (await request.json()) as {
      action?: 'mark_done' | 'snooze';
      taskId?: string;
      date?: string;
    };

    if (!body.taskId) {
      return NextResponse.json({ error: 'Missing taskId' }, { status: 400 });
    }

    if (body.action === 'snooze') {
      const snoozedUntil = new Date(Date.now() + 10 * 60 * 1000).toISOString();
      const { error } = await supabase
        .from('tasks')
        .update({ snoozed_until: snoozedUntil })
        .eq('id', body.taskId);

      if (error) {
        return NextResponse.json({ error: error.message }, { status: 400 });
      }
      return NextResponse.json({ ok: true, snoozedUntil });
    }

    if (body.action !== 'mark_done') {
      return NextResponse.json({ ok: true });
    }

    // Determine effective app date if client/SW didn't supply one
    let effectiveDate = body.date;
    if (!effectiveDate) {
      const { data: profile } = await supabase
        .from('profiles')
        .select('timezone, day_rollover_hour')
        .eq('id', user.id)
        .maybeSingle();

      effectiveDate = getCurrentAppDate(
        new Date(),
        profile?.day_rollover_hour ?? 4,
        profile?.timezone || 'UTC'
      );
    }

    const { error } = await supabase.from('task_checks').upsert(
      {
        task_id: body.taskId,
        user_id: user.id,
        date: effectiveDate,
      },
      { onConflict: 'task_id,date', ignoreDuplicates: true }
    );

    if (error) {
      return NextResponse.json({ error: error.message }, { status: 400 });
    }

    // Clear any pending snooze cleanly (non-fatal if column migration hasn't run yet)
    await supabase
      .from('tasks')
      .update({ snoozed_until: null })
      .eq('id', body.taskId)
      .then(() => {}, () => {});

    return NextResponse.json({ ok: true, date: effectiveDate });
  } catch (err: unknown) {
    console.error('Reminder action API error:', err);
    return NextResponse.json({ error: 'Failed to process reminder action' }, { status: 500 });
  }
}
