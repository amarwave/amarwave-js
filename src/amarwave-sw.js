/*!
 * AmarWave Beams service worker
 * Shows push notifications. Put this file in the main folder of your website,
 * so that it opens at https://your-site.com/amarwave-sw.js
 */
self.addEventListener('install', () => self.skipWaiting());

self.addEventListener('push', (event) => {
  let message = {};
  try {
    message = event.data.json();
  } catch { /* browsers want a notification for every push, so show an empty one */ }
  event.waitUntil(self.registration.showNotification(message.title || 'New notification', {
    body: message.body || '',
    // The same notification is never shown twice.
    tag:  message.id ? `amarwave-${message.id}` : undefined,
    data: { url: message.url || '' },
  }));
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const url = new URL(event.notification.data?.url || '/', self.location.origin).href;
  event.waitUntil((async () => {
    const tabs = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    const open = tabs.find((tab) => tab.url === url);
    await (open ? open.focus() : self.clients.openWindow(url));
  })());
});
