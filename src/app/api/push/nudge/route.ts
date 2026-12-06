import { NextResponse } from 'next/server';
import { createClient } from '@/utils/supabase/server';
import { getSupabaseAdmin, sendPushToUser } from '@/lib/webPushServer';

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

    const body = (await request.json()) as { toUserId?: string; date?: string };
    const { toUserId, date } = body;

    if (!toUserId || !date) {
      return NextResponse.json({ error: 'Missing toUserId or date' }, { status: 400 });
    }

    // Verify caller actually sent a nudge to this recipient for this date
    const { data: nudgeRow } = await supabase
      .from('nudges')
      .select('id')
      .eq('from_user', user.id)
      .eq('to_user', toUserId)
      .eq('date', date)
      .maybeSingle();

    if (!nudgeRow) {
      return NextResponse.json({ error: 'Nudge record not found' }, { status: 403 });
    }

    const { data: senderProfile } = await supabase
      .from('profiles')
      .select('display_name, username')
      .eq('id', user.id)
      .maybeSingle();

    const senderName =
      senderProfile?.display_name || senderProfile?.username || 'A squad mate';

    if (!getSupabaseAdmin()) {
      return NextResponse.json({ ok: true, sent: 0, skipped: 'push_not_configured' });
    }

    const result = await sendPushToUser(toUserId, {
      title: 'Arc · Squad nudge',
      body: `${senderName} nudged you to finish today's tasks!`,
      url: '/today',
      tag: `arc-nudge-${date}`,
      kind: 'nudge',
    });

    return NextResponse.json({ ok: true, ...result });
  } catch (err: unknown) {
    console.error('Nudge push API error:', err);
    return NextResponse.json({ ok: false, error: 'Failed to send nudge push' }, { status: 500 });
  }
}
