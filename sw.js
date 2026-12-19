/* Service Worker: يستقبل تنبيهات الجوال (Web Push) من نظام المقاصف ويعرضها حتى والتطبيق مغلق.
   التنبيه يصل بلا نص، فنجلب العنوان والنص من الخادم (pushFetch) ثم نعرضها. */
/* ⚡ تخزين ملفات الموقع (الصفحات، السكربتات، التنسيقات، الصور، الخطوط) داخل الجهاز ليفتح الموقع فوراً.
   - الصفحات (html): الشبكة أولاً (مهلة ١٫٢ ثانية) فتصل آخر نسخة دائماً، وإن تأخرت الشبكة تُعرض النسخة المحفوظة.
   - الملفات اللي برقم نسخة (config.js?v=12): من الجهاز مباشرة، وأي تغيير برقم النسخة يجلب الجديد تلقائياً.
   - باقي الملفات الثابتة والخطوط: تُعرض فوراً من الجهاز وتتحدّث بالخلفية.
   - طلبات Apps Script (البيانات) لا تمرّ من هنا أبداً.
   ⚠️ إن أردتِ إجبار كل الأجهزة على مسح المحفوظ: غيّري رقم MQ_CACHE_ أدناه. */
const MQ_CACHE_ = 'mq-static-v10';
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', e => e.waitUntil((async () => {
  try { const ks = await caches.keys(); await Promise.all(ks.filter(k => k.indexOf('mq-static-') === 0 && k !== MQ_CACHE_).map(k => caches.delete(k))); } catch (err) {}
  await self.clients.claim();
})()));

const MQ_STATIC_RE_ = /\.(js|css|png|jpe?g|gif|webp|svg|ico|webmanifest|woff2?)$/i;
const MQ_OK_ = res => res && (res.ok || res.type === 'opaque');

async function mqNetworkFirst_(req, ms) {
  const cache = await caches.open(MQ_CACHE_);
  const net = fetch(req).then(res => { if (MQ_OK_(res)) cache.put(req, res.clone()); return res; });
  net.catch(() => {});
  const timeout = new Promise(r => setTimeout(() => r(null), ms));
  try {
    const first = await Promise.race([net, timeout]);
    if (first) return first;
    return (await cache.match(req)) || net;
  } catch (err) {
    const cached = await cache.match(req);
    if (cached) return cached;
    throw err;
  }
}

async function mqCacheFirst_(req) {
  const cache = await caches.open(MQ_CACHE_);
  const cached = await cache.match(req);
  if (cached) return cached;
  const res = await fetch(req);
  if (MQ_OK_(res)) {
    cache.put(req, res.clone());
    try {   // نحذف النسخ القديمة من نفس الملف (رقم نسخة مختلف) لتبقى المساحة صغيرة
      const u = new URL(req.url);
      (await cache.keys()).forEach(k => { const x = new URL(k.url); if (x.origin === u.origin && x.pathname === u.pathname && x.search !== u.search) cache.delete(k); });
    } catch (err) {}
  }
  return res;
}

async function mqStaleWhileRevalidate_(e) {
  const req = e.request;
  const cache = await caches.open(MQ_CACHE_);
  const cached = await cache.match(req);
  const net = fetch(new Request(req, { cache: 'no-cache' })).then(res => { if (MQ_OK_(res)) cache.put(req, res.clone()); return res; }).catch(() => null);
  if (cached) { e.waitUntil(net); return cached; }
  return (await net) || Response.error();
}

self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET' || req.headers.has('range')) return;
  let url;
  try { url = new URL(req.url); } catch (err) { return; }
  const same = url.origin === self.location.origin;
  const fontCss = url.hostname === 'fonts.googleapis.com';
  const fontFile = url.hostname === 'fonts.gstatic.com';
  if (!same && !fontCss && !fontFile) return;                       // Apps Script وغيره: بدون تدخل
  if (same && /\/sw\.js$/.test(url.pathname)) return;
  if (same && (req.mode === 'navigate' || /\.html?$/i.test(url.pathname) || /\/$/.test(url.pathname))) { e.respondWith(mqNetworkFirst_(req, 1200)); return; }
  if (fontFile || (same && MQ_STATIC_RE_.test(url.pathname) && /(^|&)v=/.test(url.search.slice(1)))) { e.respondWith(mqCacheFirst_(req)); return; }
  if (fontCss || (same && MQ_STATIC_RE_.test(url.pathname))) { e.respondWith(mqStaleWhileRevalidate_(e)); return; }
});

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
