/* CitizenVoice · service worker de push web (raíz: /sw.js)
   Solo avisos que la persona ha pedido con «Avísame». Sin caché de páginas:
   no queremos servir una versión vieja de /planes. */
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', e => e.waitUntil(self.clients.claim()));
self.addEventListener('fetch', e => { if (e.request.mode === 'navigate') e.respondWith(fetch(e.request)); });

self.addEventListener('push', e => {
  let d = {};
  try { d = e.data ? e.data.json() : {}; } catch (err) { d = { body: e.data ? e.data.text() : '' }; }
  const title = d.title || 'CitizenVoice';
  e.waitUntil(self.registration.showNotification(title, {
    body: d.body || '',
    icon: d.icon || '/apple-touch-icon.png',
    badge: '/favicon.png',
    tag: d.tag || 'citizenvoice',
    renotify: !!d.tag,
    data: { url: d.url || '/planes' }
  }));
});

self.addEventListener('notificationclick', e => {
  e.notification.close();
  const url = new URL((e.notification.data && e.notification.data.url) || '/planes', self.location.origin).href;
  e.waitUntil((async () => {
    const wins = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    for (const w of wins) {
      if (new URL(w.url).origin === self.location.origin && 'focus' in w) {
        if ('navigate' in w) { try { await w.navigate(url); } catch (err) { /* se queda donde está */ } }
        return w.focus();
      }
    }
    return self.clients.openWindow(url);
  })());
});

/* Si el navegador renueva la suscripción, se re-registra en el servidor
   conservando los temas guardados en localStorage por /planes no es posible
   desde aquí: el servidor fusiona por endpoint nuevo solo si /planes vuelve
   a suscribir al abrir. Aquí solo se crea la suscripción nueva con la misma clave. */
self.addEventListener('pushsubscriptionchange', e => {
  e.waitUntil((async () => {
    try {
      const key = e.oldSubscription && e.oldSubscription.options && e.oldSubscription.options.applicationServerKey;
      if (!key) return;
      const sub = await self.registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key });
      await fetch('/api/public?plan=push', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ a: 'subscribe', subscription: sub.toJSON(), topics: [] })
      });
    } catch (err) { /* /planes lo reintenta al abrir si ya dio permiso */ }
  })());
});
