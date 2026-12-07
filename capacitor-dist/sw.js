// Arc Service Worker with Offline Caching & Web Push Notifications
const CACHE_NAME = 'arc-cache-v4';

const STATIC_ASSETS = [
  '/',
  '/today',
  '/squad',
  '/progress',
  '/settings',
  '/manifest.json',
  '/icons/icon-192.png',
  '/icons/icon-512.png',
  '/favicon.ico',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => {
      return cache.addAll(STATIC_ASSETS).catch((err) => {
        console.warn('Pre-cache warning:', err);
      });
    })
  );
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((cacheNames) => {
      return Promise.all(
        cacheNames
          .filter((name) => name !== CACHE_NAME)
          .map((name) => caches.delete(name))
      );
    })
  );
  self.clients.claim();
});

self.addEventListener('fetch', (event) => {
  if (event.request.method !== 'GET') return;

  const url = new URL(event.request.url);

  if (!url.protocol.startsWith('http')) return;
  if (url.pathname.startsWith('/_next/webpack-hmr') || url.pathname.startsWith('/api/')) {
    return;
  }

  if (url.hostname.includes('supabase.co')) {
    return;
  }

  if (event.request.mode === 'navigate') {
    event.respondWith(
      fetch(event.request)
        .then((response) => {
          if (response && response.status === 200) {
            const responseClone = response.clone();
            caches.open(CACHE_NAME).then((cache) => {
              cache.put(event.request, responseClone);
            });
          }
          return response;
        })
        .catch(async () => {
          const cached = await caches.match(event.request);
          if (cached) return cached;
          const fallback = await caches.match('/');
          return fallback || new Response('Offline', { status: 503 });
        })
    );
    return;
  }

  if (url.searchParams.has('_rsc')) {
    return;
  }

  event.respondWith(
    caches.match(event.request).then((cachedResponse) => {
      const fetchPromise = fetch(event.request)
        .then((networkResponse) => {
          if (networkResponse && networkResponse.status === 200) {
            const responseClone = networkResponse.clone();
            caches.open(CACHE_NAME).then((cache) => {
              cache.put(event.request, responseClone);
            });
          }
          return networkResponse;
        })
        .catch(() => cachedResponse);

      return cachedResponse || fetchPromise;
    })
  );
});

// ============================================================================
// Web Push Notification Listeners
// ============================================================================
self.addEventListener('push', (event) => {
  let payload = {
    title: 'Arc · Reminder',
    body: 'Time to check off your daily task.',
    url: '/today',
    tag: 'arc-reminder',
    taskId: null,
    date: null,
    remindStyle: 'notification',
    kind: 'reminder',
  };

  if (event.data) {
    try {
      const parsed = event.data.json();
      payload = { ...payload, ...parsed };
    } catch {
      payload.body = event.data.text() || payload.body;
    }
  }

  const isAlarm = payload.remindStyle === 'alarm';
  const isReminder = payload.kind !== 'nudge' && Boolean(payload.taskId);

  const options = {
    body: payload.body,
    icon: '/icons/icon-192.png',
    badge: '/icons/icon-192.png',
    tag: payload.tag || 'arc-notification',
    renotify: isAlarm,
    requireInteraction: isAlarm,
    vibrate: isAlarm ? [300, 120, 300, 120, 300] : [180, 80, 180],
    data: {
      url: payload.url || '/today',
      taskId: payload.taskId,
      date: payload.date,
      title: payload.title,
      body: payload.body,
    },
    actions: isReminder
      ? [
          { action: 'mark_done', title: 'Mark done' },
          { action: 'snooze_10', title: 'Snooze 10 min' },
        ]
      : [{ action: 'open_app', title: 'Open Arc' }],
  };

  event.waitUntil(self.registration.showNotification(payload.title, options));
});

self.addEventListener('notificationclick', (event) => {
  const notification = event.notification;
  const action = event.action;
  const data = notification.data || {};

  notification.close();

  if (action === 'mark_done' && data.taskId) {
    event.waitUntil(
      fetch('/api/reminders/action', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({
          action: 'mark_done',
          taskId: data.taskId,
          date: data.date,
        }),
      })
        .then((res) => {
          if (!res.ok) {
            return self.clients.openWindow(`/today?markDone=${encodeURIComponent(data.taskId)}`);
          }
        })
        .catch(() => {
          return self.clients.openWindow(`/today?markDone=${encodeURIComponent(data.taskId)}`);
        })
    );
    return;
  }

  if (action === 'snooze_10' && data.taskId) {
    event.waitUntil(
      fetch('/api/reminders/action', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({
          action: 'snooze',
          taskId: data.taskId,
          date: data.date,
        }),
      }).catch(() => {
        // Offline fallback timer (best effort while SW stays alive)
        return new Promise((resolve) => {
          setTimeout(() => {
            self.registration
              .showNotification('Arc (Snoozed)', {
                body: data.body || 'Reminder snoozed 10 minutes ago.',
                icon: '/icons/icon-192.png',
                badge: '/icons/icon-192.png',
                tag: `arc-snooze-${data.taskId}`,
                data,
                actions: [
                  { action: 'mark_done', title: 'Mark done' },
                  { action: 'open_app', title: 'Open Arc' },
                ],
              })
              .finally(resolve);
          }, 10 * 60 * 1000);
        });
      })
    );
    return;
  }

  const targetUrl = data.url || '/today';
  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((clientList) => {
      for (const client of clientList) {
        if ('focus' in client) {
          client.navigate(targetUrl);
          return client.focus();
        }
      }
      return self.clients.openWindow(targetUrl);
    })
  );
});
