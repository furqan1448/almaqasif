/* push.js — تسجيل التطبيق (Service Worker) + تنبيهات الجوال. يُحمَّل في صفحات المراكز والمسؤولات والإدارة.
   بعد الدخول يظهر رمز الجرس في الشريط العلوي (بجانب «خروج»): منه تفعّل المستخدمة الإشعارات وتختار الأنواع التي تريدها (إعدادات خاصة بكل مستخدمة).
   على الآيفون يعمل فقط عند فتح الموقع من أيقونته على الشاشة الرئيسية (iOS 16.4+). */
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

  /* أنواع الإشعارات التي تختار منها كل مستخدمة */
  var CATS = {
    center: [['ann', 'إعلانات الإدارة والإشعارات الهامة ومحاضر الاجتماعات'], ['sign', 'إشعارات الاستلام والتسليم وبطاقات التحفيز بانتظار توقيعي'], ['inv', 'تسجيل أو تعديل الإدارة للفواتير في بيان الفواتير'], ['deliv', 'مواعيد تسليم المقصف (للاطلاع)'], ['mot', 'الرسائل التحفيزية من الإدارة'], ['visit', 'تقارير الزيارة'], ['rem', 'التذكير اليومي (الساعة 9 صباحًا)']],
    masoula: [['ann', 'إعلانات الإدارة والإشعارات الهامة ومحاضر الاجتماعات'], ['sign', 'إشعارات الاستلام والتسليم وبطاقات التحفيز بانتظار توقيعي'], ['inv', 'تسجيل أو تعديل الإدارة للفواتير في بيان الفواتير'], ['deliv', 'مواعيد تسليم المقصف (للاطلاع)'], ['mot', 'الرسائل التحفيزية من الإدارة'], ['rem', 'التذكير اليومي (الساعة 9 صباحًا)']],
    admin: [['notice', 'إشعارات الاستلام والتسليم (جديدة أو موقّعة من المراكز)'], ['diff', 'الصعوبات والمقترحات'], ['eval', 'تقييمات مسؤولات المقاصف الواردة من المراكز'], ['card', 'بطاقات التحفيز: تسجيل المراكز أو توقيعها'], ['visit', 'توقيع المراكز على تقارير الزيارة']]
  }[CFG.role];

  var API = ''; try { API = API_URL; } catch (e) {}
  var STATE = 'off', BUSY = false, lastKey = '', ui = null, LAST_ERR = '';

  /* ---------- أدوات ---------- */
  function ss(k) { try { return sessionStorage.getItem(k) || ''; } catch (e) { return ''; } }
  function ls(k) { try { return localStorage.getItem(k); } catch (e) { return null; } }
  function lsSet(k, v) { try { localStorage.setItem(k, v); } catch (e) {} }
  function identity() {
    if (CFG.role === 'center') { var c = ss('maqasif_center'); return c ? { role: 'center', center: c, password: ss('maqasif_center_pw') } : null; }
    if (CFG.role === 'masoula') { var n = ss('maqasif_masoula'); return n ? { role: 'masoula', name: n, center: ss('maqasif_masoula_center') } : null; }
    return ss('maqasif_admin') === 'yes' ? { role: 'admin', password: ss('maqasif_admin_pw') } : null;
  }
  function who() { var i = identity(); return i ? (i.role + ':' + (i.center || i.name || 'admin')) : ''; }   // مفتاح إعدادات هذه المستخدمة على هذا الجهاز
  function getOff() { try { return JSON.parse(ls('mqOff:' + who()) || '[]') || []; } catch (e) { return []; } }
  function setOff(a) { lsSet('mqOff:' + who(), JSON.stringify(a)); }
  function stopped() { return ls('mqStop:' + who()) === '1'; }
  function api(action, data) {
    return fetch(API, { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body: JSON.stringify(Object.assign({ action: action }, data || {})) }).then(function (r) { return r.json(); });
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
  function getReg() { return Promise.race([navigator.serviceWorker.ready, new Promise(function (r) { setTimeout(function () { r(null); }, 8000); })]).catch(function () { return null; }); }
  function endpoint() { return ls('mqPushEp') || ''; }

  /* ---------- التسجيل في الخادم ---------- */
  function ensure(ask) {
    var id = identity(); LAST_ERR = '';
    function fail(m) { LAST_ERR = m; return 'err'; }
    if (!id) return Promise.resolve('noid');
    if (!pushOk()) return Promise.resolve('unsupported');
    var perm = Notification.permission, p = Promise.resolve(perm);
    if (perm === 'default') { if (!ask) return Promise.resolve('need'); p = Notification.requestPermission(); }
    return p.then(function (perm2) {
      if (perm2 !== 'granted') return perm2 === 'denied' ? 'denied' : 'need';
      return getReg().then(function (reg) {
        if (!reg) return fail('لم يُسجَّل ملف التطبيق (sw.js). تأكدي أنه مرفوع بنفس مكان index.html في GitHub، ثم أغلقي التطبيق تمامًا وافتحيه من جديد.');
        return reg.pushManager.getSubscription().then(function (sub) {
          if (sub) return sub;
          return api('vapid').then(function (v) {
            if (!v || !v.ok || !v.pub) throw new Error('مفتاح التنبيهات: ' + ((v && v.error) || 'لا يوجد رد من الخادم — تأكدي من نشر آخر إصدار من الكود بنفس الرابط'));
            return reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64ToU8(v.pub) });
          });
        }).then(function (sub) {
          return api('pushSub', Object.assign({ sub: sub.toJSON(), off: getOff() }, id)).then(function (r) {
            if (!r || !r.ok) return fail('رفض الخادم التسجيل: ' + ((r && r.error) || 'بدون سبب') + (r && /غير معروف|Unknown/i.test(r.error || '') ? ' — غالبًا الكود المنشور قديم، انشري إصدارًا جديدًا.' : ''));
            return Promise.all([idbPut('api', API), idbPut('home', CFG.home), idbPut('since', r.since || Date.now())]).then(function () { lsSet('mqPushEp', sub.endpoint); return 'ok'; });
          });
        });
      });
    }).catch(function (e) { return fail((e && e.message) ? e.message : 'تعذّر الاتصال بالخادم'); });
  }

  /* إعادة تفعيل الجهاز: يمسح اشتراك الجهاز القديم (قد يكون تالفًا أو بمفتاح تنبيهات سابق) ويُنشئ اشتراكًا جديدًا */
  function resetSub() {
    BUSY = true; if (ui) ui.style.opacity = '.6';
    var oldEp = endpoint();
    return getReg().then(function (reg) {
      return reg ? reg.pushManager.getSubscription() : null;
    }).then(function (sub) {
      var ep = (sub && sub.endpoint) || oldEp;
      if (ep) api('pushUnsub', { endpoint: ep }).catch(function () {});
      return sub ? sub.unsubscribe().catch(function () {}) : null;
    }).then(function () {
      try { localStorage.removeItem('mqPushEp'); localStorage.removeItem('mqStop:' + who()); } catch (e) {}
      return ensure(true);
    }).then(function (r) {
      BUSY = false; if (ui) ui.style.opacity = '';
      if (r === 'ok') { STATE = 'on'; paint(); ok('تم', ['أُعيد تفعيل الإشعارات على هذا الجهاز. جرّبي «تجربة إشعار» الآن.']); }
      else ok('تعذّر التفعيل', [LAST_ERR || 'فعّلي الإشعارات من إعدادات الجوال ثم أعيدي المحاولة.']);
    });
  }

  /* ---------- الواجهة ---------- */
  function addCss() {
    if (document.getElementById('mqpCss')) return;
    var s = document.createElement('style'); s.id = 'mqpCss';
    s.textContent =
      '.mqp-bell{position:relative;display:inline-flex;align-items:center;justify-content:center;flex:none;width:38px;height:38px;padding:0;border-radius:50%;border:1.5px solid rgba(255,255,255,.7);background:transparent;color:#fff;cursor:pointer}' +
      '.mqp-bell.on{background:#fff;color:#8f1d2c;border-color:#fff}' +
      '.mqp-bell svg{width:19px;height:19px}' +
      '.mqp-bell i{position:absolute;top:-3px;right:-3px;width:11px;height:11px;border-radius:50%;background:#ffcf4a;border:2px solid #8f1d2c}' +
      '.mqp-bell.on i{display:none}' +
      '.mqp-ov{position:fixed;inset:0;z-index:99995;background:rgba(30,10,14,.55);display:flex;align-items:center;justify-content:center;padding:18px}' +
      '.mqp-box{background:#fff;color:#2a1a1d;border-radius:18px;max-width:430px;width:100%;max-height:90vh;overflow:auto;padding:22px 20px;box-shadow:0 20px 60px rgba(0,0,0,.35);font-family:inherit;direction:rtl;text-align:right}' +
      '.mqp-box h3{margin:0 0 10px;font-size:18px;color:#8f1d2c}.mqp-box p{margin:0 0 8px;font-size:14.5px;line-height:1.9}' +
      '.mqp-opt{display:flex;align-items:flex-start;gap:10px;padding:9px 2px;border-bottom:1px solid #f0e6e8;font-size:14.5px;line-height:1.7;cursor:pointer}' +
      '.mqp-opt input{width:19px;height:19px;margin-top:3px;accent-color:#8f1d2c;flex:none}' +
      '.mqp-acts{display:flex;flex-wrap:wrap;gap:8px;margin-top:14px}' +
      '.mqp-acts button{flex:1;min-width:110px;padding:11px 12px;border-radius:12px;border:1.5px solid #8f1d2c;background:#fff;color:#8f1d2c;font:700 14px inherit;font-family:inherit;cursor:pointer}' +
      '.mqp-acts button.pri{background:#8f1d2c;color:#fff}';
    document.head.appendChild(s);
  }
  var BELL = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9"/><path d="M10.3 21a1.94 1.94 0 0 0 3.4 0"/></svg><i></i>';
  function modal(title, lines, buttons, extra) {
    var ov = document.createElement('div'); ov.className = 'mqp-ov';
    var box = document.createElement('div'); box.className = 'mqp-box';
    var h = document.createElement('h3'); h.textContent = title; box.appendChild(h);
    (lines || []).forEach(function (t) { var p = document.createElement('p'); p.textContent = t; box.appendChild(p); });
    if (extra) box.appendChild(extra);
    var acts = document.createElement('div'); acts.className = 'mqp-acts';
    buttons.forEach(function (b) {
      var x = document.createElement('button'); x.type = 'button'; x.textContent = b.t; if (b.pri) x.className = 'pri';
      x.onclick = function () { ov.remove(); if (b.f) b.f(); }; acts.appendChild(x);
    });
    box.appendChild(acts); ov.appendChild(box);
    ov.addEventListener('click', function (e) { if (e.target === ov) ov.remove(); });
    document.body.appendChild(ov);
  }
  function ok(t, lines) { modal(t, lines, [{ t: 'حسنًا', pri: true }]); }
  function paint() {
    if (!ui) return;
    ui.className = 'mqp-bell' + (STATE === 'on' ? ' on' : '');
    ui.title = STATE === 'on' ? 'إعدادات الإشعارات' : 'تفعيل الإشعارات';
  }
  function help() {
    ok('تفعيل الإشعارات على الجوال', isIOS()
      ? ['الإشعارات في الآيفون تعمل فقط عند فتح الموقع من أيقونته على الشاشة الرئيسية (iOS 16.4 أو أحدث).',
         'الخطوات: افتحي الموقع في Safari ← زر المشاركة ← «إضافة إلى الشاشة الرئيسية» ← ثم افتحيه من الأيقونة وسجّلي الدخول واضغطي على رمز الجرس 🔔 في الأعلى.']
      : ['افتحي الموقع من متصفح يدعم الإشعارات (Chrome مثلاً)، ثم من القائمة اختاري «تثبيت التطبيق / إضافة إلى الشاشة الرئيسية» وافتحيه من الأيقونة.',
         'بعدها سجّلي الدخول واضغطي على رمز الجرس 🔔 في الأعلى.']);
  }
  function settings() {
    var off = getOff(), box = document.createElement('div');
    CATS.forEach(function (c) {
      var l = document.createElement('label'); l.className = 'mqp-opt';
      var cb = document.createElement('input'); cb.type = 'checkbox'; cb.checked = off.indexOf(c[0]) < 0;
      cb.onchange = function () {
        var cur = getOff().filter(function (x) { return x !== c[0]; }); if (!cb.checked) cur.push(c[0]);
        setOff(cur); var e = endpoint(); if (e) api('pushPrefs', { endpoint: e, off: cur }).catch(function () {});
      };
      var sp = document.createElement('span'); sp.textContent = c[1]; l.appendChild(cb); l.appendChild(sp); box.appendChild(l);
    });
    modal('إعدادات الإشعارات', ['اختاري الإشعارات التي تريدين وصولها إلى هذا الجهاز (إعداداتكِ خاصة بكِ وحدكِ):'], [
      { t: 'تجربة إشعار', pri: true, f: function () { var e = endpoint(); if (e) api('pushTest', { endpoint: e }).then(function (r) { if (!r || !r.ok) modal('تعذّرت التجربة', [(r && r.error) || 'حاولي مرة أخرى.', 'إن استمر الخطأ اضغطي «إعادة تفعيل الجهاز» لإنشاء اشتراك جديد.'], [{ t: 'إعادة تفعيل الجهاز', pri: true, f: resetSub }, { t: 'إغلاق' }]); }); } },
      { t: 'إعادة تفعيل الجهاز', f: resetSub },
      { t: 'إيقاف الإشعارات', f: function () { var e = endpoint(); if (e) api('pushUnsub', { endpoint: e }).catch(function () {}); lsSet('mqStop:' + who(), '1'); STATE = 'off'; paint(); } },
      { t: 'إغلاق' }], box);
  }
  function onClick(ev) {
    if (ev) { ev.preventDefault(); ev.stopPropagation(); }
    if (BUSY) return;
    if (STATE === 'on') { settings(); return; }
    if (!pushOk()) { help(); return; }
    if (Notification.permission === 'denied') { ok('الإشعارات محظورة', ['فعّلي الإشعارات لهذا الموقع من إعدادات الجوال أو المتصفح، ثم أعيدي المحاولة.']); return; }
    BUSY = true; ui.style.opacity = '.6';
    try { localStorage.removeItem('mqStop:' + who()); } catch (e) {}
    ensure(true).then(function (r) {
      BUSY = false; ui.style.opacity = '';
      if (r === 'ok') { STATE = 'on'; paint(); settings(); }
      else if (r === 'denied' || r === 'need') ok('لم يُسمح بالإشعارات', ['فعّليها من إعدادات الجوال أو المتصفح ثم أعيدي المحاولة.']);
      else if (r === 'unsupported') help();
      else ok('تعذّر التفعيل', [LAST_ERR || 'حدث خطأ غير معروف.', 'إن كان السبب كلمة المرور فسجّلي الخروج ثم الدخول من جديد.']);
    });
  }
  function mountUI() {   // الجرس في الشريط العلوي، قبل زر «خروج»
    if (ui && document.body.contains(ui)) return true;
    var lo = document.querySelector('#dashScreen .topbar .logout'); if (!lo || !lo.parentNode) return false;
    addCss();
    ui = document.createElement('button'); ui.type = 'button'; ui.className = 'mqp-bell'; ui.innerHTML = BELL; ui.onclick = onClick;
    var par = lo.parentNode;
    if (par.classList.contains('topbar')) {   // الإدارة: زر «خروج» ابن مباشر للشريط، فنجمع الجرس والخروج في حاوية واحدة كي لا يتغير ترتيب الشريط
      var w = document.createElement('div'); w.style.cssText = 'display:flex;align-items:center;gap:10px';
      par.insertBefore(w, lo); w.appendChild(ui); w.appendChild(lo);
    } else par.insertBefore(ui, lo);
    paint(); return true;
  }
  function removeUI() { if (ui) { ui.remove(); ui = null; } }
  function sync() {   // بعد الدخول: إن كانت الإشعارات ممنوحة سابقًا نعيد ربط الجهاز بهذا الحساب بصمت (ما لم توقفها المستخدمة)
    if (!pushOk() || Notification.permission !== 'granted' || stopped()) { STATE = 'off'; paint(); return; }
    ensure(false).then(function (r) { STATE = r === 'ok' ? 'on' : 'off'; paint(); });
  }
  function tick() {
    var id = identity(), key = id ? JSON.stringify(id) : '';
    if (key !== lastKey) {
      var was = lastKey; lastKey = key;
      if (!id) { removeUI(); var e = endpoint(); if (was && e) api('pushUnsub', { endpoint: e }).catch(function () {}); return; }
      STATE = 'off'; if (ui) paint(); synced = false;
    }
    if (id && !synced && mountUI()) { synced = true; sync(); }
  }
  var synced = false;
  setInterval(tick, 1200);
  document.addEventListener('DOMContentLoaded', tick);
})();
