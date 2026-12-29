/*!
 * AmarWave Beams service worker
 * Shows push notifications. Put this file in the main folder of your website,
 * so that it opens at https://your-site.com/amarwave-sw.js
 */
/** Tell AmarWave that a notification arrived or was opened. Problems are ignored. */
const report = async (notification, event) => {
  if (!notification?.report || !notification.report_url) return;
  try {
    // Plain text, so that the browser does not ask the server for permission first.
    await fetch(notification.report_url, {
      method:      'POST',
      mode:        'no-cors',
      credentials: 'omit',
      keepalive:   true,
      headers:     { 'Content-Type': 'text/plain' },
      body:        JSON.stringify({ report: notification.report, event }),
    });
  } catch { /* offline, or blocked */ }
};

self.addEventListener('install', () => self.skipWaiting());

self.addEventListener('push', (event) => {
  let message = {};
  try {
    message = event.data.json();
  } catch { /* browsers want a notification for every push, so show an empty one */ }
  const shown = self.registration.showNotification(message.title || 'New notification', {
    body: message.body || '',
    // The same notification is never shown twice.
    tag:  message.id ? `amarwave-${message.id}` : undefined,
    data: { url: message.url || '', report: message.report, report_url: message.report_url },
  });
  event.waitUntil(shown.then(() => report(message, 'delivered')));
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  event.waitUntil(report(event.notification.data, 'opened'));
  const url = new URL(event.notification.data?.url || '/', self.location.origin).href;
  event.waitUntil((async () => {
    const tabs = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    const open = tabs.find((tab) => tab.url === url);
    await (open ? open.focus() : self.clients.openWindow(url));
  })());
});
