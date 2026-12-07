import { NextResponse } from 'next/server';
import { createClient } from '@/utils/supabase/server';
import { getSupabaseAdmin } from '@/lib/webPushServer';

export const dynamic = 'force-dynamic';

export async function POST() {
  try {
    const supabase = createClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();

    if (!user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const admin = getSupabaseAdmin();
    if (!admin) {
      return NextResponse.json(
        {
          ok: false,
          error:
            'Account deletion requires SUPABASE_SERVICE_ROLE_KEY to be configured on the server.',
        },
        { status: 503 }
      );
    }

    const { error } = await admin.auth.admin.deleteUser(user.id);
    if (error) {
      return NextResponse.json({ ok: false, error: error.message }, { status: 400 });
    }

    await supabase.auth.signOut();
    return NextResponse.json({ ok: true });
  } catch (err: unknown) {
    console.error('Delete account error:', err);
    return NextResponse.json(
      { ok: false, error: 'Failed to delete account.' },
      { status: 500 }
    );
  }
}
