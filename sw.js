/* Service Worker: يستقبل تنبيهات الجوال (Web Push) من نظام المقاصف ويعرضها حتى والتطبيق مغلق.
   التنبيه يصل بلا نص، فنجلب العنوان والنص من الخادم (pushFetch) ثم نعرضها. */
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', e => e.waitUntil(self.clients.claim()));

function idb() {
  return new Promise((res, rej) => {
    const r = indexedDB.open('maqasif-sw', 1);
    r.onupgradeneeded = () => r.result.createObjectStore('kv');
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  });
}
async function kv(k) {
  try {
    const db = await idb();
    return await new Promise(res => { const q = db.transaction('kv').objectStore('kv').get(k); q.onsuccess = () => res(q.result); q.onerror = () => res(null); });
  } catch (e) { return null; }
}
async function kvSet(k, v) {
  try {
    const db = await idb();
    await new Promise(res => { const t = db.transaction('kv', 'readwrite'); t.objectStore('kv').put(v, k); t.oncomplete = () => res(); t.onerror = () => res(); });
  } catch (e) {}
}
const sleep = ms => new Promise(r => setTimeout(r, ms));

self.addEventListener('push', e => e.waitUntil((async () => {
  const icon = 'icon-192.png';
  const api = await kv('api'), home = (await kv('home')) || './index.html';
  const url = new URL(home, self.registration.scope).href;
  let items = [];
  try {
    const sub = await self.registration.pushManager.getSubscription();
    if (api && sub) {
      const since = Number(await kv('since')) || 0;
      // نعيد المحاولة حتى 3 مرات إن لم تصل التفاصيل بعد، كي لا يظهر نص عام بدل العنوان
      for (let a = 0; a < 3; a++) {
        try {
          const r = await fetch(api, { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body: JSON.stringify({ action: 'pushFetch', endpoint: sub.endpoint, since: since }) });
          const j = await r.json();
          if (j && j.ok) { items = j.items || []; if (items.length) break; }
        } catch (err) {}
        if (a < 2) await sleep(1200);
      }
    }
  } catch (err) {}
  if (items.length) {
    await kvSet('since', Math.max.apply(null, items.map(i => i.t)));
    await Promise.all(items.map(i => self.registration.showNotification(i.title, {
      body: i.body, icon: icon, tag: 'mq-' + i.id, renotify: true, data: { url: url }
    })));
    return;
  }
  // يجب إظهار إشعار دائمًا (شرط آبل) حتى لو تعذّر جلب التفاصيل
  await self.registration.showNotification('لديكِ إشعار جديد', { body: 'افتحي نظام المقاصف لعرض التفاصيل.', icon: icon, tag: 'mq-generic', data: { url: url } });
})()));

self.addEventListener('notificationclick', e => {
  e.notification.close();
  const url = (e.notification.data && e.notification.data.url) || self.registration.scope;
  e.waitUntil((async () => {
    const cs = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    for (const c of cs) { if ('focus' in c) { await c.focus(); return; } }
    await self.clients.openWindow(url);
  })());
});
