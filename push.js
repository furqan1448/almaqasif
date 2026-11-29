/* push.js — تسجيل التطبيق (Service Worker) + تفعيل تنبيهات الجوال. يُحمَّل في صفحات المراكز والمسؤولات والإدارة.
   بعد تسجيل الدخول يظهر زر «تفعيل الإشعارات». على الآيفون يعمل فقط عند فتح الموقع من أيقونته على الشاشة الرئيسية (iOS 16.4+). */
(function () {
  'use strict';
  var PAGES = {
    'marakez.html': { role: 'center', home: 'marakez.html' },
    'masoulat.html': { role: 'masoula', home: 'masoulat.html' },
    'edara.html': { role: 'admin', home: 'edara.html' }
  };
  var page = (location.pathname.split('/').pop() || 'index.html').toLowerCase();
  var CFG = PAGES[page] || null;

  if ('serviceWorker' in navigator) {
    window.addEventListener('load', function () { navigator.serviceWorker.register('sw.js').catch(function () {}); });
  }
  if (!CFG) return;

  var API = ''; try { API = API_URL; } catch (e) {}
  var STATE = 'off', BUSY = false, lastKey = '', ui = null;

  /* ---------- أدوات ---------- */
  function ss(k) { try { return sessionStorage.getItem(k) || ''; } catch (e) { return ''; } }
  function identity() {
    if (CFG.role === 'center') { var c = ss('maqasif_center'); return c ? { role: 'center', center: c, password: ss('maqasif_center_pw') } : null; }
    if (CFG.role === 'masoula') { var n = ss('maqasif_masoula'); return n ? { role: 'masoula', name: n, center: ss('maqasif_masoula_center') } : null; }
    return ss('maqasif_admin') === 'yes' ? { role: 'admin', password: ss('maqasif_admin_pw') } : null;
  }
  function api(action, data) {
    var body = Object.assign({ action: action }, data || {});
    return fetch(API, { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body: JSON.stringify(body) }).then(function (r) { return r.json(); });
  }
  function pushOk() { return ('serviceWorker' in navigator) && ('PushManager' in window) && ('Notification' in window); }
  function standalone() { return (window.matchMedia && window.matchMedia('(display-mode: standalone)').matches) || window.navigator.standalone === true; }
  function isIOS() { return /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1); }
  function b64ToU8(s) { s = s.replace(/-/g, '+').replace(/_/g, '/'); while (s.length % 4) s += '='; var r = atob(s), a = new Uint8Array(r.length); for (var i = 0; i < r.length; i++) a[i] = r.charCodeAt(i); return a; }
  function idbPut(k, v) {
    return new Promise(function (res) {
      try {
        var o = indexedDB.open('maqasif-sw', 1);
        o.onupgradeneeded = function () { o.result.createObjectStore('kv'); };
        o.onsuccess = function () { var t = o.result.transaction('kv', 'readwrite'); t.objectStore('kv').put(v, k); t.oncomplete = function () { res(); }; t.onerror = function () { res(); }; };
        o.onerror = function () { res(); };
      } catch (e) { res(); }
    });
  }
  function getReg() {
    return Promise.race([navigator.serviceWorker.ready, new Promise(function (r) { setTimeout(function () { r(null); }, 8000); })]).catch(function () { return null; });
  }

  /* ---------- التسجيل في الخادم ---------- */
  var LAST_ERR = '';
  function ensure(ask) {
    var id = identity(); LAST_ERR = '';
    if (!id) return Promise.resolve('noid');
    if (!pushOk()) return Promise.resolve('unsupported');
    var perm = Notification.permission, p = Promise.resolve(perm);
    if (perm === 'default') { if (!ask) return Promise.resolve('need'); p = Notification.requestPermission(); }
    return p.then(function (perm2) {
      if (perm2 !== 'granted') return perm2 === 'denied' ? 'denied' : 'need';
      return getReg().then(function (reg) {
        if (!reg) return 'noreg';
        return reg.pushManager.getSubscription().then(function (sub) {
          if (sub) return sub;
          return api('vapid').then(function (v) {
            if (!v || !v.ok) throw new Error('vapid');
            return reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64ToU8(v.pub) });
          });
        }).then(function (sub) {
          return api('pushSub', Object.assign({ sub: sub.toJSON() }, id)).then(function (r) {
            if (!r || !r.ok) { LAST_ERR = (r && r.error) || ''; return 'err'; }
            return Promise.all([idbPut('api', API), idbPut('home', CFG.home), idbPut('since', r.since || Date.now())]).then(function () {
              try { localStorage.setItem('mqPushEp', sub.endpoint); } catch (e) {}
              return 'ok';
            });
          });
        });
      });
    }).catch(function () { return 'err'; });
  }
  function endpoint() { try { return localStorage.getItem('mqPushEp') || ''; } catch (e) { return ''; } }

  /* ---------- الواجهة ---------- */
  function addCss() {
    if (document.getElementById('mqpCss')) return;
    var s = document.createElement('style'); s.id = 'mqpCss';
    s.textContent =
      '.mqp-fab{position:fixed;left:14px;bottom:calc(16px + env(safe-area-inset-bottom,0px));z-index:99990;display:flex;align-items:center;gap:8px;border:0;cursor:pointer;font:700 14px/1.2 inherit;font-family:inherit;color:#fff;background:#8f1d2c;border-radius:999px;padding:11px 16px;box-shadow:0 6px 20px rgba(60,10,20,.35)}' +
      '.mqp-fab.on{width:46px;height:46px;padding:0;justify-content:center;opacity:.9;background:#fff;color:#8f1d2c;border:1.5px solid #8f1d2c}' +
      '.mqp-fab svg{width:20px;height:20px;flex:none}' +
      '.mqp-ov{position:fixed;inset:0;z-index:99995;background:rgba(30,10,14,.55);display:flex;align-items:center;justify-content:center;padding:18px}' +
      '.mqp-box{background:#fff;color:#2a1a1d;border-radius:18px;max-width:420px;width:100%;padding:22px 20px;box-shadow:0 20px 60px rgba(0,0,0,.35);font-family:inherit;direction:rtl;text-align:right}' +
      '.mqp-box h3{margin:0 0 10px;font-size:18px;color:#8f1d2c}.mqp-box p{margin:0 0 8px;font-size:14.5px;line-height:1.9}' +
      '.mqp-acts{display:flex;flex-wrap:wrap;gap:8px;margin-top:14px}' +
      '.mqp-acts button{flex:1;min-width:110px;padding:11px 12px;border-radius:12px;border:1.5px solid #8f1d2c;background:#fff;color:#8f1d2c;font:700 14px inherit;font-family:inherit;cursor:pointer}' +
      '.mqp-acts button.pri{background:#8f1d2c;color:#fff}';
    document.head.appendChild(s);
  }
  var BELL = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9"/><path d="M10.3 21a1.94 1.94 0 0 0 3.4 0"/></svg>';
  function modal(title, lines, buttons) {
    var ov = document.createElement('div'); ov.className = 'mqp-ov';
    var box = document.createElement('div'); box.className = 'mqp-box';
    var h = document.createElement('h3'); h.textContent = title; box.appendChild(h);
    lines.forEach(function (t) { var p = document.createElement('p'); p.textContent = t; box.appendChild(p); });
    var acts = document.createElement('div'); acts.className = 'mqp-acts';
    buttons.forEach(function (b) {
      var x = document.createElement('button'); x.type = 'button'; x.textContent = b.t; if (b.pri) x.className = 'pri';
      x.onclick = function () { ov.remove(); if (b.f) b.f(); }; acts.appendChild(x);
    });
    box.appendChild(acts); ov.appendChild(box);
    ov.addEventListener('click', function (e) { if (e.target === ov) ov.remove(); });
    document.body.appendChild(ov);
  }
  function paint() {
    if (!ui) return;
    var ios = isIOS(), needInstall = !pushOk();
    if (STATE === 'on') { ui.className = 'mqp-fab on'; ui.innerHTML = BELL; ui.title = 'الإشعارات مفعّلة'; }
    else { ui.className = 'mqp-fab'; ui.innerHTML = BELL + '<span>' + (needInstall && ios && !standalone() ? 'تثبيت التطبيق للإشعارات' : 'تفعيل الإشعارات') + '</span>'; ui.title = ''; }
  }
  function help() {
    var ios = isIOS();
    modal('تفعيل الإشعارات على الجوال',
      ios ? ['الإشعارات في الآيفون تعمل فقط عند فتح الموقع من أيقونته على الشاشة الرئيسية (iOS 16.4 أو أحدث).',
             'الخطوات: افتحي الموقع في Safari ← زر المشاركة ← «إضافة إلى الشاشة الرئيسية» ← ثم افتحيه من الأيقونة وسجّلي الدخول واضغطي «تفعيل الإشعارات».']
          : ['افتحي الموقع من متصفح يدعم الإشعارات (Chrome مثلاً)، ثم من القائمة اختاري «تثبيت التطبيق / إضافة إلى الشاشة الرئيسية» وافتحيه من الأيقونة.',
             'بعدها سجّلي الدخول واضغطي «تفعيل الإشعارات».'],
      [{ t: 'حسنًا', pri: true }]);
  }
  function onClick() {
    if (BUSY) return;
    if (STATE === 'on') {
      modal('الإشعارات مفعّلة ✓', ['ستصلكِ إشعارات نظام المقاصف على هذا الجهاز.'], [
        { t: 'تجربة إشعار', pri: true, f: function () { var e = endpoint(); if (!e) return; api('pushTest', { endpoint: e }).then(function (r) { if (!r || !r.ok) modal('تعذّرت التجربة', [(r && r.error) || 'حاولي مرة أخرى.'], [{ t: 'حسنًا', pri: true }]); }); } },
        { t: 'إيقاف على هذا الجهاز', f: function () { var e = endpoint(); if (e) api('pushUnsub', { endpoint: e }); STATE = 'off'; paint(); } },
        { t: 'إغلاق' }]);
      return;
    }
    if (!pushOk()) { help(); return; }
    if (Notification.permission === 'denied') {
      modal('الإشعارات محظورة', ['فعّلي الإشعارات لهذا الموقع من إعدادات الجوال أو المتصفح، ثم أعيدي المحاولة.'], [{ t: 'حسنًا', pri: true }]); return;
    }
    BUSY = true; ui.style.opacity = '.6';
    ensure(true).then(function (r) {
      BUSY = false; ui.style.opacity = '';
      if (r === 'ok') { STATE = 'on'; paint(); modal('تم تفعيل الإشعارات ✓', ['ستصلكِ إشعارات الإدارة والتنبيهات على هذا الجهاز حتى لو كان التطبيق مغلقًا.'], [{ t: 'حسنًا', pri: true }]); }
      else if (r === 'denied') modal('لم يُسمح بالإشعارات', ['فعّليها من إعدادات الجوال أو المتصفح ثم أعيدي المحاولة.'], [{ t: 'حسنًا', pri: true }]);
      else if (r === 'err') modal('تعذّر التفعيل', [LAST_ERR || 'تأكدي من نشر آخر إصدار من الكود (Apps Script) وتشغيل installPushTriggers، ثم أعيدي المحاولة.', 'وإن ظهرت رسالة عن كلمة المرور، سجّلي الخروج ثم الدخول من جديد.'], [{ t: 'حسنًا', pri: true }]);
    });
  }
  function mountUI() {
    if (ui) return;
    addCss(); ui = document.createElement('button'); ui.type = 'button'; ui.onclick = onClick; document.body.appendChild(ui); paint();
  }
  function removeUI() { if (ui) { ui.remove(); ui = null; } }

  /* يزامن حالة الجهاز بعد الدخول: إن كانت الإشعارات ممنوحة سابقًا نعيد ربط الجهاز بهذا الحساب بصمت */
  function sync() {
    if (!pushOk() || Notification.permission !== 'granted') { STATE = 'off'; paint(); return; }
    ensure(false).then(function (r) { STATE = r === 'ok' ? 'on' : 'off'; paint(); });
  }
  function tick() {
    var id = identity(), key = id ? JSON.stringify(id) : '';
    if (key === lastKey) return;
    var was = lastKey; lastKey = key;
    if (!id) { removeUI(); var e = endpoint(); if (was && e) api('pushUnsub', { endpoint: e }).catch(function () {}); return; }
    if (!document.body) return;
    mountUI(); sync();
  }
  setInterval(tick, 1500);
  document.addEventListener('DOMContentLoaded', tick);
})();
