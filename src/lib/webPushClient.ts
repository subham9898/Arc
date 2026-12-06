/**
 * Browser Web Push subscription helper for Arc.
 */
import type { SupabaseClient } from '@supabase/supabase-js';

export type WebPushStatus =
  | 'subscribed'
  | 'denied'
  | 'unsupported'
  | 'missing_vapid'
  | 'error';

export function isWebPushSupported(): boolean {
  return (
    typeof window !== 'undefined' &&
    'serviceWorker' in navigator &&
    'PushManager' in window &&
    'Notification' in window
  );
}

function urlBase64ToUint8Array(base64String: string): Uint8Array {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
  const rawData = window.atob(base64);
  const outputArray = new Uint8Array(rawData.length);
  for (let i = 0; i < rawData.length; ++i) {
    outputArray[i] = rawData.charCodeAt(i);
  }
  return outputArray;
}

export async function subscribeUserToWebPush(
  supabase: SupabaseClient,
  userId: string
): Promise<{ ok: boolean; status: WebPushStatus; message?: string }> {
  if (!isWebPushSupported()) {
    return {
      ok: false,
      status: 'unsupported',
      message: 'Push notifications are not supported in this browser.',
    };
  }

  const vapidPublicKey = process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY;
  if (!vapidPublicKey) {
    return {
      ok: false,
      status: 'missing_vapid',
      message: 'Web Push VAPID public key is not configured yet.',
    };
  }

  try {
    const permission =
      Notification.permission === 'granted'
        ? 'granted'
        : await Notification.requestPermission();

    if (permission !== 'granted') {
      return {
        ok: false,
        status: 'denied',
        message: 'Notification permission was blocked in browser settings.',
      };
    }

    let registration = await navigator.serviceWorker.getRegistration('/sw.js');
    if (!registration) {
      registration = await navigator.serviceWorker.register('/sw.js');
    }
    const readyReg = await navigator.serviceWorker.ready;

    let subscription = await readyReg.pushManager.getSubscription();
    if (!subscription) {
      const appServerKey = urlBase64ToUint8Array(vapidPublicKey);
      subscription = await readyReg.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: appServerKey.buffer as ArrayBuffer,
      });
    }

    const subJson = subscription.toJSON();
    if (!subJson.endpoint || !subJson.keys?.p256dh || !subJson.keys?.auth) {
      return {
        ok: false,
        status: 'error',
        message: 'Browser returned an incomplete push subscription.',
      };
    }

    const { error } = await supabase.from('push_subscriptions').upsert(
      {
        user_id: userId,
        endpoint: subJson.endpoint,
        keys: {
          p256dh: subJson.keys.p256dh,
          auth: subJson.keys.auth,
        },
      },
      { onConflict: 'endpoint' }
    );

    if (error) {
      return {
        ok: false,
        status: 'error',
        message: error.message,
      };
    }

    return { ok: true, status: 'subscribed' };
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : 'Could not enable push notifications.';
    return { ok: false, status: 'error', message: msg };
  }
}
