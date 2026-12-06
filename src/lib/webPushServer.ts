/**
 * Server-side Web Push sender + Service Role Supabase helper.
 */
import * as webpush from 'web-push';
import { createClient as createAdminClient } from '@supabase/supabase-js';

export interface ArcPushPayload {
  title: string;
  body: string;
  url?: string;
  tag?: string;
  taskId?: string;
  date?: string;
  remindStyle?: 'notification' | 'alarm';
  kind?: 'reminder' | 'nudge';
}

let vapidConfigured = false;

export function isWebPushConfigured(): boolean {
  return Boolean(
    process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY &&
      process.env.VAPID_PRIVATE_KEY &&
      process.env.NEXT_PUBLIC_SUPABASE_URL &&
      process.env.SUPABASE_SERVICE_ROLE_KEY
  );
}

export function getSupabaseAdmin() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !serviceKey) return null;

  return createAdminClient(url, serviceKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}

function ensureVapidConfigured(): boolean {
  const publicKey = process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY;
  const privateKey = process.env.VAPID_PRIVATE_KEY;
  const subject = process.env.VAPID_SUBJECT || 'mailto:support@arc.app';

  if (!publicKey || !privateKey) return false;

  if (!vapidConfigured) {
    webpush.setVapidDetails(subject, publicKey, privateKey);
    vapidConfigured = true;
  }
  return true;
}

export async function sendPushToUser(
  userId: string,
  payload: ArcPushPayload
): Promise<{ sent: number; cleaned: number; skippedReason?: string }> {
  const admin = getSupabaseAdmin();
  if (!admin) {
    return { sent: 0, cleaned: 0, skippedReason: 'missing_service_role_key' };
  }
  if (!ensureVapidConfigured()) {
    return { sent: 0, cleaned: 0, skippedReason: 'missing_vapid_keys' };
  }

  const { data: subs, error } = await admin
    .from('push_subscriptions')
    .select('id, endpoint, keys')
    .eq('user_id', userId);

  if (error || !subs || subs.length === 0) {
    return { sent: 0, cleaned: 0, skippedReason: error ? error.message : 'no_subscriptions' };
  }

  const bodyString = JSON.stringify(payload);
  let sent = 0;
  const expiredIds: string[] = [];

  await Promise.allSettled(
    subs.map(async (sub) => {
      try {
        await webpush.sendNotification(
          {
            endpoint: sub.endpoint,
            keys: sub.keys as { p256dh: string; auth: string },
          },
          bodyString
        );
        sent += 1;
      } catch (err: unknown) {
        const statusCode = (err as { statusCode?: number }).statusCode;
        if (statusCode === 404 || statusCode === 410) {
          expiredIds.push(sub.id);
        }
      }
    })
  );

  if (expiredIds.length > 0) {
    await admin.from('push_subscriptions').delete().in('id', expiredIds);
  }

  return { sent, cleaned: expiredIds.length };
}
