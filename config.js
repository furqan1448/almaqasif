// ⚠️ حطي هنا رابط الـ Web app اللي طلعلك من Google Apps Script بعد الـ Deploy
const API_URL ="https://script.google.com/macros/s/AKfycbyCbvGgXsj5BTmWwtFRkGrC5Eqgn02xvHhkBCpXoZh9wbW3PoPYPDSkCj8PV0Lhc232dw/exec";

// 📘 رابط دليل معايير تقييم مسؤولة المقصف (رابط Google Drive). الصقيه بين علامتي التنصيص.
// يظهر زر «دليل معايير التقييم» داخل أيقونة «تقييم مسؤولة المقصف» بصفحة المراكز. لو تركتيه فاضي ما يظهر الزر.
const EVAL_GUIDE_URL = "https://drive.google.com/drive/folders/1n5lGGI2arz5tuIUWwJ6A3eowG_4MMPwc?usp=sharing";

/* ------------------- تخزين مؤقت خفيف من جهة المتصفح لطلبات القراءة -------------------
   الهدف: تقليل عدد الطلبات لـ Apps Script بدون تغيير أي نتيجة أو سلوك ظاهر للمستخدمة.
   - أي إجراء اسمه يبدأ بـ "get" (قراءة بيانات) يُخزَّن لمدة قصيرة (45 ثانية) بنفس
     معطياته بالضبط؛ لو تكرر نفس الطلب خلال هالمدة (مثلاً بالتنقل بين الشاشات) يرجع
     من الذاكرة فوراً بدل إعادة الاتصال بالسيرفر.
   - لو صار طلبان لنفس القراءة بنفس اللحظة (قبل ما يوصل ردّ الأول)، الثاني يشارك
     نفس الطلب الجالس بدل ما يبعت طلب مكرر.
   - أي إجراء غير "get..." (حفظ/تعديل/حذف/تسجيل دخول) يفرّغ هذا التخزين تلقائياً
     فور نجاحه، عشان أي قراءة بعده ترجع البيانات المحدّثة دايماً ولا يصير تعارض. */

/* ------------------- ذاكرة القراءات: أسرع + تتحدّث فورياً -------------------
   1) تُحفظ نتائج القراءة بالمتصفح (localStorage) فتُعرض الشاشة فوراً من آخر نسخة، وبنفس اللحظة يُجلب الجديد
      بالخلفية وتتحدّث الشاشة لو تغيّر شيء (بدل الانتظار ثواني على كل شاشة).
   2) الحذف من الذاكرة يصير فور تغيّر أي شيت (التحديث الفوري بالأسفل) بدل انتظار انتهاء المدة.
   لا تُحفظ الطلبات اللي فيها كلمة مرور أو _t (الجلب الإجباري). */
const PERSIST_PREFIX_ = 'mqc2|';
const PERSIST_MAX_AGE_MS_ = 12 * 3600 * 1000;
const PERSIST_MAX_ENTRY_ = 250000;

function _persistable_(action, data) {
  if (String(action).indexOf('get') !== 0 || action === 'getCanteenOrders') return false;
  const d = data || {};
  for (const k in d) { if (k === '_t' || /pw|pass|token|sig/i.test(k)) return false; }
  return true;
}
function _persistGet_(key) {
  try {
    const s = localStorage.getItem(PERSIST_PREFIX_ + key);
    if (!s) return null;
    const o = JSON.parse(s);
    if (!o || Date.now() - o.t > PERSIST_MAX_AGE_MS_) { localStorage.removeItem(PERSIST_PREFIX_ + key); return null; }
    return o;
  } catch (e) { return null; }
}
function _persistRemove_(key) { try { localStorage.removeItem(PERSIST_PREFIX_ + key); } catch (e) {} }
function _persistClear_() {
  try {
    const del = [];
    for (let i = 0; i < localStorage.length; i++) { const k = localStorage.key(i); if (k && k.indexOf(PERSIST_PREFIX_) === 0) del.push(k); }
    del.forEach(function (k) { localStorage.removeItem(k); });
  } catch (e) {}
}
function _persistTrim_() {
  try {
    const all = [];
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (k && k.indexOf(PERSIST_PREFIX_) === 0) { let t = 0; try { t = JSON.parse(localStorage.getItem(k)).t || 0; } catch (e) {} all.push({ k: k, t: t }); }
    }
    all.sort(function (a, b) { return a.t - b.t; });
    all.slice(0, Math.ceil(all.length / 2) + 1).forEach(function (x) { localStorage.removeItem(x.k); });
  } catch (e) {}
}
function _persistSet_(key, value) {
  try {
    const s = JSON.stringify({ t: Date.now(), v: value });
    if (s.length > PERSIST_MAX_ENTRY_) return;
    try { localStorage.setItem(PERSIST_PREFIX_ + key, s); }
    catch (e) { _persistTrim_(); try { localStorage.setItem(PERSIST_PREFIX_ + key, s); } catch (e2) {} }
  } catch (e) {}
}

class _ApiMap_ extends Map {
  clear() { super.clear(); _persistClear_(); }                       // أي حفظ/تعديل (أو إجبار تحديث) يمسح النسخ المحفوظة
  delete(k) { _persistRemove_(k); return super.delete(k); }
}
const _apiCache_ = new _ApiMap_();
const _apiInFlight_ = new Map();
const API_CACHE_MS = 300000;   // 5 دقائق: آمنة لأن التحديث الفوري يمسح أي نسخة تتغيّر خلال ثواني

function _apiSig_(v) { try { return JSON.stringify(v, function (k, x) { return k === '_sh' ? undefined : x; }); } catch (e) { return String(Math.random()); } }

function _cacheStore_(key, action, data, result) {
  if (!result || result.ok === false) return;     // لا نخزّن الأخطاء
  Map.prototype.set.call(_apiCache_, key, {
    value: result, time: Date.now(), used: Date.now(), action: action, data: data,
    sheets: result._sh || null, persist: _persistable_(action, data)
  });
  if (_apiCache_.size > 400) {
    let n = 0;
    for (const k of Array.from(_apiCache_.keys())) { if (n++ >= 100) break; Map.prototype.delete.call(_apiCache_, k); }
  }
  if (_persistable_(action, data)) _persistSet_(key, result);
}

const _revalidating_ = new Set();
function _revalidate_(action, data, key, oldValue) {
  if (_revalidating_.has(key)) return;
  _revalidating_.add(key);
  _queueRead_(Object.assign({ action: action }, data || {})).then(function (result) {
    if (!result || result.ok === false) return;
    const changed = _apiSig_(result) !== _apiSig_(oldValue);
    _cacheStore_(key, action, data, result);
    if (changed && window._liveNotify_) window._liveNotify_(result._sh ? Object.keys(result._sh) : []);
  }).catch(function () {}).then(function () { _revalidating_.delete(key); });
}

function _apiCacheKey_(action, data) {
  const clean = Object.assign({}, data || {});
  const sortedKeys = Object.keys(clean).sort();
  const sorted = {};
  sortedKeys.forEach(function (k) { sorted[k] = clean[k]; });
  return action + '|' + JSON.stringify(sorted);
}

/* طلب واحد بمهلة زمنية - لو تأخر أكثر من المهلة نلغيه فعلياً (AbortController)
   بدل ما يظل معلّق بدون رد ولا خطأ مع اتصالات الجوال المتذبذبة. */
function _fetchWithTimeout_(url, opts, timeoutMs) {
  const ctrl = (typeof AbortController !== 'undefined') ? new AbortController() : null;
  const o = Object.assign({}, opts, ctrl ? { signal: ctrl.signal } : {});
  return new Promise(function (resolve, reject) {
    const timer = setTimeout(function () {
      if (ctrl) { try { ctrl.abort(); } catch (e) {} }
      const err = new Error('timeout'); err.isTimeout = true; reject(err);
    }, timeoutMs);
    fetch(url, o).then(function (res) {
      clearTimeout(timer); resolve(res);
    }, function (err) {
      clearTimeout(timer); reject(err);
    });
  });
}

/* إعادة المحاولة بصمت:
   - طلبات القراءة: 3 محاولات بمهلة تكبر كل مرة (15 ← 25 ← 40 ثانية). قبل كانت المهلة 10 ثواني
     ثابتة، فلو السيرفر مشغول (مثلاً شخصين فاتحين بنفس الوقت) ينقطع الطلب ويُعاد من جديد،
     فيتضاعف الضغط على السيرفر ويزيد البطء أكثر. الحين ننتظر الرد الأول مدة معقولة.
   - طلبات الحفظ: تُعاد فقط لو فشل الاتصال نفسه (ما وصل للسيرفر)، ولا تُعاد عند التأخير
     عشان ما يتكرر حفظ نفس السجل مرتين. */
async function _fetchWithRetry_(url, opts, attempts, isRead) {
  const timeouts = isRead ? [15000, 25000, 40000] : [60000, 60000];
  let lastErr;
  for (let i = 0; i < attempts; i++) {
    try {
      return await _fetchWithTimeout_(url, opts, timeouts[Math.min(i, timeouts.length - 1)]);
    } catch (err) {
      lastErr = err;
      if (!isRead && err && err.isTimeout) break;
      if (i < attempts - 1) await new Promise(function (r) { setTimeout(r, 500 * (i + 1)); });
    }
  }
  throw lastErr;
}

/* حماية الحفظ (صفحتا المراكز والمسؤولات): شاشة «جاري الحفظ» حتى يؤكد الخادم، وتنبيه عند محاولة الخروج */
var _savingCount_ = 0, _saveBox_ = null, _saveTimer_ = null, _saveFailed_ = false;
function _saveScreen_(text, closable) {
  clearTimeout(_saveTimer_);
  if (!_saveBox_) {
    _saveBox_ = document.createElement('div');
    _saveBox_.setAttribute('role', 'alert');
    _saveBox_.style.cssText = 'position:fixed;inset:0;z-index:2147483647;background:rgba(0,0,0,0.65);display:flex;align-items:center;justify-content:center;padding:20px;';
  }
  _saveBox_.innerHTML = '<div style="background:#fff;color:#3a2a2a;border-radius:14px;padding:22px;max-width:320px;text-align:center;font-weight:700;line-height:1.9;"></div>';
  _saveBox_.firstChild.textContent = text;
  if (closable) {
    const b = document.createElement('button');
    b.type = 'button'; b.className = 'btn'; b.textContent = 'حسنًا'; b.style.marginTop = '12px';
    b.onclick = function () { _saveBox_.remove(); };
    _saveBox_.firstChild.appendChild(b);
  }
  if (!_saveBox_.parentNode) document.body.appendChild(_saveBox_);
}
function _guardSave_(action, request) {
  if (!/(marakez|masoulat)(\.html)?$/.test(location.pathname)) return;
  if (!/^(record|save|submit|sign|update|delete|add|set|centerSign|requestNotice|acknowledge)/.test(action)) return;
  if (!_savingCount_++) _saveFailed_ = false;
  _saveScreen_('⏳ جاري الحفظ… لا تغلقين الصفحة حتى تظهر «تم الحفظ»');
  const done = function (ok) {
    if (!ok) _saveFailed_ = true;
    if (--_savingCount_) return;
    if (_saveFailed_) { _saveScreen_('⚠️ لم يتأكد الحفظ. تأكدي من الاتصال، وشوفي السجل قبل إعادة المحاولة.', true); return; }
    _saveScreen_('✅ تم الحفظ');
    _saveTimer_ = setTimeout(function () { _saveBox_.remove(); }, 1200);
  };
  request.then(function (r) { done(!!(r && r.ok)); }, function () { done(false); });
}
window.addEventListener('beforeunload', function (e) {
  if (_savingCount_) { e.preventDefault(); e.returnValue = ''; }
});

async function callApi(action, data) {
  const isRead = action.indexOf('get') === 0;
  const key = isRead ? _apiCacheKey_(action, data) : null;
  const noStore = !!(data && data._t);      // _t = جلب إجباري: ما نخزّنه ولا نعرض نسخة قديمة منه

  if (isRead && !noStore) {
    const now = Date.now();
    const cached = _apiCache_.get(key);
    if (cached) {
      cached.used = now;
      if (now - cached.time < (cached.sheets ? API_CACHE_MS : 90000)) return cached.value;
      // انتهت مدتها: نعرضها فوراً ونجلب الجديد بالخلفية (تتحدّث الشاشة لو تغيّر شيء)
      if (cached.persist && now - cached.time < PERSIST_MAX_AGE_MS_) { _revalidate_(action, data, key, cached.value); return cached.value; }
    } else if (_persistable_(action, data)) {
      const p = _persistGet_(key);
      if (p) {
        Map.prototype.set.call(_apiCache_, key, { value: p.v, time: p.t, used: now, action: action, data: data, sheets: (p.v && p.v._sh) || null, persist: true });
        _revalidate_(action, data, key, p.v);
        return p.v;
      }
    }
  }
  if (isRead && _apiInFlight_.has(key)) return _apiInFlight_.get(key);

  const payload = Object.assign({ action: action }, data || {});
  if (!isRead) payload.deferPush = 1;      // الخادم يرد بعد الحفظ مباشرة، والإشعار يُرسل بطلب منفصل
  const requestPromise = isRead ? _queueRead_(payload) : _fetchWithRetry_(API_URL, {
    method: "POST",
    body: JSON.stringify(payload)
  }, 2, false).then(function (res) { return res.json(); });

  if (!isRead) {
    _guardSave_(action, requestPromise);
    // أي طلب حفظ/تعديل/حذف: نفرّغ كل الكاش فور نجاحه عشان الشاشات التالية تجيب بيانات محدّثة
    return requestPromise.then(function (result) {
      _apiCache_.clear();
      if (result && result._push) {   // لا ننتظر الرد؛ keepalive يكمل الطلب حتى لو انتقلت للصفحة التالية
        fetch(API_URL, { method: "POST", keepalive: true, body: JSON.stringify({ action: 'flushPush' }) }).catch(function () {});
      }
      return result;
    });
  }

  _apiInFlight_.set(key, requestPromise);
  try {
    const result = await requestPromise;
    if (!noStore) _cacheStore_(key, action, data, result);
    return result;
  } finally {
    _apiInFlight_.delete(key);
  }
}

/* ------------------- تجميع طلبات القراءة المتزامنة في طلب واحد -------------------
   كل طلب منفصل إلى Apps Script يشغّل تنفيذاً كاملاً جديداً على خوادم قوقل، وهو أكثر ما يستهلك
   الوقت. طلبات القراءة التي تصدر في اللحظة نفسها (مثل عدّادات الصفحة الرئيسية بعد الدخول)
   تُجمع هنا وتُرسل دفعة واحدة، ثم يُوزَّع الرد على أصحابه. الطلب المنفرد يُرسل كما هو.
   لو كان الخادم نسخة قديمة لا تعرف الدفعات، نعود تلقائياً للطلبات المنفصلة. */
const _BATCH_WAIT_MS_ = 30;
const _BATCH_MAX_ = 25;
let _batchQueue_ = [];
let _batchTimer_ = null;
let _batchUnsupported_ = false;

function _sendSingleRead_(payload) {
  return _fetchWithRetry_(API_URL, { method: "POST", body: JSON.stringify(payload) }, 3, true)
    .then(function (res) { return res.json(); });
}

function _queueRead_(payload) {
  if (_batchUnsupported_) return _sendSingleRead_(payload);
  return new Promise(function (resolve, reject) {
    _batchQueue_.push({ payload: payload, resolve: resolve, reject: reject });
    if (_batchQueue_.length >= _BATCH_MAX_) { _flushBatch_(); return; }
    if (!_batchTimer_) _batchTimer_ = setTimeout(_flushBatch_, _BATCH_WAIT_MS_);
  });
}

function _flushBatch_() {
  if (_batchTimer_) { clearTimeout(_batchTimer_); _batchTimer_ = null; }
  const items = _batchQueue_;
  _batchQueue_ = [];
  if (!items.length) return;

  const sendEach = function () {
    items.forEach(function (it) { _sendSingleRead_(it.payload).then(it.resolve, it.reject); });
  };
  if (items.length === 1 || _batchUnsupported_) { sendEach(); return; }

  _fetchWithTimeout_(API_URL, {
    method: "POST",
    body: JSON.stringify({ action: 'batch', calls: items.map(function (it) { return it.payload; }) })
  }, 40000).then(function (res) { return res.json(); }).then(function (r) {
    if (r && r.batch && Array.isArray(r.results) && r.results.length === items.length) {
      items.forEach(function (it, i) { it.resolve(r.results[i]); });
    } else {
      // الخادم لم يُحدَّث بعد: نرجع للطريقة القديمة لهذه الجلسة كلها
      _batchUnsupported_ = true;
      sendEach();
    }
  }).catch(function () {
    // تعذّرت الدفعة (انقطاع أو تأخر): كل طلب يُعاد منفرداً بمحاولاته المعتادة
    sendEach();
  });
}

/* تخلي أي زر حفظ/إرسال يبيّن إنه انضغط فوراً (يتعطّل + تظهر دوّارة تحميل)
   عشان اللي يستخدم النظام ما يضغط عليه أكثر من مرة وهو يحسب إنه ما انضغط.
   استخدام: setBtnBusy(btn, true) قبل استدعاء callApi، و setBtnBusy(btn, false) بعد الرد (نجح أو فشل). */
function setBtnBusy(btn, busy, busyText) {
  if (!btn) return;
  if (busy) {
    if (btn.dataset.originalHtml === undefined) btn.dataset.originalHtml = btn.innerHTML;
    btn.disabled = true;
    btn.innerHTML = '<span class="spinner"></span> ' + (busyText || 'جارِ الحفظ...');
  } else {
    btn.disabled = false;
    if (btn.dataset.originalHtml !== undefined) {
      btn.innerHTML = btn.dataset.originalHtml;
      delete btn.dataset.originalHtml;
    }
  }
}

function togglePassword(inputId, btn) {
  const input = document.getElementById(inputId);
  const isHidden = input.type === "password";
  input.type = isHidden ? "text" : "password";
  btn.innerHTML = isHidden
    ? '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M17.94 17.94A10.94 10.94 0 0 1 12 20c-7 0-11-8-11-8a18.5 18.5 0 0 1 5.06-5.94M9.9 4.24A10.94 10.94 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19m-6.72-1.07a3 3 0 1 1-4.24-4.24"/><line x1="1" y1="1" x2="23" y2="23"/></svg>'
    : '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8Z"/><circle cx="12" cy="12" r="3"/></svg>';
}

/* ------------------- قائمة منسدلة قابلة للبحث (بديل عن select العادي) -------------------
   inputId: عنصر input نصي يكتب فيه المستخدم ويظهر فيه الاختيار.
   dropdownId: عنصر div فاضي يوضع مباشرة بعد الـ input تُعرض فيه النتائج.
   getItems: دالة ترجع مصفوفة النصوص الحالية (تُستدعى وقت الفتح، عشان تنعكس أي تحديثات لاحقة).
   onEnterFallback: تُستدعى لو ضغطت Enter والقائمة مقفلة أو ما فيه عنصر محدد (مثلاً لتسجيل الدخول). */
function setupSearchableDropdown(inputId, dropdownId, getItems, onEnterFallback) {
  const input = document.getElementById(inputId);
  const dropdown = document.getElementById(dropdownId);
  let highlightIndex = -1;

  function filterItems(query) {
    const items = getItems() || [];
    const q = String(query || '').trim();
    if (!q) return items;
    return items.filter(function (it) { return String(it).indexOf(q) !== -1; });
  }

  function renderList(list) {
    dropdown.innerHTML = '';
    highlightIndex = -1;
    if (!list.length) {
      dropdown.innerHTML = '<div class="combo-empty">لا توجد نتائج مطابقة</div>';
    } else {
      list.forEach(function (item) {
        const div = document.createElement('div');
        div.className = 'combo-item';
        div.textContent = item;
        div.addEventListener('mousedown', function (e) {
          e.preventDefault();
          input.value = item;
          closeDropdown();
        });
        dropdown.appendChild(div);
      });
    }
    dropdown.classList.remove('hidden');
  }

  function openDropdown() { renderList(filterItems(input.value)); }
  function closeDropdown() { dropdown.classList.add('hidden'); }

  function updateHighlight() {
    const els = dropdown.querySelectorAll('.combo-item');
    els.forEach(function (el, i) { el.classList.toggle('active', i === highlightIndex); });
    if (highlightIndex >= 0 && els[highlightIndex]) els[highlightIndex].scrollIntoView({ block: 'nearest' });
  }

  input.addEventListener('focus', openDropdown);
  input.addEventListener('click', openDropdown);
  input.addEventListener('input', openDropdown);
  input.addEventListener('blur', function () { setTimeout(closeDropdown, 150); });

  input.addEventListener('keydown', function (e) {
    const open = !dropdown.classList.contains('hidden');
    const els = dropdown.querySelectorAll('.combo-item');
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      if (!open) { openDropdown(); return; }
      highlightIndex = Math.min(highlightIndex + 1, els.length - 1);
      updateHighlight();
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      highlightIndex = Math.max(highlightIndex - 1, 0);
      updateHighlight();
    } else if (e.key === 'Enter') {
      if (open && highlightIndex >= 0 && els[highlightIndex]) {
        e.preventDefault();
        input.value = els[highlightIndex].textContent;
        closeDropdown();
        return;
      }
      closeDropdown();
      if (onEnterFallback) onEnterFallback();
    } else if (e.key === 'Escape') {
      closeDropdown();
    }
  });
}

function todayStr() {
  const d = new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return y + '-' + m + '-' + day;
}

function nowTimeStr() {
  const d = new Date();
  const h = String(d.getHours()).padStart(2, '0');
  const m = String(d.getMinutes()).padStart(2, '0');
  return h + ':' + m;
}

/* أسماء أيام الأسبوع بالعربي (الأحد أول الأسبوع) */
const AR_DAYS = ['الأحد', 'الاثنين', 'الثلاثاء', 'الأربعاء', 'الخميس', 'الجمعة', 'السبت'];

/* اسم اليوم بالعربي لتاريخ نصي بصيغة yyyy-MM-dd (أو لليوم الحالي لو ما فيه) */
function dayNameFor(dateStr) {
  let d;
  if (dateStr) {
    const parts = String(dateStr).split('-');
    d = new Date(Number(parts[0]), Number(parts[1]) - 1, Number(parts[2]));
  } else {
    d = new Date();
  }
  return AR_DAYS[d.getDay()];
}

/* الأشهر الهجرية - تُستخدم بقائمة "شهر مبيعات المقصف" بالإشعارات */
const AR_MONTHS = ['محرم', 'صفر', 'ربيع الأول', 'ربيع الآخر', 'جمادى الأولى', 'جمادى الآخرة',
  'رجب', 'شعبان', 'رمضان', 'شوال', 'ذو القعدة', 'ذو الحجة'];

/* الفصول الدراسية */
const AR_TERMS = ['الأول', 'الثاني', 'الثالث'];

/* -------- تطبيق شعار فرقان بأعلى الصفحة (لو تم ضبط FURQAN_LOGO_URL بملف logo-config.js) -------- */
function applyBrandLogo() {
  const url = (typeof FURQAN_LOGO_URL !== 'undefined') ? FURQAN_LOGO_URL : '';
  const img = document.getElementById('brandLogo');
  const dot = document.getElementById('brandDot');
  if (!url || !img) return;
  img.src = url;
  img.onload = function () {
    img.classList.remove('hidden');
    if (dot) dot.classList.add('hidden');
  };
}
document.addEventListener('DOMContentLoaded', applyBrandLogo);
function toHijriStr(dateStr) {
  if (!dateStr) return '';
  const datePart = String(dateStr).split(' ')[0];
  const parts = datePart.split('-');
  let d;
  if (parts.length === 3) {
    d = new Date(Number(parts[0]), Number(parts[1]) - 1, Number(parts[2]));
  } else {
    d = new Date(dateStr);
  }
  if (isNaN(d.getTime())) return dateStr;
  try {
    // ملاحظة: تنسيق ar-SA-u-ca-islamic-umalqura يضيف "هـ" تلقائياً بآخر التاريخ،
    // فلا نضيفها نحن مرة ثانية (كانت هذي هي مصدر تكرار حرف "هـ")
    return new Intl.DateTimeFormat('ar-SA-u-ca-islamic-umalqura', { day: 'numeric', month: 'long', year: 'numeric' }).format(d);
  } catch (e) {
    return dateStr;
  }
}

/* نفس التاريخ الهجري بس رقم الشهر بدل اسمه (مثال: ١٢/٣/١٤٤٨ هـ) */
function toHijriNumericStr(dateStr) {
  if (!dateStr) return '';
  const datePart = String(dateStr).split(' ')[0];
  const parts = datePart.split('-');
  let d;
  if (parts.length === 3) {
    d = new Date(Number(parts[0]), Number(parts[1]) - 1, Number(parts[2]));
  } else {
    d = new Date(dateStr);
  }
  if (isNaN(d.getTime())) return dateStr;
  try {
    return spaceOutDateSlashes_(new Intl.DateTimeFormat('ar-SA-u-ca-islamic-umalqura', { day: 'numeric', month: 'numeric', year: 'numeric' }).format(d));
  } catch (e) {
    return dateStr;
  }
}

/* نفس التاريخ الميلادي بس بالأرقام والشهور العربية، بدون خط لاتيني */
function toGregorianArabicStr(dateStr) {
  if (!dateStr) return '';
  const datePart = String(dateStr).split(' ')[0];
  const parts = datePart.split('-');
  let d;
  if (parts.length === 3) {
    d = new Date(Number(parts[0]), Number(parts[1]) - 1, Number(parts[2]));
  } else {
    d = new Date(dateStr);
  }
  if (isNaN(d.getTime())) return dateStr;
  try {
    // مهم: لازم نحدد التقويم الميلادي صراحةً، لأن ar-SA وحدها تطلع هجري (أم القرى) افتراضياً فيتكرر التاريخ الهجري
    return spaceOutDateSlashes_(new Intl.DateTimeFormat('ar-SA-u-ca-gregory', { day: 'numeric', month: 'numeric', year: 'numeric' }).format(d)) + ' م';
  } catch (e) {
    return dateStr;
  }
}

/* تحويل أي أرقام لاتينية (0-9) داخل نص لأرقام عربية (٠-٩) */
function toArabicDigits(value) {
  const map = { '0': '٠', '1': '١', '2': '٢', '3': '٣', '4': '٤', '5': '٥', '6': '٦', '7': '٧', '8': '٨', '9': '٩' };
  return String(value).replace(/[0-9]/g, function (d) { return map[d]; });
}

/* يضيف مسافة بسيطة حوالين علامة "/" بالتاريخ عشان الأرقام ما تكون لاصقة ببعض،
   ويشيل أي رموز اتجاه نص خفية (RTL marks) يحطها Intl تلقائياً */
function spaceOutDateSlashes_(str) {
  return String(str).replace(/[\u200e\u200f]/g, '').split('/').map(function (s) { return s.trim(); }).join(' / ');
}

/* تنسيق مبلغ بأرقام عربية مع فاصلة "," بدل النقطة العشرية، عشان توضّح الفلوس عن الهللات
   مثال: 1250.5 => "١٢٥٠,٥٠" */
/* حقول مبلغ الإشعار نصية بلوحة أرقام: نحوّل الأرقام العربية للّاتينية فورًا ونحذف أي رمز غير الرقم والنقطة،
   لأن حقل type=number يُسقط بعض الأرقام/الرموز على بعض الجوالات (كان يضيع رقم أثناء الكتابة) */
document.addEventListener('input', function (e) {
  const el = e.target;
  if (!el || (el.id !== 'noticeAmount' && el.id !== 'anAmount')) return;
  const clean = String(el.value)
    .replace(/[٠-٩]/g, function (d) { return '٠١٢٣٤٥٦٧٨٩'.indexOf(d); })
    .replace(/[۰-۹]/g, function (d) { return '۰۱۲۳۴۵۶۷۸۹'.indexOf(d); })
    .replace(/[٫،,]/g, '.').replace(/[^0-9.]/g, '').replace(/^(\d*\.\d*)\..*$/, '$1');
  if (clean !== el.value) el.value = clean;
}, true);

/* قراءة مبلغ الإشعار كرقم صحيح: تقبل الأرقام العربية والفاصلة العربية، وترجّع 0 لو غير صالح (ما تمرّر "0" كنص) */
function parseNoticeAmount_(v) {
  const t = String(v == null ? '' : v).trim()
    .replace(/[٠-٩]/g, function (d) { return '٠١٢٣٤٥٦٧٨٩'.indexOf(d); })
    .replace(/[۰-۹]/g, function (d) { return '۰۱۲۳۴۵۶۷۸۹'.indexOf(d); })
    .replace(/[٬,،\s]/g, '').replace(/٫/g, '.').replace(/ريال|ر\.س|SAR/gi, '');
  const n = Number(t);
  return (t !== '' && isFinite(n) && n > 0) ? n : 0;
}

function toArabicAmountStr(amount) {
  const fixed = Number(amount || 0).toFixed(2);
  return toArabicDigits(fixed).replace('.', ',');
}

/* تنسيق موحّد لعرض يوم/تاريخ هجري (وميلادي بين قوسين)/وقت بدون أي أصفار زايدة */
function formatDayDateTime(day, date, time) {
  const parts = [];
  if (day) parts.push('يوم ' + day);
  if (date) parts.push(toHijriStr(date) + ' (' + toGregorianArabicStr(date) + ')');
  if (time) parts.push(toArabicDigits(time));
  return parts.join(' · ');
}

/* -------- اختيار أكثر من شهر لإشعارات المبيعات (شرائح قابلة للتبديل) -------- */
function renderMonthChips(containerId) {
  const box = document.getElementById(containerId);
  if (!box) return;
  box.innerHTML = '';
  box.dataset.selected = '';
  AR_MONTHS.forEach(function (m) {
    const chip = document.createElement('div');
    chip.className = 'month-chip';
    chip.textContent = m;
    chip.onclick = function () { chip.classList.toggle('selected'); };
    box.appendChild(chip);
  });
}

function getSelectedMonths(containerId) {
  const box = document.getElementById(containerId);
  if (!box) return [];
  return Array.from(box.querySelectorAll('.month-chip.selected')).map(function (c) { return c.textContent; });
}

/* صياغة جملة الأشهر: "لشهر يناير" أو "لأشهر يناير وفبراير" */
function monthsPhrase(months) {
  if (!months || !months.length) return 'لشهر .......';
  if (months.length === 1) return 'لشهر ' + months[0];
  return 'لأشهر ' + months.join('، ');
}

/* تعبئة قائمة منسدلة (select) بمصفوفة قيم نصية */
function fillSelect(selectId, values, placeholder) {
  const sel = document.getElementById(selectId);
  if (!sel) return;
  sel.innerHTML = '';
  if (placeholder) {
    const opt = document.createElement('option');
    opt.value = ''; opt.textContent = placeholder;
    sel.appendChild(opt);
  }
  values.forEach(function (v) {
    const opt = document.createElement('option');
    opt.value = v; opt.textContent = v;
    sel.appendChild(opt);
  });
}

/* تعبئة قائمة السنوات الهجرية بنطاق حول السنة الهجرية الحالية */
function currentHijriYear() {
  try {
    const parts = new Intl.DateTimeFormat('en-u-ca-islamic-umalqura', { year: 'numeric' }).formatToParts(new Date());
    return parseInt(parts.find(function (p) { return p.type === 'year'; }).value, 10);
  } catch (e) {
    return new Date().getFullYear() - 578; // تقريب احتياطي لو المتصفح ما يدعم التقويم الهجري
  }
}

function fillYearSelect(selectId, span) {
  const sel = document.getElementById(selectId);
  if (!sel) return;
  const currentYear = currentHijriYear();
  sel.innerHTML = '';
  for (let y = currentYear - (span || 1); y <= currentYear + 1; y++) {
    const opt = document.createElement('option');
    const label = toArabicDigits(y) + ' هـ';
    opt.value = label; opt.textContent = label;
    if (y === currentYear) opt.selected = true;
    sel.appendChild(opt);
  }
}

/* -------- تحويل الأرقام إلى كتابة عربية (لكتابة المبلغ رقماً وكتابة) -------- */
function groupToArabicWords_(n) {
  if (n === 0) return '';
  const ones = ['', 'واحد', 'اثنان', 'ثلاثة', 'أربعة', 'خمسة', 'ستة', 'سبعة', 'ثمانية', 'تسعة'];
  const teens = ['عشرة', 'أحد عشر', 'اثنا عشر', 'ثلاثة عشر', 'أربعة عشر', 'خمسة عشر', 'ستة عشر', 'سبعة عشر', 'ثمانية عشر', 'تسعة عشر'];
  const tens = ['', '', 'عشرون', 'ثلاثون', 'أربعون', 'خمسون', 'ستون', 'سبعون', 'ثمانون', 'تسعون'];
  const hundreds = ['', 'مئة', 'مئتان', 'ثلاثمئة', 'أربعمئة', 'خمسمئة', 'ستمئة', 'سبعمئة', 'ثمانمئة', 'تسعمئة'];
  const parts = [];
  const h = Math.floor(n / 100), rem = n % 100;
  if (h > 0) parts.push(hundreds[h]);
  if (rem > 0) {
    if (rem < 10) parts.push(ones[rem]);
    else if (rem < 20) parts.push(teens[rem - 10]);
    else {
      const t = Math.floor(rem / 10), o = rem % 10;
      parts.push(o === 0 ? tens[t] : (ones[o] + ' و' + tens[t]));
    }
  }
  return parts.join(' و');
}

function thousandsToArabicWords_(n) {
  if (n === 0) return '';
  if (n === 1) return 'ألف';
  if (n === 2) return 'ألفان';
  if (n <= 10) return groupToArabicWords_(n) + ' آلاف';
  return groupToArabicWords_(n) + ' ألف';
}

function numberToArabicWords(num) {
  num = Math.floor(Math.abs(num));
  if (num === 0) return 'صفر';
  if (num < 1000) return groupToArabicWords_(num);

  const millions = Math.floor(num / 1000000);
  const thousands = Math.floor((num % 1000000) / 1000);
  const remainder = num % 1000;

  const parts = [];
  if (millions > 0) {
    if (millions === 1) parts.push('مليون');
    else if (millions === 2) parts.push('مليونان');
    else if (millions <= 10) parts.push(groupToArabicWords_(millions) + ' ملايين');
    else parts.push(groupToArabicWords_(millions) + ' مليون');
  }
  if (thousands > 0) parts.push(thousandsToArabicWords_(thousands));
  if (remainder > 0) parts.push(groupToArabicWords_(remainder));

  return parts.join(' و');
}

/* المبلغ رقماً وكتابة معاً: "100.00 ريال (مئة ريال سعودي فقط لا غير)" */
function amountToArabicWords(amount) {
  amount = Number(amount) || 0;
  const riyals = Math.floor(amount);
  const halalas = Math.round((amount - riyals) * 100);
  let text = numberToArabicWords(riyals) + ' ريال سعودي';
  if (halalas > 0) text += ' و' + numberToArabicWords(halalas) + ' هللة';
  return text + ' فقط لا غير';
}

/* -------- تصدير جداول البيانات إلى ملف Excel --------
   data: مصفوفة كائنات (كل كائن = صف، مفاتيحه هي أسماء الأعمدة)
   filename: اسم الملف بدون امتداد
   sheetName: اسم الورقة داخل ملف الإكسل (اختياري)
   يمكن فتح الملف الناتج مباشرة في Excel، أو استيراده في Google Sheets
   من قائمة File > Import داخل شيتس. */
/* تحميل مكتبة XLSX عند الحاجة فقط (أول ضغطة على زر تصدير إكسل)، بدل تحميلها
   مع كل صفحة من البداية - المكتبة كبيرة الحجم (~1 ميجا) وما تُستخدم إلا نادراً،
   فتحميلها دايماً كان يبطّئ كل صفحة حتى لمن ما يحتاجون التصدير إطلاقاً. */
let _xlsxLoadPromise_ = null;
function ensureXlsxLoaded_() {
  if (typeof XLSX !== 'undefined') return Promise.resolve();
  if (_xlsxLoadPromise_) return _xlsxLoadPromise_;
  _xlsxLoadPromise_ = new Promise(function (resolve, reject) {
    const s = document.createElement('script');
    s.src = 'https://cdn.jsdelivr.net/npm/xlsx@0.18.5/dist/xlsx.full.min.js';
    s.onload = resolve;
    s.onerror = function () { _xlsxLoadPromise_ = null; reject(new Error('تعذر تحميل مكتبة XLSX')); };
    document.head.appendChild(s);
  });
  return _xlsxLoadPromise_;
}

/* -------- فلتر الفصل الدراسي (سجلات المبيعات/المرتجعات/الفواتير/إشعاراتي) --------
   تعبّي قائمة <select id="selectId"> بخيار "الفصل الحالي" (افتراضي) + "كل الفصول" +
   كل فصل دراسي سبق ترحيله. ترجع Promise حتى تنتظرين التعبئة قبل قراءة القيمة المختارة.
   ما تعيد التعبئة لو معبّية أصلاً (عشان ما تفقد المستخدمة اختيارها كل ما يعاد تحميل السجل). */
function populateTermFilter_(selectId) {
  const sel = document.getElementById(selectId);
  if (!sel) return Promise.resolve();
  if (sel.dataset.filled === '1') return Promise.resolve();
  return callApi('getTermsList', {}).then(function (r) {
    sel.innerHTML = '<option value="current">الفصل الحالي</option><option value="all">كل الفصول</option>';
    (r.terms || []).forEach(function (t) {
      const opt = document.createElement('option');
      opt.value = t; opt.textContent = t;
      sel.appendChild(opt);
    });
    sel.dataset.filled = '1';
  });
}

/* -------- أرشفة الفصل السابق (ترحيل بيانات الفصل الحالي) --------
   مشتركة بين مراكز/مسؤولات/إدارة. تتطلب وجود عنصرين بنفس الصفحة:
   <select id="termNumberSelect"> و <input id="termYearInput">
   وزر بـ id="termArchiveBtn" onclick="submitTermArchive()" */
function _adminPwForArchive_() {
  try { return sessionStorage.getItem('maqasif_admin_pw') || ''; } catch (e) { return ''; }
}

function loadArchiveFilesList() {
  const box = document.getElementById('archiveFilesList');
  if (!box) return;
  const pw = _adminPwForArchive_();
  if (!pw) { box.textContent = 'سجّلي الدخول إلى الإدارة لعرض الملفات.'; return; }
  box.textContent = 'جارٍ التحميل...';
  callApi('getArchiveFiles', { adminPw: pw, _t: Date.now() }).then(function (r) {
    if (!r || !r.ok) { box.textContent = (r && r.error) || 'تعذّر تحميل القائمة'; return; }
    const files = r.files || [];
    fillArchiveSearchTerms_(files);
    if (!files.length) { box.textContent = 'لا توجد ملفات أرشيف مستقلة بعد.'; return; }
    box.innerHTML = '';
    files.slice().reverse().forEach(function (f) {
      const row = document.createElement('div');
      row.style.cssText = 'padding:8px 0;border-bottom:1px solid #eee;';
      const a = document.createElement('a');
      a.href = f.url; a.target = '_blank'; a.rel = 'noopener';
      a.textContent = f.term;
      a.style.cssText = 'font-weight:700;color:var(--maroon);';
      const d = document.createElement('span');
      d.textContent = f.date ? '  —  ' + f.date : '';
      row.appendChild(a); row.appendChild(d);
      box.appendChild(row);
    });
  }).catch(function () { box.textContent = 'تعذّر الاتصال بالخادم'; });
}

function _archiveEsc_(v) { return String(v == null ? '' : v).replace(/[&<>"]/g, function (m) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[m]; }); }

function fillArchiveSearchTerms_(files) {
  const sel = document.getElementById('archiveSearchTerm');
  if (!sel) return;
  const cur = sel.value;
  sel.innerHTML = '<option value="">كل الفصول</option>';
  (files || []).forEach(function (f) {
    const o = document.createElement('option'); o.value = f.term; o.textContent = f.term; sel.appendChild(o);
  });
  sel.value = cur;
}

function searchArchive() {
  const box = document.getElementById('archiveSearchResults');
  const q = (document.getElementById('archiveSearchQ').value || '').trim();
  const pw = _adminPwForArchive_();
  if (!pw) { alert('سجّلي الدخول إلى الإدارة أولاً'); return; }
  if (q.length < 2) { alert('اكتبي كلمة البحث'); return; }
  const btn = document.getElementById('archiveSearchBtn');
  btn.disabled = true; btn.innerHTML = '<span class="spinner"></span>';
  box.textContent = 'جارٍ البحث...';
  callApi('searchArchive', {
    adminPw: pw, q: q, type: document.getElementById('archiveSearchType').value,
    term: document.getElementById('archiveSearchTerm').value, _t: Date.now()
  }).then(function (r) {
    btn.disabled = false; btn.textContent = 'بحث';
    if (!r || !r.ok) { box.textContent = (r && r.error) || 'تعذّر البحث'; return; }
    const list = r.results || [];
    if (!list.length) { box.textContent = 'لا توجد نتائج مطابقة.'; return; }
    const groups = {};
    list.forEach(function (x) { (groups[x.type] = groups[x.type] || []).push(x); });
    let html = '<div style="margin-bottom:8px;font-weight:700;">عدد النتائج: ' + list.length + (r.truncated ? ' (تم عرض أول ٣٠٠ نتيجة فقط؛ ضيّقي البحث)' : '') + '</div>';
    Object.keys(groups).forEach(function (type) {
      const items = groups[type];
      const cols = [];
      items.forEach(function (x) { Object.keys(x.row).forEach(function (k) { if (cols.indexOf(k) === -1) cols.push(k); }); });
      html += '<h4 style="color:var(--maroon);margin:14px 0 6px;">' + _archiveEsc_(type) + ' (' + items.length + ')</h4>' +
        '<table class="log-table"><thead><tr><th>الفصل</th>' + cols.map(function (c) { return '<th>' + _archiveEsc_(c) + '</th>'; }).join('') + '</tr></thead><tbody>' +
        items.map(function (x) {
          return '<tr><td>' + _archiveEsc_(x.term) + '</td>' + cols.map(function (c) { return '<td>' + _archiveEsc_(x.row[c] === undefined ? '' : x.row[c]) + '</td>'; }).join('') + '</tr>';
        }).join('') + '</tbody></table>';
    });
    box.innerHTML = html;
  }).catch(function () { btn.disabled = false; btn.textContent = 'بحث'; box.textContent = 'تعذّر الاتصال بالخادم'; });
}

function submitTermArchive() {
  const num = document.getElementById('termNumberSelect').value;
  const year = document.getElementById('termYearInput').value.trim();
  if (!num) { alert('اختاري رقم الفصل الدراسي'); return; }
  if (!year) { alert('اكتبي السنة الهجرية'); return; }
  const pw = _adminPwForArchive_();
  if (!pw) { alert('سجّلي الدخول إلى الإدارة أولاً'); return; }
  const label = 'الفصل الدراسي ' + num + ' ' + year + 'هـ';
  const sure = confirm(
    'سيتم نسخ ملف النظام كاملاً إلى ملف مستقل باسم:\n\n"' + label + '"\n\n' +
    'ثم تفريغ ملف النظام من بيانات هذا الفصل (المبيعات، المرتجعات، الفواتير، الإشعارات، قائمة الدخل، الحضور، طلبات المقاصف، الصعوبات والمقترحات) ليبدأ الفصل الجديد فارغاً. تبقى المراكز والمسؤولات والإعدادات كما هي.\n\n' +
    'هل أنتِ متأكدة من إجراء الأرشفة الآن؟'
  );
  if (!sure) return;
  const btn = document.getElementById('termArchiveBtn');
  btn.disabled = true; btn.innerHTML = '<span class="spinner"></span>';
  callApi('archiveCurrentTerm', { termLabel: label, adminPw: pw }).then(function (r) {
    btn.disabled = false; btn.textContent = 'تأكيد الأرشفة';
    if (r && r.ok) {
      const c = r.counts || {};
      const lines = Object.keys(c).map(function (k) { return '- ' + k + ': ' + c[k]; }).join('\n');
      alert('تمت الأرشفة بنجاح ✅\n\nملف الأرشيف: ' + (r.fileName || label) + '\n\nعدد الصفوف المنقولة:\n' + lines);
      document.getElementById('termNumberSelect').value = '';
      document.getElementById('termYearInput').value = '';
      document.querySelectorAll('.term-filter-select').forEach(function (s) { delete s.dataset.filled; });
      loadArchiveFilesList();
    } else {
      alert('تعذّرت الأرشفة: ' + ((r && r.error) || 'خطأ غير معروف'));
    }
  }).catch(function () {
    btn.disabled = false; btn.textContent = 'تأكيد الأرشفة';
    alert('تعذّر الاتصال بالخادم؛ تحققي من «ملفات الأرشيف» قبل إعادة المحاولة حتى لا تتكرر الأرشفة.');
  });
}

async function exportToExcel(data, filename, sheetName, totals) {
  if (!data || !data.length) {
    alert('لا يوجد بيانات لتصديرها');
    return;
  }
  try {
    await ensureXlsxLoaded_();
  } catch (e) {
    alert('تعذر تحميل مكتبة التصدير، تأكدي من الاتصال بالإنترنت وحاولي مرة أخرى');
    return;
  }
  let rows = data;
  if (totals && totals.key) {
    const sum = data.reduce(function (s, r) { return s + (Number(r[totals.key]) || 0); }, 0);
    const totalRow = {};
    Object.keys(data[0]).forEach(function (k) { totalRow[k] = ''; });
    const firstKey = Object.keys(data[0])[0];
    totalRow[firstKey] = totals.label || 'الإجمالي';
    totalRow[totals.key] = sum;
    rows = data.concat([totalRow]);
  }
  const ws = XLSX.utils.json_to_sheet(rows);
  const wb = XLSX.utils.book_new();
  wb.Workbook = { Views: [{ RTL: true }] };
  XLSX.utils.book_append_sheet(wb, ws, sheetName || 'بيانات');
  XLSX.writeFile(wb, filename + '.xlsx');
}

/* -------- تقرير جدولي كملف PDF يُنزَّل مباشرة (بلا نافذة طباعة) --------
   كل صفحة A4 عليها الكليشة كاملة العرض، ويتكرر رأس الجدول في كل صفحة، ولا يُقطع أي صف بين صفحتين.
   columns: مصفوفة [{key, label}], rows: مصفوفة كائنات بيانات */
async function furqanPagesToPdf_(host, fileName) {
  await Promise.all(Array.from(host.querySelectorAll('img')).map(function (im) { return im.complete ? Promise.resolve() : new Promise(function (res) { im.onload = im.onerror = res; }); }));
  const imgOpts = { pixelRatio: 2, backgroundColor: '#ffffff', width: 794, height: 1123, style: { margin: '0' },
    imagePlaceholder: 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7' };
  if (typeof vrFontEmbedCss_ === 'function') { try { const fc = await vrFontEmbedCss_(); if (fc) imgOpts.fontEmbedCSS = fc; } catch (e) {} }
  const pdfOpts = { margin: 0, image: { type: 'jpeg', quality: 0.97 }, jsPDF: { unit: 'mm', format: 'a4', orientation: 'portrait' } };
  const els = Array.prototype.slice.call(host.querySelectorAll('.fp-page'));
  const canvases = [];
  for (let i = 0; i < els.length; i++) {
    if (typeof htmlToImage !== 'undefined') canvases.push(await htmlToImage.toCanvas(els[i], imgOpts));
    else canvases.push(await html2pdf().set({ html2canvas: { scale: 2, useCORS: true, scrollX: 0, scrollY: 0, windowWidth: 794 } }).from(els[i]).toCanvas().get('canvas'));
  }
  const pdf = await html2pdf().set(pdfOpts).from(canvases[0], 'canvas').toPdf().get('pdf');
  while (pdf.getNumberOfPages() > 1) pdf.deletePage(pdf.getNumberOfPages());
  for (let i = 1; i < canvases.length; i++) {
    pdf.addPage('a4', 'portrait');
    pdf.addImage(canvases[i].toDataURL('image/jpeg', 0.97), 'JPEG', 0, 0, 210, 297);
  }
  vrDownloadBlob_(pdf.output('blob'), fileName);
}

async function printReport(title, subtitle, columns, rows, totals) {
  if (!rows || !rows.length) {
    alert('لا يوجد بيانات لتصديرها');
    return;
  }
  window.PDF_LIBS_ENABLED = true;
  if (typeof html2pdf === 'undefined') { try { await ensurePdfLibs_(); } catch (e) {} }
  if (typeof html2pdf === 'undefined') { alert('تعذّر تحميل أداة إنشاء PDF، تأكدي من اتصالك بالإنترنت وحاولي مرة أخرى'); return; }
  const host = document.createElement('div');
  try {
    const PH = 1123, LH = 139, TOP = 14, FOOT = 34;
    let lh = (typeof FURQAN_LETTERHEAD_URL !== 'undefined') ? FURQAN_LETTERHEAD_URL : '';
    try { if (lh) lh = new URL(lh, location.href).href; } catch (x) {}
    const fs = columns.length > 9 ? 10.5 : (columns.length > 6 ? 12 : 13.5);
    const css = '<style>.fp-page{width:794px;height:1123px;background:#fff;position:relative;overflow:hidden;direction:rtl;font-family:"Tajawal",sans-serif;color:#2b2321}' +
      '.fp-page .lh{width:794px;height:' + LH + 'px;display:block}.fp-page .ct{padding:' + TOP + 'px 28px 0}' +
      '.fp-page h1{font-family:"Amiri",serif;color:#8C1A2C;margin:0 0 2px;font-size:25px;line-height:1.4}' +
      '.fp-page .sub{color:#8a7d76;margin:4px 0 12px;font-size:13px;line-height:1.5}' +
      '.fp-page table{width:100%;border-collapse:collapse;font-size:' + fs + 'px;table-layout:auto}' +
      '.fp-page th,.fp-page td{border:1px solid #C2AA85;padding:7px 8px;text-align:center;line-height:1.5}' +
      '.fp-page th{background:#e8dcc8;color:#6e1523}.fp-page tbody tr:nth-child(even){background:#fcf8f6}' +
      '.fp-page .tot{margin-top:12px;text-align:left;font-weight:800;font-size:16px;color:#6e1523}' +
      '.fp-page table.sm{width:60%;margin:14px 0 0 auto;font-size:14px}.fp-page table.sm td{text-align:right;font-weight:700}.fp-page table.sm td:last-child{text-align:center;width:35%}' +
      '.fp-page table.sm tr.h td{background:#e8dcc8;color:#6e1523}.fp-page table.sm tr.s td:first-child{padding-right:22px;font-weight:500}.fp-page table.sm tr.n td{background:#8C1A2C;color:#fff}' +
      '.fp-page .pn{position:absolute;bottom:12px;left:0;right:0;text-align:center;font-size:12px;color:#8a7d76}</style>';
    const head = '<tr>' + columns.map(function (c) { return '<th>' + c.label + '</th>'; }).join('') + '</tr>';
    const trs = rows.map(function (r) {
      return '<tr>' + columns.map(function (c) { const v = r[c.key]; return '<td>' + (v === undefined || v === null ? '' : v) + '</td>'; }).join('') + '</tr>';
    });
    const titleHtml = '<h1>' + title + '</h1><div class="sub">' + (subtitle || '') + ' &middot; ' + toHijriStr(todayStr()) + '</div>';
    let totHtml = '';
    if (totals && totals.key) {
      const sum = rows.reduce(function (s, r) { return s + (Number(r[totals.key]) || 0); }, 0);
      totHtml = '<div class="tot">' + (totals.label || 'الإجمالي') + ': ' + sum.toFixed(2) + '</div>';
    }
    if (totals && totals.lines && totals.lines.length) {
      totHtml = '<table class="sm"><tbody>' + totals.lines.map(function (l) {
        return '<tr class="' + (l.cls || '') + '"><td>' + l.label + '</td><td>' + (l.value === '' || l.value === undefined ? '' : Number(l.value).toFixed(2)) + '</td></tr>';
      }).join('') + '</tbody></table>';
    }
    /* قياس الأحجام الفعلية ثم توزيع الصفوف على الصفحات */
    host.style.cssText = 'position:fixed;left:-20000px;top:0;width:794px;pointer-events:none;';
    host.innerHTML = css + '<div class="fp-page" style="height:auto"><div class="ct" style="width:794px;box-sizing:border-box"><div id="fpT">' + titleHtml + '</div><table><thead>' + head + '</thead><tbody>' + trs.join('') + '</tbody></table><div id="fpS">' + totHtml + '</div></div></div>';
    document.body.appendChild(host);
    if (document.fonts && document.fonts.ready) { try { await document.fonts.ready; } catch (x) {} }
    const titleH = host.querySelector('#fpT').offsetHeight + 4;
    const theadH = host.querySelector('thead').offsetHeight;
    const rowH = Array.prototype.map.call(host.querySelectorAll('tbody tr'), function (t) { return t.offsetHeight; });
    const totH = totHtml ? host.querySelector('#fpS').offsetHeight + 12 : 0;
    const cap = PH - LH - TOP - FOOT;
    const pages = [[]]; let used = titleH + theadH;
    rowH.forEach(function (h, i) {
      if (used + h > cap && pages[pages.length - 1].length) { pages.push([]); used = theadH; }
      pages[pages.length - 1].push(i); used += h;
    });
    const totOnLast = used + totH <= cap;
    if (totHtml && !totOnLast) pages.push([]);
    let html = css;
    pages.forEach(function (pg, pi) {
      html += '<div class="fp-page">' + (lh ? '<img class="lh" crossorigin="anonymous" src="' + lh + '" alt="">' : '<div style="height:' + LH + 'px"></div>') + '<div class="ct">';
      if (pi === 0) html += titleHtml;
      if (pg.length) html += '<table><thead>' + head + '</thead><tbody>' + pg.map(function (i) { return trs[i]; }).join('') + '</tbody></table>';
      if (totHtml && pi === pages.length - 1) html += totHtml;
      html += '</div><div class="pn">صفحة ' + toArabicDigits(pi + 1) + ' من ' + toArabicDigits(pages.length) + '</div></div>';
    });
    host.innerHTML = html;
    const safe = String(title).replace(/<[^>]*>/g, '').replace(/[\\/:*?"<>|]/g, '').replace(/\s+/g, '-').trim() || 'تقرير';
    await furqanPagesToPdf_(host, safe + '-' + todayStr() + '.pdf');
  } catch (err) {
    console.error(err);
    alert('تعذّر إنشاء ملف PDF، حاولي مرة أخرى');
  } finally {
    host.remove();
  }
}

/* -------- بناء محتوى "تقرير الزيارة اليومي" كـ HTML (يُستخدم بالطباعة، وبحفظ/مشاركة PDF) --------
   opts: { center, year, term, morning, evening, day, hijriDate, visitType, visitNumber,
           notesLines: [نص لكل صف], recommendation }
   ملاحظة: كل حقول التقرير (المركز، اليوم، التاريخ الهجري) تُكتب يدويًا بالنموذج، بدون أي تحويل تلقائي */
function buildVisitReportHTML(opts) {
  const rowsCount = Math.max(1, (opts.notesLines || []).length);
  const boxChar = function (checked) { return checked ? '☑' : '☐'; };

  let html = '<div class="vr-doc">';
  const letterheadUrl = (typeof FURQAN_LETTERHEAD_URL !== 'undefined') ? FURQAN_LETTERHEAD_URL : '';
  if (letterheadUrl) html += '<img class="vr-letterhead" src="' + letterheadUrl + '" width="1600" height="281" alt="كليشة جمعية فرقان">';

  html += '<div class="vr-content">';
  html += '<h1 class="vr-title">تقرير الزيارة اليومي</h1>';
  html += '<div class="vr-infoline">';
  html += '<span style="display:flex;align-items:center;gap:14px;">';
  html += '<span>المركز: ' + (opts.center || '') + '</span>';
  html += '<span class="vr-chk">' + boxChar(opts.morning) + ' صباحي &nbsp;&nbsp; ' + boxChar(opts.evening) + ' مسائي</span>';
  html += '</span>';
  html += '<span>لعام ' + toArabicDigits(opts.year || '') + 'هـ للفصل الدراسي ' + (opts.term || 'الأول') + '</span>';
  html += '</div>';
  html += '<div class="vr-subject">بشأن: أوضاع المقصف</div>';

  html += '<table class="vr-info-table"><tr class="vr-hdr-row">';
  html += '<td>اليوم: <span class="vr-value">' + (opts.day || '') + '</span></td>';
  html += '<td>التاريخ: <span class="vr-value">' + (opts.hijriDate || '') + '</span></td>';
  html += '<td>رقم الزيارة: <span class="vr-value">' + toArabicDigits(opts.visitNumber || '') + '</span></td>';
  html += '<td>نوع الزيارة: <span class="vr-value">' + (opts.visitType || '') + '</span></td>';
  html += '</tr></table>';

  html += '<table class="vr-notes-table"><tr class="vr-hdr-row"><td class="vr-mcell">م</td><td>الملاحظة</td><td>التوصية</td></tr>';
  for (let i = 0; i < rowsCount; i++) {
    const note = (opts.notesLines && opts.notesLines[i]) ? opts.notesLines[i] : '';
    html += '<tr><td class="vr-mcell vr-value">' + toArabicDigits(i + 1) + '</td><td class="vr-notecell" style="height:calc(56px * var(--z, 1));">' + note + '</td>';
    if (i === 0) {
      html += '<td class="vr-reccell" rowspan="' + rowsCount + '">' + (opts.recommendation || '') + '</td>';
    }
    html += '</tr>';
  }
  html += '</table>';

  const sigUrl = opts.signatureDataUrl || ((typeof FURQAN_UNIT_HEAD_SIGNATURE_URL !== 'undefined') ? FURQAN_UNIT_HEAD_SIGNATURE_URL : '');
  const sigScale = (opts.sigScale && opts.sigScale > 0) ? opts.sigScale : 1;
  const sigW = Math.round(140 * sigScale);
  const sigH = Math.round(80 * sigScale);
  html += '<div class="vr-footer">';
  html += '<span class="vr-footer-col"><span>رئيسة وحدة المقاصف</span><span>' + (opts.headName || 'فاطمة مبارك الكثيري') + '</span>';
  if (sigUrl) html += '<img class="vr-sig" style="max-width:calc(' + sigW + 'px * var(--z, 1));max-height:calc(' + sigH + 'px * var(--z, 1));" src="' + sigUrl + '" alt="توقيع" onerror="this.style.display=\'none\';">';
  html += '</span>';
  html += '<span class="vr-footer-col"><span>مديرة المركز</span><span>' + (opts.centerHeadName || '') + '</span>';
  if (opts.directorSignatureDataUrl) html += '<img class="vr-sig" style="max-width:calc(140px * var(--z, 1));max-height:calc(80px * var(--z, 1));" src="' + opts.directorSignatureDataUrl + '" alt="توقيع المديرة">';
  html += '</span>';
  html += '</div>';
  html += '</div></div>';
  return html;
}

/* نفس ستايل .vr-* الموجود بـ style.css، بس مكرر هنا كنص عشان نافذة الطباعة صفحة منفصلة
   ما توصل لملف style.css (نفس أسلوب بقية دوال الطباعة بهذا الملف) */
const VR_DOC_CSS_ =
  '.vr-doc{width:100%;margin:0;padding:0;}' +
  '.vr-doc,.vr-doc *{letter-spacing:normal !important;}' +
  '.vr-letterhead{width:100%;height:auto;display:block;margin:0;padding:0;border:0;}' +
  '@media print{ .vr-letterhead{ -webkit-print-color-adjust:exact; print-color-adjust:exact; } }' +
  '.vr-content{--z:1;padding:calc(10px * var(--z)) 30px calc(24px * var(--z));}' +
  '.vr-title{font-family:"Amiri",serif;color:#8C1A2C;margin:calc(10px * var(--z)) 0 calc(14px * var(--z));font-size:calc(1.55rem * var(--z));text-align:center;}' +
  '.vr-infoline{display:flex;justify-content:space-between;align-items:center;font-weight:700;font-size:calc(0.95rem * var(--z));margin-bottom:calc(10px * var(--z));flex-wrap:wrap;gap:8px;}' +
  '.vr-subject{font-weight:800;margin:calc(6px * var(--z)) 0 calc(12px * var(--z));font-size:calc(0.95rem * var(--z));color:#8C1A2C;}' +
  '.vr-info-table,.vr-notes-table{width:100%;border-collapse:collapse;font-size:calc(0.88rem * var(--z));margin-bottom:0;}' +
  '.vr-info-table td,.vr-notes-table td{border:1px solid #2b2321;padding:calc(9px * var(--z)) 10px;text-align:center;vertical-align:middle;}' +
  '.vr-hdr-row td{background:#F2F2F2;font-weight:800;}' +
  '.vr-value{color:#8C1A2C;font-weight:800;}' +
  '.vr-notecell{text-align:right;padding-right:14px;}' +
  '.vr-mcell{width:5%;font-weight:800;}' +
  '.vr-reccell{width:38%;text-align:right;padding-right:14px;font-weight:700;color:#2b2321;}' +
  '.vr-footer{display:grid;grid-template-columns:1fr 1fr;gap:20px;margin-top:calc(28px * var(--z));font-weight:800;font-size:calc(1em * var(--z));break-inside:avoid;}' +
  '.vr-footer-col{display:flex;flex-direction:column;align-items:center;justify-content:flex-start;gap:2px;text-align:center;}' +
  '.vr-sig{object-fit:contain;}';

/* -------- تصغير محتوى التقرير تلقائيًا ليكفي بصفحة A4 عرضية واحدة --------
   الكليشة تبقى بحجمها الكامل ملتصقة بأعلى الصفحة، والذي يتصغّر هو المحتوى (الجدول والنص) فقط،
   عن طريق المتغير --z (1 = الحجم الطبيعي). لو الملاحظات كثيرة جدًا وما كفى التصغير
   (أقل من 55%) يكمل على صفحة ثانية عادي. */
function fitVisitReportToPage_(root, done) {
  const content = root ? root.querySelector('.vr-content') : null;
  const img = root ? root.querySelector('.vr-letterhead') : null;
  function run() {
    if (content) {
      const prevW = root.style.width;
      root.style.width = '1123px';            // عرض A4 العرضي بالبكسل، عشان القياس يطابق الطباعة
      content.style.setProperty('--z', '1');
      const pageH = 794 - 6;                  // ارتفاع A4 العرضي (210مم) مع هامش أمان صغير
      const lhH = img ? img.offsetHeight : 0;
      let z = 1;
      for (let i = 0; i < 40 && z > 0.55 && (lhH + content.offsetHeight) > pageH; i++) {
        z = Math.max(0.55, z - 0.02);
        content.style.setProperty('--z', String(z));
      }
      root.style.width = prevW;
    }
    if (done) done();
  }
  if (img && !img.complete) {
    img.addEventListener('load', run);
    img.addEventListener('error', run);
  } else {
    run();
  }
}

/* -------- طباعة "تقرير الزيارة اليومي" (فتح نافذة طباعة، تقدري منها "حفظ كـ PDF" أيضًا) -------- */
/* معاينة وطباعة: نجهّز التقرير كـPDF (نفس مسار «حفظ PDF» بالضبط: الكليشة ملتصقة بأعلى الصفحة وبنفس الخطوط)
   ونفتحه بتبويب جديد، ومنه تطبعين بـ Ctrl+P. هذا يتجنب هوامش نافذة الطباعة اللي كانت تسبب مسافة فاضية فوق الكليشة.
   لو مكتبة الـPDF ما اشتغلت نرجع للطباعة المباشرة القديمة. */
async function printVisitReportWindow(opts) {
  /* تنزيل PDF مباشر (بلا نافذة طباعة) */
  window.PDF_LIBS_ENABLED = true;
  if (typeof html2pdf === 'undefined') { try { await ensurePdfLibs_(); } catch (e) {} }
  if (typeof html2pdf === 'undefined' || !document.getElementById('vrPdfHost')) {
    alert('تعذّر تحميل أداة إنشاء PDF، تأكدي من اتصالك بالإنترنت وحاولي مرة أخرى');
    return;
  }
  try {
    const host = renderVisitReportToHost_(opts);
    if (!host) return;
    const blob = await visitReportPdfBlob_(host, visitReportFileName_(opts));
    vrDownloadBlob_(blob, visitReportFileName_(opts));
  } catch (e) {
    alert('تعذّر إنشاء ملف PDF، حاولي مرة أخرى');
  }
}

/* -------- عرض التقرير (بلا تنزيل): نفس ملف الـPDF يُفتح للمعاينة بتبويب جديد، وإن مُنعت النوافذ المنبثقة يظهر داخل الصفحة -------- */
function vrShowPdfModal_(url, title) {
  const old = document.getElementById('vrPdfViewModal');
  if (old) old.remove();
  const m = document.createElement('div');
  m.id = 'vrPdfViewModal';
  m.style.cssText = 'position:fixed;top:0;right:0;bottom:0;left:0;z-index:99999;background:rgba(0,0,0,0.6);display:flex;flex-direction:column;';
  const bar = document.createElement('div');
  bar.style.cssText = 'display:flex;gap:10px;align-items:center;justify-content:space-between;padding:10px 14px;background:#8C1A2C;color:#fff;font-weight:700;';
  const t = document.createElement('span');
  t.textContent = title || 'عرض التقرير';
  const x = document.createElement('button');
  x.type = 'button';
  x.textContent = 'إغلاق';
  x.style.cssText = 'background:#fff;color:#8C1A2C;border:0;border-radius:8px;padding:6px 16px;font-weight:700;font-family:inherit;cursor:pointer;';
  x.onclick = function () { m.remove(); };
  bar.appendChild(t);
  bar.appendChild(x);
  const fr = document.createElement('iframe');
  fr.src = url;
  fr.style.cssText = 'flex:1;border:0;background:#fff;width:100%;';
  m.appendChild(bar);
  m.appendChild(fr);
  document.body.appendChild(m);
}

async function viewVisitReportWindow(opts) {
  /* نفتح التبويب فورًا (داخل نقرة المستخدمة) قبل العمل غير المتزامن حتى لا يمنعه المتصفح */
  let win = null;
  try { win = window.open('', '_blank'); } catch (e) { win = null; }
  if (win) {
    try { win.document.write('<!DOCTYPE html><html lang="ar" dir="rtl"><head><meta charset="UTF-8"><title>تقرير الزيارة</title></head><body style="font-family:sans-serif;text-align:center;padding:40px;color:#8C1A2C;">جارٍ تجهيز التقرير…</body></html>'); } catch (e) {}
  }
  const fail = function (msg) { try { if (win) win.close(); } catch (e) {} alert(msg); };
  window.PDF_LIBS_ENABLED = true;
  if (typeof html2pdf === 'undefined') { try { await ensurePdfLibs_(); } catch (e) {} }
  if (typeof html2pdf === 'undefined' || !document.getElementById('vrPdfHost')) {
    fail('تعذّر تحميل أداة إنشاء PDF، تأكدي من اتصالك بالإنترنت وحاولي مرة أخرى');
    return;
  }
  try {
    const host = renderVisitReportToHost_(opts);
    if (!host) { try { if (win) win.close(); } catch (e) {} return; }
    const blob = await visitReportPdfBlob_(host, visitReportFileName_(opts));
    const url = URL.createObjectURL(blob);
    if (win && !win.closed) { win.location.href = url; }
    else { vrShowPdfModal_(url, 'تقرير الزيارة'); }
    setTimeout(function () { try { URL.revokeObjectURL(url); } catch (e) {} }, 10 * 60 * 1000);
  } catch (e) {
    fail('تعذّر إنشاء ملف PDF، حاولي مرة أخرى');
  }
}

function printVisitReportWindowLegacy_(opts) {
  const win = window.open('', '_blank');
  if (!win) {
    alert('يرجى السماح بالنوافذ المنبثقة (Popups) لهذا الموقع عشان تقدري تطبعي التقرير');
    return;
  }
  let html = '<!DOCTYPE html><html lang="ar" dir="rtl"><head><meta charset="UTF-8">';
  html += '<title>تقرير الزيارة اليومي - ' + (opts.center || '') + '</title>';
  html += '<style>';
  html += '@import url(\'https://fonts.googleapis.com/css2?family=Amiri:wght@700&family=Tajawal:wght@400;500;700;800&display=swap\');';
  html += '@page { size: A4 landscape; margin: 0; }';
  html += '*{box-sizing:border-box;}';
  html += 'html,body{margin:0;padding:0;}';
  html += 'body{font-family:"Tajawal",sans-serif;direction:rtl;color:#2b2321;}';
  html += VR_DOC_CSS_;
  html += '</style></head><body>';
  html += buildVisitReportHTML(opts);
  html += '<script>' + fitVisitReportToPage_.toString() +
          ';window.onload = function(){ fitVisitReportToPage_(document.querySelector(".vr-doc"), function(){ setTimeout(function(){ window.print(); }, 350); }); };<\/script>';
  html += '</body></html>';
  win.document.write(html);
  win.document.close();
}

/* -------- حفظ ومشاركة "تقرير الزيارة اليومي" كملف PDF فعلي --------
   يعتمد على: 1) مكتبة html2pdf.js (لازم تكون محمّلة بالصفحة عبر <script> بالـ head)
              2) عنصر مخفي بالصفحة: <div id="vrPdfHost"></div> */
function visitReportFileName_(opts) {
  const safeCenter = String(opts.center || 'تقرير').replace(/[\\/:*?"<>|]/g, '').trim() || 'تقرير';
  return 'تقرير-الزيارة-' + safeCenter + '.pdf';
}

function renderVisitReportToHost_(opts) {
  const host = document.getElementById('vrPdfHost');
  if (!host) { alert('تعذّر تجهيز التقرير (عنصر vrPdfHost غير موجود بالصفحة)'); return null; }
  host.innerHTML = buildVisitReportHTML(opts);
  return host;
}

/* مكتبة تحويل الصفحة لصورة (html2canvas) ترسم كل نص كأنه إنجليزي (يسار→يمين)، فتنعكس النقطتين (:) والأرقام
   والرموز بجانب الكلمات العربية. نلف كل نص عربي بعلامة اتجاه (RTL) داخل النسخة المؤقتة فقط، وما تتأثر الشاشة. */
function vrFixBidiForCanvas_(doc) {
  const root = doc.querySelector('.vr-doc');
  if (!root) return;
  const walker = doc.createTreeWalker(root, NodeFilter.SHOW_TEXT, null);
  const nodes = [];
  let n;
  while ((n = walker.nextNode())) nodes.push(n);
  nodes.forEach(function (t) {
    const v = t.nodeValue;
    if (v && /[\u0600-\u06FF0-9]/.test(v)) t.nodeValue = '\u202B' + v + '\u202C';
  });
}

function visitReportPdfOptions_(fileName) {
  return {
    margin: 0,
    filename: fileName,
    image: { type: 'jpeg', quality: 0.98 },
    html2canvas: { scale: 2, useCORS: true, scrollX: 0, scrollY: 0, windowWidth: 1123, onclone: vrFixBidiForCanvas_ },
    jsPDF: { unit: 'mm', format: [297, 210], orientation: 'landscape' }
  };
}

/* تجهيز عامل html2pdf مع تثبيت موضع التقرير بأعلى-يسار الحاوية المؤقتة بعرض A4 بالضبط.
   السبب: الموقع كله RTL، ومكتبة html2pdf تحط حاويتها بـ margin:auto وحسب عرض الشاشة، فكانت
   الصفحة تنزاح (مسافة بيضاء + الكليشة تنقص) خصوصًا بالجوال. هنا نلغي هذا الاعتماد على عرض الشاشة. */
function visitReportPdfWorker_(host, fileName) {
  return html2pdf().set(visitReportPdfOptions_(fileName)).from(host)
    .toContainer().get('container').then(function (c) {
      if (c.parentElement) c.parentElement.style.direction = 'ltr';
      c.style.position = 'absolute';
      c.style.top = '0';
      c.style.left = '0';
      c.style.right = 'auto';
      c.style.margin = '0';
      c.style.width = '1123px';
      c.style.direction = 'rtl';
    }).toCanvas().toPdf();
}

/* توليد ملف PDF (Blob) من التقرير.
   الطريقة الأساسية: مكتبة html-to-image ترسم الصفحة بمحرك المتصفح نفسه، فيطلع العربي بنفس شكل الطباعة
   (حروف متصلة، النقطتين والأرقام بمكانها الصحيح). لو المكتبة ما تحمّلت نرجع للطريقة القديمة. */
/* تجهيز خطوط الموقع (Tajawal وAmiri) مضمّنة كنص Base64 عشان تنرسم بالـPDF بنفس السماكة والشكل اللي تشوفينه بالموقع.
   بدون هذا الرسم يستخدم خط بديل بسماكة مختلفة. يتحمّل مرة وحدة ويُخزّن. */
let vrFontCssPromise_ = null;
function vrFontEmbedCss_() {
  if (vrFontCssPromise_) return vrFontCssPromise_;
  vrFontCssPromise_ = (async function () {
    const link = document.querySelector('link[href*="fonts.googleapis.com/css"]');
    const cssUrl = link ? link.href : 'https://fonts.googleapis.com/css2?family=Amiri:wght@400;700&family=Tajawal:wght@400;500;700;800&display=swap';
    const css = await (await fetch(cssUrl)).text();
    const blocks = css.split('/* ').slice(1).map(function (b) { return '/* ' + b; })
      .filter(function (b) { return /^\/\* (arabic|latin) \*\//.test(b); });
    let out = '';
    for (const blk of blocks) {
      const m = blk.match(/url\(([^)]+)\)/);
      if (!m) continue;
      const fontUrl = m[1].replace(/["']/g, '');
      const fontBlob = await (await fetch(fontUrl)).blob();
      const dataUrl = await new Promise(function (resolve) {
        const fr = new FileReader();
        fr.onload = function () { resolve(fr.result); };
        fr.readAsDataURL(fontBlob);
      });
      out += blk.replace(m[0], 'url(' + dataUrl + ')');
    }
    return out;
  })().catch(function (e) {
    console.warn('font embed failed', e);
    vrFontCssPromise_ = null;
    return '';
  });
  return vrFontCssPromise_;
}

async function visitReportPdfBlob_(host, fileName) {
  // العنصر vrPdfHost ممكن يكون داخل تبويب مخفي (حجمه صفر)، فنجهّز نسخة مؤقتة خارج الشاشة بعرض A4 عشان القياس والرسم يكونون صحيحين
  const tmp = document.createElement('div');
  tmp.style.cssText = 'position:fixed;left:-20000px;top:0;width:1123px;background:#fff;pointer-events:none;';
  tmp.innerHTML = host.innerHTML;
  document.body.appendChild(tmp);
  try {
    const el = tmp.querySelector('.vr-doc');
    await Promise.all(Array.from(tmp.querySelectorAll('img')).map(function (im) {
      return im.complete ? Promise.resolve() : new Promise(function (res) { im.onload = im.onerror = res; });
    }));
    await new Promise(function (resolve) { fitVisitReportToPage_(el, resolve); });
    // نرجّع نفس نسبة التصغير للنسخة الأصلية (تحتاجها الطريقة الاحتياطية)
    const z = el.querySelector('.vr-content').style.getPropertyValue('--z') || '1';
    const hostContent = host.querySelector('.vr-content');
    if (hostContent) hostContent.style.setProperty('--z', z);

    if (typeof htmlToImage !== 'undefined') {
      try {
        const imgOpts = {
          pixelRatio: 2,
          backgroundColor: '#ffffff',
          width: 1123,
          imagePlaceholder: 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7',
          style: { width: '1123px', margin: '0' }
        };
        const fontCss = await vrFontEmbedCss_();
        if (fontCss) imgOpts.fontEmbedCSS = fontCss;
        const canvas = await htmlToImage.toCanvas(el, imgOpts);
        return await html2pdf().set(visitReportPdfOptions_(fileName)).from(canvas, 'canvas').outputPdf('blob');
      } catch (e) {
        console.warn('html-to-image failed, falling back to html2canvas', e);
      }
    }
  } finally {
    tmp.remove();
  }
  return await visitReportPdfWorker_(host, fileName).outputPdf('blob');
}

function vrDownloadBlob_(blob, fileName) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  setTimeout(function () { URL.revokeObjectURL(a.href); a.remove(); }, 1500);
}

/* حفظ التقرير مباشرة كملف PDF بجهاز المستخدمة */
async function saveVisitReportPdf(opts) {
  const host = renderVisitReportToHost_(opts);
  if (!host) return;
  if (typeof html2pdf === 'undefined') { try { await ensurePdfLibs_(); } catch (e) {} }
  if (typeof html2pdf === 'undefined') { alert('تعذّر تحميل أداة إنشاء PDF، تأكدي من اتصالك بالإنترنت وحاولي مرة ثانية'); return; }
  const fileName = visitReportFileName_(opts);
  fitVisitReportToPage_(host.querySelector('.vr-doc'), function () {
    visitReportPdfBlob_(host, fileName).then(function (blob) {
      vrDownloadBlob_(blob, fileName);
    }).catch(function () {
      alert('صار خطأ أثناء إنشاء ملف الـPDF، حاولي مرة أخرى');
    });
  });
}

/* مشاركة التقرير كملف PDF عبر واتساب (تفتح شاشة المشاركة العادية بالجوال، وتختارين منها جهة الاتصال) */
async function shareVisitReportPdf(opts) {
  const host = renderVisitReportToHost_(opts);
  if (!host) return;
  if (typeof html2pdf === 'undefined') { try { await ensurePdfLibs_(); } catch (e) {} }
  if (typeof html2pdf === 'undefined') { alert('تعذّر تحميل أداة إنشاء PDF، تأكدي من اتصالك بالإنترنت وحاولي مرة ثانية'); return; }
  const fileName = visitReportFileName_(opts);
  try {
    await new Promise(function (resolve) { fitVisitReportToPage_(host.querySelector('.vr-doc'), resolve); });
    const blob = await visitReportPdfBlob_(host, fileName);
    const file = new File([blob], fileName, { type: 'application/pdf' });
    if (navigator.canShare && navigator.canShare({ files: [file] })) {
      await navigator.share({
        files: [file],
        title: 'تقرير الزيارة اليومي',
        text: 'تقرير الزيارة اليومي - ' + (opts.center || '')
      });
    } else {
      alert('جهازك ما يدعم مشاركة الملفات مباشرة من المتصفح. راح نحفظ التقرير كملف PDF بدلاً من ذلك، وبعدها افتحي واتساب وأرفقيه يدويًا.');
      vrDownloadBlob_(blob, fileName);
    }
  } catch (e) {
    if (e && e.name === 'AbortError') return; // ألغت المستخدمة نافذة المشاركة، ما فيه خطأ فعلي
    alert('صار خطأ أثناء تجهيز التقرير للمشاركة، حاولي مرة أخرى');
  }
}

/* -------- طلبات المقاصف: ملف PDF بالكليشة الحمراء (حفظ / مشاركة / طباعة) --------
   نفس طريقة تقارير الزيارة: الصفحة تُرسم بمحرك المتصفح ثم تتحوّل PDF، فيطلع العربي والكليشة صحيحين بالجوال.
   o: طلب كما يرجع من getCanteenOrders (حقول عربية + items) */
const CO_DOC_CSS_ =
  '.co-doc{width:794px;background:#fff;color:#2b2321;font-family:"Tajawal",sans-serif;direction:rtl;}' +
  '.co-doc *{letter-spacing:normal !important;box-sizing:border-box;}' +
  '.co-lh{width:100%;height:auto;display:block;margin:0;border:0;}' +
  '.co-body{padding:14px 30px 26px;}' +
  '.co-title{font-family:"Amiri",serif;color:#8C1A2C;text-align:center;font-size:24px;margin:4px 0 12px;}' +
  '.co-info{width:100%;border-collapse:collapse;font-size:13.5px;margin-bottom:12px;}' +
  '.co-info td{padding:4px 2px;vertical-align:top;}' +
  '.co-info .k{color:#6f6467;width:15%;white-space:nowrap;}' +
  '.co-info .v{font-weight:800;width:35%;}' +
  '.co-tbl{width:100%;border-collapse:collapse;font-size:14px;}' +
  '.co-tbl th{background:#8C1A2C;color:#fff;font-weight:800;padding:7px 6px;border:1px solid #8C1A2C;}' +
  '.co-tbl td{border:1px solid #9a9a9a;padding:6px;text-align:center;}' +
  '.co-tbl td.n{text-align:right;font-weight:800;padding-right:10px;}' +
  '.co-tbl td.q{font-weight:800;font-size:16px;color:#8C1A2C;}' +
  '.co-tbl small{color:#6f6467;font-weight:400;}' +
  '.co-notes{margin-top:12px;font-size:14px;}' +
  '.co-notes b{color:#8C1A2C;}';

function coEsc_(t) {
  return String(t == null ? '' : t).replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; });
}

function canteenOrderDocHtml_(o) {
  const lh = (typeof FURQAN_LETTERHEAD_URL !== 'undefined') ? FURQAN_LETTERHEAD_URL : '';
  const date = (o['اليوم'] || '') + ' ' + (o['التاريخ'] ? toHijriStr(o['التاريخ']) : '');
  const kv = function (k, v) { return '<td class="k">' + k + '</td><td class="v">' + coEsc_(v || '—') + '</td>'; };
  let h = '<div class="co-doc">';
  if (lh) h += '<img class="co-lh" src="' + lh + '" width="1600" height="281" alt="كليشة جمعية فرقان">';
  h += '<div class="co-body"><h1 class="co-title">طلبات بضاعة المقصف لمركز / ' + coEsc_(o['اسم المركز']) + '</h1>';
  h += '<table class="co-info"><tr>' + kv('الفترة', o['الفترة']) + kv('الفصل الدراسي', (o['الفصل الدراسي'] || '') + ' — ' + (o['العام'] || '')) + '</tr>' +
    '<tr>' + kv('تاريخ الطلب', date) + kv('عدد الأصناف', toArabicDigits(o.items.length)) + '</tr>' +
    '<tr>' + kv('مسؤولة المقصف', o['مسؤولة المقصف']) + kv('مديرة المركز', o['مديرة المركز']) + '</tr></table>';
  h += '<table class="co-tbl"><thead><tr><th style="width:7%">م</th><th>الصنف</th><th style="width:16%">علبة / كيس</th><th style="width:12%">كرتون</th><th style="width:12%">العدد</th></tr></thead><tbody>';
  o.items.forEach(function (it, i) {
    const carton = it.unit === 'كرتون';
    h += '<tr><td>' + toArabicDigits(i + 1) + '</td><td class="n">' + coEsc_(it.name) + (it.other ? ' <small>(صنف إضافي)</small>' : '') + '</td>' +
      '<td>' + (!carton && it.unit ? '✔ ' + coEsc_(it.unit) : '') + '</td><td>' + (carton ? '✔' : '') + '</td>' +
      '<td class="q">' + (it.qty === '' ? '' : toArabicDigits(it.qty)) + '</td></tr>';
  });
  h += '</tbody></table>';
  if (o['ملاحظات']) h += '<div class="co-notes"><b>ملاحظات: </b>' + coEsc_(o['ملاحظات']) + '</div>';
  h += '</div></div>';
  return h;
}

function canteenOrderFileName_(o) {
  return ('طلب مقصف - ' + (o['اسم المركز'] || '') + ' - ' + (o['التاريخ'] || '') + '.pdf').replace(/[\\/:*?"<>|]+/g, '-');
}

async function canteenOrderPdfBlob_(o) {
  window.PDF_LIBS_ENABLED = true;
  if (typeof html2pdf === 'undefined') { try { await ensurePdfLibs_(); } catch (e) {} }
  if (typeof html2pdf === 'undefined') throw new Error('nolib');
  const fileName = canteenOrderFileName_(o);
  const pdfOpts = {
    margin: 0, filename: fileName, image: { type: 'jpeg', quality: 0.98 },
    html2canvas: { scale: 2, useCORS: true, scrollX: 0, scrollY: 0, windowWidth: 794 },
    jsPDF: { unit: 'mm', format: 'a4', orientation: 'portrait' },
    pagebreak: { mode: ['css', 'legacy'] }
  };
  const tmp = document.createElement('div');
  tmp.style.cssText = 'position:fixed;left:-20000px;top:0;width:794px;background:#fff;pointer-events:none;direction:rtl;';
  tmp.innerHTML = '<style>' + CO_DOC_CSS_ + '</style>' + canteenOrderDocHtml_(o);
  document.body.appendChild(tmp);
  try {
    const el = tmp.querySelector('.co-doc');
    await Promise.all(Array.from(tmp.querySelectorAll('img')).map(function (im) {
      return im.complete ? Promise.resolve() : new Promise(function (res) { im.onload = im.onerror = res; });
    }));
    if (typeof htmlToImage !== 'undefined') {
      try {
        const imgOpts = { pixelRatio: 2, backgroundColor: '#ffffff', width: 794, style: { width: '794px', margin: '0' },
          imagePlaceholder: 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7' };
        const fontCss = await vrFontEmbedCss_();
        if (fontCss) imgOpts.fontEmbedCSS = fontCss;
        const canvas = await htmlToImage.toCanvas(el, imgOpts);
        return await html2pdf().set(pdfOpts).from(canvas, 'canvas').outputPdf('blob');
      } catch (e) { console.warn('html-to-image failed, falling back to html2canvas', e); }
    }
    return await html2pdf().set(pdfOpts).from(el).outputPdf('blob');
  } finally {
    tmp.remove();
  }
}

/* mode: 'save' حفظ بالجهاز، 'share' مشاركة (واتساب وغيره)، 'print' فتح للطباعة */
async function canteenOrderPdf(o, mode, btn) {
  if (mode === 'print') mode = 'save';   // لا طباعة: تنزيل PDF مباشر
  let win = null;
  if (mode === 'print') {
    win = window.open('', '_blank');
    if (!win) { alert('يرجى السماح بالنوافذ المنبثقة (Popups) لهذا الموقع لكي تتمكّني من الطباعة'); return; }
    try { win.document.write('<!DOCTYPE html><html dir="rtl"><head><meta charset="UTF-8"><title>جارِ التجهيز</title></head><body style="font-family:sans-serif;text-align:center;padding-top:80px;">جارِ تجهيز الطلب للطباعة...</body></html>'); } catch (e) {}
  }
  if (btn && typeof setBtnBusy === 'function') setBtnBusy(btn, true, 'جارِ التجهيز...');
  try {
    const blob = await canteenOrderPdfBlob_(o);
    const fileName = canteenOrderFileName_(o);
    if (mode === 'print') { win.location.href = URL.createObjectURL(blob); return; }
    if (mode === 'share') {
      const file = new File([blob], fileName, { type: 'application/pdf' });
      if (navigator.canShare && navigator.canShare({ files: [file] })) {
        try { await navigator.share({ files: [file], title: 'طلب مقصف', text: 'طلب مقصف - ' + (o['اسم المركز'] || '') }); }
        catch (e) { if (!e || e.name !== 'AbortError') throw e; }
        return;
      }
      alert('جهازك لا يدعم المشاركة المباشرة من المتصفح، سيُحفظ الملف بدلًا من ذلك ثم أرفقيه يدويًا.');
    }
    vrDownloadBlob_(blob, fileName);
  } catch (e) {
    if (win) { try { win.close(); } catch (e2) {} }
    alert(e && e.message === 'nolib' ? 'تعذّر تحميل أداة إنشاء PDF، تأكدي من الاتصال بالإنترنت وحاولي مرة أخرى.' : 'حدث خطأ أثناء إنشاء ملف PDF، حاولي مرة أخرى.');
  } finally {
    if (btn && typeof setBtnBusy === 'function') setBtnBusy(btn, false);
  }
}

/* -------- بناء محتوى "محضر اجتماع" كـ HTML (نفس أسلوب تقرير الزيارة بالضبط) --------
   opts: { number, day, hijriDate, method, points:[نص لكل نقطة], participants:[أسماء],
           links:[{type,url}], headName, headSignature, headSigScale, assistantName,
           assistantSignature, assistantSigScale } */
function buildMeetingMinutesHTML(opts) {
  const mmClean = function (v) { return String(v === null || v === undefined ? '' : v).replace(/[\u200e\u200f\u202a-\u202e]/g, '').replace(/\s+/g, ' ').trim(); };
  const points = (opts.points || []).map(mmClean).filter(Boolean);
  const participants = (opts.participants || []).map(mmClean).filter(Boolean);
  const links = opts.links || [];
  const linkIcon = function (t) {
    if (t === 'فيديو') return '🎥';
    if (t === 'عرض تقديمي') return '📊';
    if (t === 'رابط عام') return '🔗';
    return '📎';
  };

  let html = '<div class="mm-doc">';
  const letterheadUrl = (typeof FURQAN_LETTERHEAD_URL !== 'undefined') ? FURQAN_LETTERHEAD_URL : '';
  if (letterheadUrl) html += '<img class="mm-letterhead" src="' + letterheadUrl + '" width="1600" height="281" alt="كليشة جمعية فرقان">';

  html += '<div class="mm-content">';
  html += '<h1 class="mm-title">محضر اجتماع رقم ( ' + toArabicDigits(opts.number || '') + ' )</h1>';
  html += '<p class="mm-basmala">الحمد لله رب العالمين، والصلاة والسلام على أشرف الأنبياء والمرسلين سيدنا محمد وعلى آله وصحبه وسلم تسليماً كثيراً، وبعد:</p>';
  html += '<p class="mm-infoline">في يوم: <span class="mm-value">' + (opts.day || '') + '</span> الموافق ' +
    '<span class="mm-value">' + (opts.hijriDate || '') + '</span> عُقد الاجتماع رقم ( ' +
    '<span class="mm-value">' + toArabicDigits(opts.number || '') + '</span> )' +
    (opts.method ? ' <span class="mm-value">' + opts.method + '</span>' : '') + '</p>';

  html += '<div class="mm-section-title">وكانت نقاط الاجتماع كالتالي:</div>';
  if (points.length) {
    html += '<table class="mm-list"><tbody>';
    points.forEach(function (pt, i) { html += '<tr><td class="mm-n">' + toArabicDigits(i + 1) + '</td><td class="mm-t">' + pt + '</td></tr>'; });
    html += '</tbody></table>';
  } else {
    html += '<div class="mm-empty">—</div>';
  }

  const cleanParticipants = participants.filter(function (pn) { return pn !== null && pn !== undefined && String(pn).trim() !== ''; });
  if (cleanParticipants.length) {
    html += '<div class="mm-section-title">المشاركات في الاجتماع:</div>';
    html += '<table class="mm-list mm-participants"><tbody>';
    cleanParticipants.forEach(function (pn, i) { html += '<tr><td class="mm-n">' + toArabicDigits(i + 1) + '</td><td class="mm-t">' + pn + '</td></tr>'; });
    html += '</tbody></table>';
  }

  if (links.length) {
    html += '<div class="mm-section-title">روابط ذات صلة:</div>';
    html += '<div class="mm-links">';
    links.forEach(function (l) {
      if (!l || !l.url) return;
      html += '<a class="mm-link-btn" href="' + l.url + '" target="_blank" rel="noopener">' + linkIcon(l.type) + ' ' + (l.type || 'رابط') + '</a>';
    });
    html += '</div>';
  }

  const headSigW = Math.round(140 * ((opts.headSigScale && opts.headSigScale > 0) ? opts.headSigScale : 1));
  const headSigH = Math.round(80 * ((opts.headSigScale && opts.headSigScale > 0) ? opts.headSigScale : 1));
  const asstSigW = Math.round(140 * ((opts.assistantSigScale && opts.assistantSigScale > 0) ? opts.assistantSigScale : 1));
  const asstSigH = Math.round(80 * ((opts.assistantSigScale && opts.assistantSigScale > 0) ? opts.assistantSigScale : 1));
  html += '<div class="mm-footer">';
  html += '<span class="mm-footer-col"><span>رئيسة وحدة المقاصف</span><span>' + (opts.headName || 'فاطمة مبارك الكثيري') + '</span>';
  if (opts.headSignature) html += '<img class="mm-sig" style="max-width:calc(' + headSigW + 'px * var(--z, 1));max-height:calc(' + headSigH + 'px * var(--z, 1));" src="' + opts.headSignature + '" alt="توقيع" onerror="this.style.display=\'none\';">';
  html += '</span>';
  html += '<span class="mm-footer-col"><span>مساعدة وحدة المقاصف</span><span>' + (opts.assistantName || '') + '</span>';
  if (opts.assistantSignature) html += '<img class="mm-sig" style="max-width:calc(' + asstSigW + 'px * var(--z, 1));max-height:calc(' + asstSigH + 'px * var(--z, 1));" src="' + opts.assistantSignature + '" alt="توقيع" onerror="this.style.display=\'none\';">';
  html += '</span>';
  html += '</div>';
  html += '</div></div>';
  return html;
}

const MM_DOC_CSS_ =
  '.mm-doc{width:100%;margin:0;padding:0;}' +
  '.mm-doc,.mm-doc *{letter-spacing:normal !important;}' +
  '.mm-letterhead{width:100%;height:auto;display:block;margin:0;padding:0;border:0;}' +
  '@media print{ .mm-letterhead{ -webkit-print-color-adjust:exact; print-color-adjust:exact; } }' +
  '.mm-content{--z:1;padding:calc(10px * var(--z)) 30px calc(24px * var(--z));}' +
  '.mm-title{font-family:"Amiri",serif;color:#8C1A2C;margin:calc(10px * var(--z)) 0 calc(14px * var(--z));font-size:calc(1.55rem * var(--z));text-align:center;}' +
  '.mm-basmala{font-weight:700;font-size:calc(0.95rem * var(--z));margin:0 0 calc(12px * var(--z));text-align:justify;}' +
  '.mm-infoline{font-weight:700;font-size:calc(0.95rem * var(--z));margin:0 0 calc(16px * var(--z));}' +
  '.mm-value{color:#8C1A2C;font-weight:800;}' +
  '.mm-section-title{font-weight:800;color:#8C1A2C;font-size:calc(1rem * var(--z));margin:calc(14px * var(--z)) 0 calc(6px * var(--z));}' +
  '.mm-list{width:100%;border-collapse:collapse;border-spacing:0;table-layout:fixed;font-size:calc(0.92rem * var(--z));}' +
  '.mm-list td{padding:0 0 calc(9px * var(--z)) 0;vertical-align:top;line-height:calc(26px * var(--z));}' +
  '.mm-list td.mm-n{width:calc(26px * var(--z));text-align:right;font-weight:800;color:#8C1A2C;}' +
  '.mm-list td.mm-t{text-align:justify;}' +
  '.mm-empty{color:#8a7d76;font-size:calc(0.9rem * var(--z));}' +
  '.mm-links{display:flex;flex-wrap:wrap;gap:8px;margin-top:4px;}' +
  '.mm-link-btn{display:inline-block;border:1px solid #C2AA85;border-radius:8px;padding:6px 12px;font-size:calc(0.85rem * var(--z));color:#6e1523;text-decoration:none;background:#F7F1E6;}' +
  '.mm-footer{display:grid;grid-template-columns:1fr 1fr;gap:20px;margin-top:calc(32px * var(--z));font-weight:800;font-size:calc(1em * var(--z));break-inside:avoid;}' +
  '.mm-footer-col{display:flex;flex-direction:column;align-items:center;justify-content:flex-start;gap:2px;text-align:center;}' +
  '.mm-sig{object-fit:contain;}';

/* تصغير محضر الاجتماع تلقائيًا ليكفي بصفحة A4 عمودية واحدة (نفس فكرة fitVisitReportToPage_) */
function fitMeetingMinutesToPage_(root, done) {
  const content = root ? root.querySelector('.mm-content') : null;
  const img = root ? root.querySelector('.mm-letterhead') : null;
  function run() {
    if (content) {
      const prevW = root.style.width;
      root.style.width = '794px';             // عرض A4 عمودي بالبكسل
      content.style.setProperty('--z', '1');
      const pageH = 1123 - 6;                  // ارتفاع A4 عمودي (297مم) مع هامش أمان صغير
      const lhH = img ? img.offsetHeight : 0;
      let z = 1;
      for (let i = 0; i < 40 && z > 0.55 && (lhH + content.offsetHeight) > pageH; i++) {
        z = Math.max(0.55, z - 0.02);
        content.style.setProperty('--z', String(z));
      }
      root.style.width = prevW;
    }
    if (done) done();
  }
  if (img && !img.complete) {
    img.addEventListener('load', run);
    img.addEventListener('error', run);
  } else {
    run();
  }
}

function meetingMinutesFileName_(opts) {
  const num = String(opts.number || 'محضر').replace(/[\\/:*?"<>|]/g, '').trim() || 'محضر';
  return 'محضر-اجتماع-' + num + '.pdf';
}

function renderMeetingMinutesToHost_(opts) {
  const host = document.getElementById('mmPdfHost');
  if (!host) { alert('تعذّر تجهيز المحضر (عنصر mmPdfHost غير موجود بالصفحة)'); return null; }
  host.innerHTML = buildMeetingMinutesHTML(opts);
  return host;
}

function mmFixBidiForCanvas_(doc) {
  const root = doc.querySelector('.mm-doc');
  if (!root) return;
  const walker = doc.createTreeWalker(root, NodeFilter.SHOW_TEXT, null);
  const nodes = [];
  let n;
  while ((n = walker.nextNode())) nodes.push(n);
  nodes.forEach(function (t) {
    const v = t.nodeValue;
    if (v && /[\u0600-\u06FF0-9]/.test(v)) t.nodeValue = '\u202B' + v + '\u202C';
  });
}

function meetingMinutesPdfOptions_(fileName) {
  return {
    margin: 0,
    filename: fileName,
    image: { type: 'jpeg', quality: 0.98 },
    html2canvas: { scale: 2, useCORS: true, scrollX: 0, scrollY: 0, windowWidth: 794, onclone: mmFixBidiForCanvas_ },
    jsPDF: { unit: 'mm', format: 'a4', orientation: 'portrait' }
  };
}

function meetingMinutesPdfWorker_(host, fileName) {
  return html2pdf().set(meetingMinutesPdfOptions_(fileName)).from(host)
    .toContainer().get('container').then(function (c) {
      if (c.parentElement) c.parentElement.style.direction = 'ltr';
      c.style.position = 'absolute';
      c.style.top = '0';
      c.style.left = '0';
      c.style.right = 'auto';
      c.style.margin = '0';
      c.style.width = '794px';
      c.style.direction = 'rtl';
    }).toCanvas().toPdf();
}

async function meetingMinutesPdfBlob_(host, fileName) {
  const tmp = document.createElement('div');
  tmp.style.cssText = 'position:fixed;left:-20000px;top:0;width:794px;background:#fff;pointer-events:none;';
  tmp.innerHTML = host.innerHTML;
  document.body.appendChild(tmp);
  try {
    const el = tmp.querySelector('.mm-doc');
    await Promise.all(Array.from(tmp.querySelectorAll('img')).map(function (im) {
      return im.complete ? Promise.resolve() : new Promise(function (res) { im.onload = im.onerror = res; });
    }));
    await new Promise(function (resolve) { fitMeetingMinutesToPage_(el, resolve); });
    const z = el.querySelector('.mm-content').style.getPropertyValue('--z') || '1';
    const hostContent = host.querySelector('.mm-content');
    if (hostContent) hostContent.style.setProperty('--z', z);

    if (typeof htmlToImage !== 'undefined') {
      try {
        const imgOpts = {
          pixelRatio: 2,
          backgroundColor: '#ffffff',
          width: 794,
          imagePlaceholder: 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7',
          style: { width: '794px', margin: '0' }
        };
        const fontCss = await vrFontEmbedCss_();
        if (fontCss) imgOpts.fontEmbedCSS = fontCss;
        const canvas = await htmlToImage.toCanvas(el, imgOpts);
        return await html2pdf().set(meetingMinutesPdfOptions_(fileName)).from(canvas, 'canvas').outputPdf('blob');
      } catch (e) {
        console.warn('html-to-image failed, falling back to html2canvas', e);
      }
    }
  } finally {
    tmp.remove();
  }
  return await meetingMinutesPdfWorker_(host, fileName).outputPdf('blob');
}

/* معاينة وطباعة (نفس أسلوب تقرير الزيارة: نجهّز PDF ونفتحه بتبويب جديد) */
async function printMeetingMinutesWindow(opts) {
  /* تنزيل PDF مباشر (بلا نافذة طباعة) */
  window.PDF_LIBS_ENABLED = true;
  if (typeof html2pdf === 'undefined') { try { await ensurePdfLibs_(); } catch (e) {} }
  if (typeof html2pdf === 'undefined' || !document.getElementById('mmPdfHost')) {
    alert('تعذّر تحميل أداة إنشاء PDF، تأكدي من اتصالك بالإنترنت وحاولي مرة أخرى');
    return;
  }
  try {
    const host = renderMeetingMinutesToHost_(opts);
    if (!host) return;
    const blob = await meetingMinutesPdfBlob_(host, meetingMinutesFileName_(opts));
    vrDownloadBlob_(blob, meetingMinutesFileName_(opts));
  } catch (e) {
    alert('تعذّر إنشاء ملف PDF، حاولي مرة أخرى');
  }
}

function printMeetingMinutesWindowLegacy_(opts) {
  const win = window.open('', '_blank');
  if (!win) {
    alert('يرجى السماح بالنوافذ المنبثقة (Popups) لهذا الموقع عشان تقدري تطبعي المحضر');
    return;
  }
  let html = '<!DOCTYPE html><html lang="ar" dir="rtl"><head><meta charset="UTF-8">';
  html += '<title>محضر اجتماع رقم ' + (opts.number || '') + '</title>';
  html += '<style>';
  html += '@import url(\'https://fonts.googleapis.com/css2?family=Amiri:wght@700&family=Tajawal:wght@400;500;700;800&display=swap\');';
  html += '@page { size: A4 portrait; margin: 0; }';
  html += '*{box-sizing:border-box;}';
  html += 'html,body{margin:0;padding:0;}';
  html += 'body{font-family:"Tajawal",sans-serif;direction:rtl;color:#2b2321;}';
  html += MM_DOC_CSS_;
  html += '</style></head><body>';
  html += buildMeetingMinutesHTML(opts);
  html += '<script>' + fitMeetingMinutesToPage_.toString() +
          ';window.onload = function(){ fitMeetingMinutesToPage_(document.querySelector(".mm-doc"), function(){ setTimeout(function(){ window.print(); }, 350); }); };<\/script>';
  html += '</body></html>';
  win.document.write(html);
  win.document.close();
}

async function saveMeetingMinutesPdf(opts) {
  const host = renderMeetingMinutesToHost_(opts);
  if (!host) return;
  if (typeof html2pdf === 'undefined') { try { await ensurePdfLibs_(); } catch (e) {} }
  if (typeof html2pdf === 'undefined') { alert('تعذّر تحميل أداة إنشاء PDF، تأكدي من اتصالك بالإنترنت وحاولي مرة ثانية'); return; }
  const fileName = meetingMinutesFileName_(opts);
  fitMeetingMinutesToPage_(host.querySelector('.mm-doc'), function () {
    meetingMinutesPdfBlob_(host, fileName).then(function (blob) {
      vrDownloadBlob_(blob, fileName);
    }).catch(function () {
      alert('صار خطأ أثناء إنشاء ملف الـPDF، حاولي مرة أخرى');
    });
  });
}

async function shareMeetingMinutesPdf(opts) {
  const host = renderMeetingMinutesToHost_(opts);
  if (!host) return;
  if (typeof html2pdf === 'undefined') { try { await ensurePdfLibs_(); } catch (e) {} }
  if (typeof html2pdf === 'undefined') { alert('تعذّر تحميل أداة إنشاء PDF، تأكدي من اتصالك بالإنترنت وحاولي مرة ثانية'); return; }
  const fileName = meetingMinutesFileName_(opts);
  try {
    await new Promise(function (resolve) { fitMeetingMinutesToPage_(host.querySelector('.mm-doc'), resolve); });
    const blob = await meetingMinutesPdfBlob_(host, fileName);
    const file = new File([blob], fileName, { type: 'application/pdf' });
    if (navigator.canShare && navigator.canShare({ files: [file] })) {
      await navigator.share({
        files: [file],
        title: 'محضر اجتماع',
        text: 'محضر اجتماع رقم ' + (opts.number || '')
      });
    } else {
      alert('جهازك ما يدعم مشاركة الملفات مباشرة من المتصفح. راح نحفظ المحضر كملف PDF بدلاً من ذلك، وبعدها افتحي واتساب وأرفقيه يدويًا.');
      vrDownloadBlob_(blob, fileName);
    }
  } catch (e) {
    if (e && e.name === 'AbortError') return;
    alert('صار خطأ أثناء تجهيز المحضر للمشاركة، حاولي مرة أخرى');
  }
}

/* -------- توليد صورة الإشعار (مشتركة بين صفحة المراكز والإدارة) --------
   تتطلب وجود عنصر: <canvas id="noticeCanvas" width="900" height="710" style="display:none;"></canvas> */

function loadImage_(src) {
  return new Promise(function (resolve) {
    if (!src) { resolve(null); return; }
    const img = new Image();
    // يسمح بتحميل الشعار من رابط خارجي (قوقل درايف مثلاً) بدون ما "يلوّث" الكانفاس
    // ويمنعنا لاحقاً من تصدير الصورة بـ toDataURL()
    img.crossOrigin = 'anonymous';
    img.onload = function () { resolve(img); };
    img.onerror = function () { resolve(null); };
    img.src = src;
  });
}

/* opts: { type, center, amount, sigDataUrl, adminSigDataUrl, adminLabel, senderName,
   receiverName, day, date, time, month, term, year } */
async function generateNoticeImage(opts) {
  const canvas = document.getElementById('noticeCanvas');
  const ctx = canvas.getContext('2d');
  const W = canvas.width, H = canvas.height;
  const MAROON = '#8B1A2E', DARK = '#2b2321', GRAY = '#6f6862';

  // نتأكد إن خط "Tajawal" متحمّل فعلياً بالمتصفح قبل الرسم على الكانفاس
  try {
    await Promise.all([
      document.fonts.load('800 54px Tajawal'),
      document.fonts.load('20px Tajawal'),
      document.fonts.load('bold 20px Tajawal')
    ]);
  } catch (e) { /* المتصفحات القديمة جداً ما تدعم document.fonts */ }

  const [sigImg, adminImg, logoImg] = await Promise.all([
    loadImage_(opts.sigDataUrl), loadImage_(opts.adminSigDataUrl),
    loadImage_(typeof FURQAN_LOGO_URL !== 'undefined' ? FURQAN_LOGO_URL : '')
  ]);

  const isAckDoc_ = !!opts.ack || String(opts.type || '').trim() === 'إقرار';
  const showAmount_ = !isAckDoc_ && !opts.declined;
  const twoSigs_ = !isAckDoc_ && !opts.declined;
  const L = 64, R = W - 50;            // حدود المحتوى (يسار / يمين)
  const T = noticeTheme_();

  // ---------- الخلفية + الشريط الجانبي ----------
  ctx.clearRect(0, 0, W, H);
  ctx.fillStyle = T.bg;
  ctx.fillRect(0, 0, W, H);
  ctx.fillStyle = MAROON;
  ctx.fillRect(0, 0, 34, H);

  // ---------- العلامة المائية (الشعار بشفافية خفيفة بالمنتصف) ----------
  if (logoImg) {
    ctx.save();
    ctx.globalAlpha = T.wmAlpha;
    ctx.globalCompositeOperation = 'multiply';   // تختفي الخلفية البيضاء للشعار
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    const wm = 300;
    ctx.drawImage(logoImg, 435 - wm / 2, 300 - wm / 2, wm, wm);
    ctx.restore();
  }

  ctx.direction = 'rtl';

  // ---------- الترويسة: العنوان + الجهة + الشعار ----------
  if (logoImg) {
    ctx.save();
    ctx.globalCompositeOperation = 'multiply';
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    const ls = 76;
    ctx.drawImage(logoImg, R - ls + 12, 54 - ls / 2, ls, ls);
    ctx.restore();
  }
  ctx.textAlign = 'right';
  ctx.fillStyle = MAROON;
  ctx.font = '800 42px Tajawal, sans-serif';
  ctx.fillText(isAckDoc_ ? 'إقرار' : ('إشعار ' + opts.type), 744, 58);
  ctx.fillStyle = T.subColor;
  ctx.font = T.subSize + 'px Tajawal, sans-serif';
  ctx.fillText('جمعية فرقان لتحفيظ القرآن الكريم  |  وحدة المقاصف', 744, 96);

  ctx.fillStyle = MAROON;
  ctx.fillRect(L, 108, R - L, 3);

  // ---------- اليوم + التاريخ ----------
  const hijri = opts.date ? toHijriNumericStr(opts.date) : '';
  const greg = opts.date ? toGregorianArabicStr(opts.date) : '';
  const dateVal_ = hijri + (greg ? (' (' + greg + ')') : '');

  if (isAckDoc_) {
    // «إقرار عدم الرغبة في المكافأة»: نص الإقرار ثم الاسم والتاريخ والتوقيع فقط
    ctx.textAlign = 'center';
    ctx.fillStyle = DARK;
    ctx.font = '23px Tajawal, sans-serif';
    const ackCenterName_ = String(opts.center || '').trim();
    const ackCenterPhrase_ = /^مركز\s/.test(ackCenterName_) ? ackCenterName_ : ('مركز ' + (ackCenterName_ || '.......'));
    const ackLine_ = 'أقرّ أنا متعاونة مقصف ' + ackCenterPhrase_ + ' بعدم رغبتي في الحصول على مكافأة المقصف';
    wrapText_(ctx, ackLine_, W / 2, 160, W - 220, 38);

    drawNoticeRow_(ctx, R, L, 250, 'الاسم:', opts.senderName || '');
    drawNoticeRow_(ctx, R, L, 312, 'التاريخ:', dateVal_);

    drawNoticeSigBox_(ctx, sigImg, W / 2, 'التوقيع:', true);
  } else {
    drawNoticeRow_(ctx, R, 640, 150, 'اليوم:', opts.day || '');
    drawNoticeRow_(ctx, 610, L, 150, 'التاريخ:', dateVal_);

    // ---------- المبلغ (خانة مفصولة: عنوان + رقم) ----------
    if (showAmount_) {
      const bx = L, by = 168, bh = 46, lw = 84, vw = 167;   // الإجمالي 251 بعرض
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(bx, by, lw + vw, bh);
      ctx.fillStyle = MAROON;
      ctx.fillRect(bx + vw, by, lw, bh);
      ctx.strokeStyle = MAROON;
      ctx.lineWidth = 2;
      ctx.strokeRect(bx + 1, by + 1, lw + vw - 2, bh - 2);
      ctx.textAlign = 'center';
      ctx.fillStyle = '#ffffff';
      ctx.font = 'bold 17px Tajawal, sans-serif';
      ctx.fillText('المبلغ', bx + vw + lw / 2, by + 29);
      ctx.fillStyle = MAROON;
      ctx.font = 'bold 27px Tajawal, sans-serif';
      ctx.fillText(toArabicAmountStr(opts.amount), bx + vw / 2, by + 33);
    }

    // سطر: استلمنا من مركز / سلّمنا مركز
    const verb = opts.type === 'تسليم' ? 'سلّمنا مركز' : 'استلمنا من مركز';
    drawNoticeRow_(ctx, R, showAmount_ ? 344 : L, 206, verb + ':', opts.center || '');

    if (opts.declined) {
      drawNoticeRow_(ctx, R, L, 262, 'وذلك:', 'المتعاونة لا ترغب في مكافأة المقصف');
    } else {
      drawNoticeRow_(ctx, R, L, 262, 'مبلغ وقدره:', amountToArabicWords(opts.amount) + ' نقداً', { valueSize: 18 });
      // opts.reason: نص بيان مخصص يلغي البيان الافتراضي (لأنواع الإشعارات الفرعية)
      const reasonLine = opts.reason
        ? opts.reason
        : (opts.type === 'تسليم'
          ? 'مكافأة لمتعاونة المقصف'
          : 'قيمة مبيعات المقصف ' + monthsPhrase(opts.months) +
            ' للفصل الدراسي ' + (opts.term || '.......') + ' لعام ' + (opts.year || '.......'));
      drawNoticeRow_(ctx, R, L, 318, 'وذلك:', reasonLine, { valueSize: 18 });
    }
  }

  // ---------- التواقيع ----------
  if (!isAckDoc_) {
    // opts.centerLabel: عنوان خانة المركز (الافتراضي «المسلّمة»؛ في إشعار التسليم «المستلمة»)
    const centerCaption_ = (opts.centerLabel || 'المسلّمة') + (opts.senderName ? (': ' + opts.senderName) : '');
    if (twoSigs_) {
      drawNoticeSigBox_(ctx, sigImg, 685, centerCaption_, false);
      drawNoticeSigBox_(ctx, adminImg, 239, (opts.adminLabel || 'المستلمة') + (opts.receiverName ? (': ' + opts.receiverName) : ''), false);
    } else {
      drawNoticeSigBox_(ctx, sigImg, W / 2, centerCaption_, true);
    }
  }

  // ---------- التذييل ----------
  ctx.textAlign = 'center';
  ctx.fillStyle = T.footColor;
  ctx.font = '15px Tajawal, sans-serif';
  ctx.fillText(isAckDoc_ ? 'تم إنشاء هذا الإقرار آلياً عبر نظام وحدة المقاصف'
                         : 'تم إنشاء هذا الإشعار آلياً عبر نظام وحدة المقاصف', W / 2, 540);

  return canvas.toDataURL('image/png');
}

/* سطر بيانات بأسلوب الإشعار الجديد: التسمية (غامقة) على اليمين، القيمة (عنابي) بجانبها،
   وخط سفلي عنابي خفيف يمتد من rx إلى leftX. القيمة الطويلة يصغر خطها تلقائياً. */
function noticeTheme_() {
  /* ألوان وأحجام خط الإشعار (الخيار أ: قيم بالأسود الدافئ وعناوين عنابية، خط أكبر، خطوط أخف) */
  return Object.assign({ bg: '#ffffff', labelColor: '#8B1A2E', labelSize: 21, valueColor: '#2b2321', valueSize: 22,
    longBump: -2, valueWeight: '500', lineColor: 'rgba(139,26,46,0.35)', subColor: '#4f4944', subSize: 15,
    wmAlpha: 0.06, footColor: '#6f6862' }, (typeof window !== 'undefined' && window.__T) || {});
}
function drawNoticeRow_(ctx, rx, leftX, baseY, label, value, o) {
  o = o || {};
  const T = noticeTheme_();
  ctx.save();
  ctx.direction = 'rtl';
  ctx.textAlign = 'right';
  ctx.fillStyle = T.labelColor;
  ctx.font = 'bold ' + T.labelSize + 'px Tajawal, sans-serif';
  ctx.fillText(label, rx, baseY - 10);
  const labelW = ctx.measureText(label).width;
  if (value) {
    let size = T.valueSize + (o.valueSize ? T.longBump : 0);
    const maxW = (rx - leftX) - labelW - 24;
    const fnt = function (z) { return (T.valueWeight ? T.valueWeight + ' ' : '') + z + 'px Tajawal, sans-serif'; };
    ctx.font = fnt(size);
    while (ctx.measureText(value).width > maxW && size > 11) { size -= 1; ctx.font = fnt(size); }
    ctx.fillStyle = T.valueColor;
    ctx.fillText(value, rx - labelW - 14, baseY - 10);
  }
  ctx.strokeStyle = T.lineColor;
  ctx.lineWidth = 1.6;
  ctx.beginPath();
  ctx.moveTo(leftX, baseY);
  ctx.lineTo(rx, baseY);
  ctx.stroke();
  ctx.restore();
}

/* خانة توقيع: صورة التوقيع فوق خط عنابي + اسم/تسمية تحته. cx = مركز الخانة. */
function drawNoticeSigBox_(ctx, img, cx, caption, single) {
  const lineW = single ? 300 : 330;
  const capY = 372, boxTop = 382, boxH = 96, lineY = 484;
  ctx.save();
  ctx.fillStyle = '#2b2321';
  drawSigCaption_(ctx, caption, cx, capY, lineW + 30);      // الاسم أولاً
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  drawSignatureFit_(ctx, img, cx, boxTop, 300, boxH);        // التوقيع تحت الاسم
  ctx.strokeStyle = 'rgba(139,26,46,0.75)';
  ctx.lineWidth = 1.8;
  ctx.beginPath();
  ctx.moveTo(cx - lineW / 2, lineY);
  ctx.lineTo(cx + lineW / 2, lineY);
  ctx.stroke();
  ctx.restore();
}

/* يرسم عنوان خانة التوقيع (مثل «المسلّمة: الاسم») متوسّطًا داخل عرض محدد بدون تداخل:
   1) يصغّر الخط من ١٨ إلى ١٤ حتى يتّسع بسطر واحد
   2) لو ما اتسع يلتف على سطرين (آخر سطر على الخط الأساسي والأول فوقه) مع تصغير إضافي إذا لزم */
function drawSigCaption_(ctx, text, cx, baseY, maxW) {
  ctx.save();
  ctx.textAlign = 'center';
  const fam = ' Tajawal, sans-serif';
  let size = 18;
  ctx.font = 'bold ' + size + 'px' + fam;
  while (ctx.measureText(text).width > maxW && size > 14) {
    size -= 1;
    ctx.font = 'bold ' + size + 'px' + fam;
  }
  if (ctx.measureText(text).width <= maxW) {
    ctx.fillText(text, cx, baseY);
    ctx.restore();
    return;
  }
  size = 16;
  let lines;
  for (;;) {
    ctx.font = 'bold ' + size + 'px' + fam;
    lines = [];
    let line = '';
    text.split(' ').forEach(function (w) {
      const t = line ? (line + ' ' + w) : w;
      if (ctx.measureText(t).width > maxW && line) { lines.push(line); line = w; } else { line = t; }
    });
    if (line) lines.push(line);
    if (lines.length <= 2 || size <= 11) break;
    size -= 1;
  }
  const lh = size + 4;
  lines.forEach(function (l, i) { ctx.fillText(l, cx, baseY - (lines.length - 1 - i) * lh); });
  ctx.restore();
}

/* تفاف نص طويل على أكثر من سطر داخل الكانفاس (لدعم جملة "قيمة مبيعات المقصف...") */
function wrapText_(ctx, text, x, y, maxWidth, lineHeight) {
  const words = text.split(' ');
  let line = '';
  const lines = [];
  words.forEach(function (word) {
    const test = line ? (line + ' ' + word) : word;
    if (ctx.measureText(test).width > maxWidth && line) {
      lines.push(line);
      line = word;
    } else {
      line = test;
    }
  });
  if (line) lines.push(line);
  lines.forEach(function (l, i) { ctx.fillText(l, x, y + i * lineHeight); });
  return lines.length;
}

/* يرسم "حقل" على شكل سند رسمي: تسمية + خط منقّط + القيمة فوق الخط،
   بنفس أسلوب سندات القبض المطبوعة (تسمية على اليمين، خط نقاط يمتلئ بالقيمة). */
function drawDottedField_(ctx, rx, y, width, label, value, opts) {
  opts = opts || {};
  const labelFont = opts.labelFont || 'bold 19px Tajawal, sans-serif';
  const valueFont = opts.valueFont || '17px Tajawal, sans-serif';
  const labelColor = opts.labelColor || '#8C1A2C';
  const valueColor = opts.valueColor || '#2b2321';
  const bg = opts.bg || '#FBF8F3';
  const leftEdge = rx - width;

  ctx.save();
  ctx.strokeStyle = '#c9bfae';
  ctx.lineWidth = 1.4;
  ctx.setLineDash([2, 4]);
  ctx.beginPath();
  ctx.moveTo(leftEdge, y);
  ctx.lineTo(rx, y);
  ctx.stroke();
  ctx.restore();

  ctx.textAlign = 'right';
  ctx.font = labelFont;
  const labelW = ctx.measureText(label).width;
  ctx.fillStyle = bg;
  ctx.fillRect(rx - labelW - 4, y - 20, labelW + 8, 26);
  ctx.fillStyle = labelColor;
  ctx.fillText(label, rx, y - 2);

  if (value) {
    const valueX = rx - labelW - 4;
    const maxValueWidth = width - labelW - 20;
    // نصغّر الخط تدريجياً لو النص أطول من المساحة المتاحة، عشان يبقى بسطر وحد
    // وما يتكسر أو يطلع خارج الخط المنقّط
    let fontSize = parseFloat(valueFont);
    const fontRest = valueFont.replace(/^[\d.]+px/, '').trim();
    ctx.font = valueFont;
    while (ctx.measureText(value).width > maxValueWidth && fontSize > 10) {
      fontSize -= 1;
      ctx.font = fontSize + 'px ' + fontRest;
    }
    const valueW = ctx.measureText(value).width;
    ctx.fillStyle = bg;
    ctx.fillRect(valueX - valueW - 6, y - 20, valueW + 10, 26);
    ctx.fillStyle = valueColor;
    ctx.fillText(value, valueX, y - 2);
  }
}

/* -------- لوحة توقيع بالإصبع/الفأرة -------- */
function initSignaturePad(canvasId) {
  const canvas = document.getElementById(canvasId);
  const rect = canvas.getBoundingClientRect();
  canvas.width = rect.width * 2;
  canvas.height = rect.height * 2;
  const ctx = canvas.getContext('2d');
  ctx.scale(2, 2);
  ctx.strokeStyle = '#2b2321';
  ctx.lineWidth = 2.4;
  ctx.lineCap = 'round';
  let drawing = false;

  function pos(e) {
    const r = canvas.getBoundingClientRect();
    const t = e.touches ? e.touches[0] : e;
    return { x: t.clientX - r.left, y: t.clientY - r.top };
  }
  function start(e) { drawing = true; const p = pos(e); ctx.beginPath(); ctx.moveTo(p.x, p.y); e.preventDefault(); }
  function move(e) { if (!drawing) return; const p = pos(e); ctx.lineTo(p.x, p.y); ctx.stroke(); e.preventDefault(); }
  function end() { drawing = false; }

  canvas.addEventListener('mousedown', start);
  canvas.addEventListener('mousemove', move);
  window.addEventListener('mouseup', end);
  canvas.addEventListener('touchstart', start, { passive: false });
  canvas.addEventListener('touchmove', move, { passive: false });
  canvas.addEventListener('touchend', end);

  return { clear: function () { ctx.clearRect(0, 0, canvas.width, canvas.height); } };
}

/* -------- معالجة صورة التوقيع (نفس أسلوب تقرير الزيارة) --------
   1) نقص المسافات الفاضية/البيضاء حوالين التوقيع، ونخلي الخلفية البيضاء شفافة
   2) نرسم التوقيع بنسبته الأصلية داخل صندوق ثابت بحجم صندوق التوقيع بالإشعار
   3) شريط "حجم التوقيع" يتحكم بحجمه داخل الصندوق (100% = أكبر حجم يسمح به الصندوق) */
const SIG_OUT_W_ = 900;   // نسبة 30:11 = نسبة صندوق التوقيع بصورة الإشعار (300×110)
const SIG_OUT_H_ = 330;

function trimToCanvas_(srcCanvas) {
  const w = srcCanvas.width, h = srcCanvas.height;
  if (!w || !h) return null;
  const work = document.createElement('canvas');
  work.width = w; work.height = h;
  const wctx = work.getContext('2d');
  wctx.drawImage(srcCanvas, 0, 0);
  const img = wctx.getImageData(0, 0, w, h);
  const d = img.data;
  let minX = w, minY = h, maxX = -1, maxY = -1;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      let a = d[i + 3];
      if (a > 0) {
        const m = Math.min(d[i], d[i + 1], d[i + 2]);
        if (m >= 235) a = 0;                            // ورق أبيض/فاتح -> شفاف
        else if (m > 200) a = Math.round(a * (235 - m) / 35); // حافة ناعمة
        d[i + 3] = a;
      }
      if (a > 12) {
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
  }
  if (maxX < 0) return null;                            // ما فيه توقيع فعلي
  wctx.putImageData(img, 0, 0);
  const pad = 3;
  minX = Math.max(0, minX - pad); minY = Math.max(0, minY - pad);
  maxX = Math.min(w - 1, maxX + pad); maxY = Math.min(h - 1, maxY + pad);
  const cw = maxX - minX + 1, ch = maxY - minY + 1;
  const out = document.createElement('canvas');
  out.width = cw; out.height = ch;
  out.getContext('2d').drawImage(work, minX, minY, cw, ch, 0, 0, cw, ch);
  return out;
}

function composeSignature_(trimmed, scale) {
  const out = document.createElement('canvas');
  out.width = SIG_OUT_W_; out.height = SIG_OUT_H_;
  const ctx = out.getContext('2d');
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  const padRatio = 0.05;
  const maxW = SIG_OUT_W_ * (1 - 2 * padRatio), maxH = SIG_OUT_H_ * (1 - 2 * padRatio);
  const k = Math.min(maxW / trimmed.width, maxH / trimmed.height) * (scale > 0 ? scale : 1);
  const dw = trimmed.width * k, dh = trimmed.height * k;
  ctx.drawImage(trimmed, (SIG_OUT_W_ - dw) / 2, (SIG_OUT_H_ - dh) / 2, dw, dh);
  return out.toDataURL('image/png');
}

/* يرسم صورة التوقيع داخل صندوق (cx = منتصف الصندوق أفقيًا، top = أعلاه) بنسبتها الأصلية */
function drawSignatureFit_(ctx, img, cx, top, boxW, boxH) {
  if (!img || !img.width || !img.height) return;
  const k = Math.min(boxW / img.width, boxH / img.height);
  const dw = img.width * k, dh = img.height * k;
  ctx.drawImage(img, cx - dw / 2, top + (boxH - dh) / 2, dw, dh);
}

/* -------- توقيع بخيارين: رسم بالإصبع أو رفع صورة جاهزة --------
   يتطلب وجود عنصرين بجانب الـ canvas بنفس الـ id: id_file (input file) و id_preview (img) و id_drawWrap و id_uploadWrap */
const _sigWidgets = {};

function setupSignatureWidget(id) {
  _sigWidgets[id] = { mode: 'draw', uploadDataUrl: null, uploadTrimmed: null, scale: 1, pad: initSignaturePad(id) };
  const w = _sigWidgets[id];

  function refreshUploadPreview() {
    const img = document.getElementById(id + '_preview');
    if (!img || !w.uploadTrimmed) return;
    w.uploadDataUrl = composeSignature_(w.uploadTrimmed, w.scale);
    img.src = w.uploadDataUrl;
    img.classList.remove('hidden');
  }

  const fileInput = document.getElementById(id + '_file');
  if (fileInput) {
    fileInput.addEventListener('change', function (e) {
      const file = e.target.files && e.target.files[0];
      if (!file) return;
      const reader = new FileReader();
      reader.onload = function (ev) {
        const src = new Image();
        src.onload = function () {
          try {
            const c = document.createElement('canvas');
            c.width = src.naturalWidth; c.height = src.naturalHeight;
            c.getContext('2d').drawImage(src, 0, 0);
            w.uploadTrimmed = trimToCanvas_(c) || c;
            refreshUploadPreview();
          } catch (err) {
            // لو صار خطأ بالمعالجة نستخدم الصورة كما هي
            w.uploadTrimmed = null;
            w.uploadDataUrl = ev.target.result;
            const img = document.getElementById(id + '_preview');
            if (img) { img.src = ev.target.result; img.classList.remove('hidden'); }
          }
        };
        src.src = ev.target.result;
      };
      reader.readAsDataURL(file);
    });
  }

  // شريط حجم التوقيع (يُضاف تلقائيًا تحت خيارات الرسم/الرفع)
  const uploadWrap = document.getElementById(id + '_uploadWrap');
  if (uploadWrap && !document.getElementById(id + '_sizeRow')) {
    const row = document.createElement('div');
    row.id = id + '_sizeRow';
    row.style.cssText = 'display:flex;align-items:center;gap:10px;margin:8px 0;';
    row.innerHTML = '<label style="margin:0;white-space:nowrap;">حجم التوقيع</label>' +
      '<input type="range" min="40" max="100" value="100" step="5" style="width:160px;" id="' + id + '_size">' +
      '<span id="' + id + '_sizeLabel" style="font-weight:700;color:var(--maroon,#8C1A2C);">100%</span>';
    uploadWrap.parentNode.insertBefore(row, uploadWrap.nextSibling);
    document.getElementById(id + '_size').addEventListener('input', function (ev) {
      w.scale = (Number(ev.target.value) || 100) / 100;
      document.getElementById(id + '_sizeLabel').textContent = ev.target.value + '%';
      refreshUploadPreview();
    });
  }
  return w;
}

function setSigMode(id, mode) {
  if (!_sigWidgets[id]) return;
  _sigWidgets[id].mode = mode;
  const drawWrap = document.getElementById(id + '_drawWrap');
  const uploadWrap = document.getElementById(id + '_uploadWrap');
  if (drawWrap) drawWrap.classList.toggle('hidden', mode !== 'draw');
  if (uploadWrap) uploadWrap.classList.toggle('hidden', mode !== 'upload');
  document.querySelectorAll('[data-sigtoggle="' + id + '"]').forEach(function (btn) {
    btn.classList.toggle('active', btn.getAttribute('data-mode') === mode);
  });
}

function clearSignatureWidget(id) {
  const w = _sigWidgets[id];
  if (!w) return;
  if (w.pad) w.pad.clear();
  w.uploadDataUrl = null;
  w.uploadTrimmed = null;
  const img = document.getElementById(id + '_preview');
  if (img) { img.src = ''; img.classList.add('hidden'); }
  const inp = document.getElementById(id + '_file');
  if (inp) inp.value = '';
}

function getSignatureDataUrl(id) {
  const w = _sigWidgets[id];
  const scale = w ? w.scale : 1;
  if (w && w.mode === 'upload') {
    if (w.uploadTrimmed) return composeSignature_(w.uploadTrimmed, scale);
    return w.uploadDataUrl || '';
  }
  const canvas = document.getElementById(id);
  if (!canvas) return '';
  try {
    const trimmed = trimToCanvas_(canvas);
    if (trimmed) return composeSignature_(trimmed, scale);
  } catch (e) { /* لو ما قدرنا نقص التوقيع نرجع الصورة كاملة */ }
  return canvas.toDataURL('image/png');
}

/* -------- شريط إجمالي مبالغ الإشعارات (استلام / تسليم) --------
   list: مصفوفة إشعارات (كل إشعار فيه 'النوع' و 'المبلغ') - يرجّع عنصر HTML جاهز أو null لو القائمة فاضية */
function noticeCountsInTotals_(n) {
  const st = String((n && n['الحالة']) || '').trim();
  return st === 'تم الاطلاع' || st === 'بانتظار توقيع المركز';
}
/* adminView: صفحات الإدارة والإشراف فقط — لا تُجمع «بانتظار الاطلاع». صفحات المراكز والمسؤولات تبقى كما كانت (تُحتسب كل الإشعارات) */
function buildNoticesTotalsBar_(list, adminView) {
  list = (list || []).filter(function (n) {
    /* «بانتظار توقيع المركز» تُحتسب مبالغها ضمن إجمالي الاستلام/التسليم */
    return String(n['النوع'] || '').trim() !== 'إقرار' &&
      String(n['لا ترغب'] || '').trim() !== 'نعم';   /* الإقرارات القديمة المحفوظة كإشعار تسليم لا تُحتسب مبالغ */
  });
  if (!list.length) return null;
  /* تُحتسب في الإجماليات: «تم الاطلاع»، و«بانتظار توقيع المركز» (الإدارة هي من أنشأتها فمبلغها مضمون).
     أما «بانتظار الاطلاع» (وقّع عليها المركز ولم تطّلع عليها الإدارة بعد) فلا تُجمع وتظهر كملاحظة فقط */
  const reviewed_ = adminView ? list.filter(function (n) { return noticeCountsInTotals_(n); }) : list.slice();
  const unreviewed_ = list.filter(function (n) { return reviewed_.indexOf(n) < 0; });
  const t = { 'استلام': { sum: 0, n: 0 }, 'تسليم': { sum: 0, n: 0 } };
  reviewed_.forEach(function (n) {
    const k = n['النوع'] === 'تسليم' ? 'تسليم' : 'استلام';
    t[k].sum += Number(n['المبلغ']) || 0;
    t[k].n += 1;
  });
  const parts = [];
  ['استلام', 'تسليم'].forEach(function (k) {
    if (t[k].n) parts.push('<span>إجمالي ' + k + ' (' + t[k].n + '): <b>' + t[k].sum.toFixed(2) + ' ريال</b></span>');
  });
  if (unreviewed_.length) {
    const pu_ = { 'استلام': { sum: 0, n: 0 }, 'تسليم': { sum: 0, n: 0 } };
    unreviewed_.forEach(function (n) {
      const k = n['النوع'] === 'تسليم' ? 'تسليم' : 'استلام';
      pu_[k].sum += Number(n['المبلغ']) || 0;
      pu_[k].n += 1;
    });
    const vals_ = [];
    ['استلام', 'تسليم'].forEach(function (k) { if (pu_[k].n) vals_.push(k + ': <b>' + pu_[k].sum.toFixed(2) + ' ريال</b>'); });
    parts.push('<span style="color:#8a7d76;">⏳ ' + unreviewed_.length + ' إشعار وقّع عليه المركز وبانتظار اطلاعكِ (' + vals_.join(' | ') + ') — لا يُحتسب في الإجمالي حتى الاطلاع</span>');
  }
  const bar = document.createElement('div');
  bar.className = 'notices-total-bar';
  bar.style.cssText = 'display:flex;gap:18px;flex-wrap:wrap;background:#f6efe2;border:1px solid #C2AA85;border-radius:10px;padding:10px 14px;margin:10px 0;color:#6e1523;font-size:0.92rem;';
  bar.innerHTML = parts.join('');
  return bar;
}


/* -------- تصدير إشعارات الاستلام/التسليم (الإدارة والإشراف) إلى Excel أو Google Sheet --------
   يصدّر الإشعارات المعروضة حالياً (حسب فلتر النوع والمركز والفصل): صف لكل إشعار،
   وتحتها إجمالي كل نوع (استلام / تسليم) ثم الإجمالي العام. */
function getAdminNoticeExportRows_(ignoreFilters) {
  const typeFilter = ignoreFilters ? '' : document.getElementById('noticeTypeFilter').value;
  const centerFilter = ignoreFilters ? '' : document.getElementById('noticeCenterFilter').value;
  const all = (allNoticesPending || []).concat(allNoticesDone || []).filter(function (n) {
    return (!typeFilter || n['النوع'] === typeFilter) &&
      (!centerFilter || String(n['اسم المركز']).trim() === centerFilter);
  });
  all.sort(function (a, b) {
    return String(a['اسم المركز']).localeCompare(String(b['اسم المركز']), 'ar') ||
      String(a['النوع']).localeCompare(String(b['النوع']), 'ar');
  });
  const rows = all.map(function (n) {
    const done = n['الحالة'] === 'تم الاطلاع';
    return [
      String(n['اسم المركز'] || '').trim(),
      n['النوع'] || '',
      Number(n['المبلغ']) || 0,
      n['يوم الإرسال'] || '',
      (typeof toHijriStr === 'function') ? toHijriStr(n['تاريخ الإرسال']) : n['تاريخ الإرسال'],
      done ? 'تم الاطلاع' : 'بانتظار الاطلاع'
    ];
  });
  return { rows: rows, typeFilter: typeFilter, centerFilter: centerFilter };
}

async function exportAdminNoticesExcel() {
  const info = getAdminNoticeExportRows_();
  if (!info.rows.length) { alert('لا توجد إشعارات لتصديرها'); return; }
  const H = ['المركز', 'النوع', 'المبلغ', 'اليوم', 'التاريخ', 'الحالة'];
  const rows = info.rows.map(function (r) {
    const o = {}; H.forEach(function (h, i) { o[h] = r[i]; }); return o;
  });
  function blankRow(label, amount) {
    const r = {};
    H.forEach(function (k) { r[k] = ''; });
    r['المركز'] = label;
    r['المبلغ'] = amount;
    return r;
  }
  const sums = { 'استلام': 0, 'تسليم': 0 };
  let grand = 0;
  rows.forEach(function (r) { if (r['الحالة'] === 'بانتظار الاطلاع') return;   /* «بانتظار الاطلاع» لا يُحتسب قبل الاطلاع */
    if (sums[r['النوع']] !== undefined) sums[r['النوع']] += r['المبلغ']; grand += r['المبلغ']; });
  const out = rows.slice();
  out.push(blankRow('', ''));
  const present = Object.keys(sums).filter(function (k) { return rows.some(function (r) { return r['النوع'] === k; }); });
  if (present.length > 1) present.forEach(function (k) { out.push(blankRow('إجمالي ' + k, sums[k])); });
  out.push(blankRow('إجمالي المبالغ', grand));
  try { await ensureXlsxLoaded_(); } catch (e) { alert('تعذر تحميل مكتبة التصدير، تأكدي من الاتصال بالإنترنت وحاولي مرة أخرى'); return; }
  const ws = XLSX.utils.json_to_sheet(out);
  const wb = XLSX.utils.book_new();
  wb.Workbook = { Views: [{ RTL: true }] };
  XLSX.utils.book_append_sheet(wb, ws, 'الإشعارات');
  XLSX.writeFile(wb, 'إشعارات-' + (info.centerFilter || 'كل-المراكز') + (info.typeFilter ? '-' + info.typeFilter : '') + '.xlsx');
}

async function exportAdminNoticesGoogleSheet(btn) {
  // الشيت واحد ثابت: يحتوي كل الإشعارات المحمّلة (بدون فلتر النوع/المركز) ويتحدّث بكل تصدير
  const info = getAdminNoticeExportRows_(true);
  if (!info.rows.length) { alert('لا توجد إشعارات لتصديرها'); return; }
  // نفتح تبويب فاضي فوراً (قبل الانتظار) عشان المتصفح ما يحجبه
  const win = window.open('', '_blank');
  const oldText = btn ? btn.textContent : '';
  if (btn) { btn.disabled = true; btn.textContent = 'جاري إنشاء الشيت...'; }
  try {
    const res = await callApi('exportNoticesToSheet', { rows: info.rows });
    if (!res || !res.ok) throw new Error((res && res.error) || 'تعذر إنشاء الشيت');
    if (win) win.location.href = res.url; else window.location.href = res.url;
  } catch (e) {
    if (win) win.close();
    alert('تعذر إنشاء Google Sheet: ' + e.message);
  } finally {
    if (btn) { btn.disabled = false; btn.textContent = oldText; }
  }
}


/* =====================================================================
   بيان الفواتير: أنواع القيود + حساب «المطلوب تسليمه»
   - فاتورة   : رأس مال + ربح (يُضاف الاثنان للتسليم)
   - مشتريات  : مبلغ اشتريتِ به (فطاير/قهوة/شاي) + ربح طلع منها → يُضاف الربح فقط
                (التكلفة خرجت من نفس المبالغ فما تُضاف مرة ثانية)
   - مصروفات  : أكياس/أكواب... مبلغ بدون ربح → يُخصم من الإجمالي
   المطلوب تسليمه = رأس المال + أرباح الفواتير + أرباح المشتريات − المصروفات
   (عمود «المبلغ الإجمالي» بالشيت هو المبلغ الأساسي لكل قيد، وما غيّرنا اسمه)
   ===================================================================== */
function invoiceEntryType_(inv) {
  const t = String((inv && inv['نوع القيد']) || '').trim();
  return (t === 'مشتريات' || t === 'مصروفات') ? t : 'فاتورة';
}

function invoiceRowParts_(inv) {
  const type = invoiceEntryType_(inv);
  let amount = Number(inv['المبلغ الإجمالي']) || 0;
  let profit = type === 'مصروفات' ? 0 : (Number(inv['الربح']) || 0);
  /* رجيع داخل الفاتورة: يُخصم من «المطلوب تسليمه» (الفواتير فقط) */
  const retCap = type === 'فاتورة' ? (Number(inv['رجيع رأس المال']) || 0) : 0;
  const retProfit = type === 'فاتورة' ? (Number(inv['رجيع الربح']) || 0) : 0;
  let effect;
  if (type === 'فاتورة') effect = amount + profit - retCap - retProfit;   // رأس المال والربح تظهر كما كُتبت، والرجيع المخصوم يطلع منهم
  else if (type === 'مشتريات') effect = profit;
  else effect = -amount;
  /* رجيع «للإثبات فقط»: يُوثَّق بقيمة رأس ماله لكن ما ينخصم (المبلغ المكتوب بالفاتورة أصلاً بدونه) */
  const retProof = type === 'فاتورة' ? (Number(inv['رجيع للإثبات']) || 0) : 0;
  return { type: type, amount: amount, profit: profit, effect: effect, retCap: retCap, retProfit: retProfit, retProof: retProof, retQty: String(inv['كمية الرجيع'] === undefined ? '' : inv['كمية الرجيع']).trim(),
           retType: String(inv['نوع الرجيع'] || '').trim() };
}

function htmlEscape_(x) {
  return String(x === undefined || x === null ? '' : x).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

/* أصناف الرجيع للفاتورة: من «تفاصيل الرجيع» (يمكن أكثر من صنف)، أو من الأعمدة القديمة (صنف واحد) */
function invoiceReturnItems_(inv) {
  if (invoiceEntryType_(inv) !== 'فاتورة') return [];
  try {
    const arr = JSON.parse(inv['تفاصيل الرجيع'] || '');
    if (Array.isArray(arr) && arr.length) {
      return arr.map(function (r) {
        return { desc: String(r.desc || ''), qty: String(r.qty || ''), cap: Number(r.cap) || 0, profit: Number(r.profit) || 0, proof: Number(r.proof) || 0 };
      });
    }
  } catch (e) {}
  const p = invoiceRowParts_(inv);
  if (p.retCap <= 0 && p.retProfit <= 0 && p.retProof <= 0) return [];
  return [{ desc: p.retType || 'بدون وصف', qty: p.retQty, cap: p.retCap, profit: p.retProfit, proof: p.retProof }];
}

function returnItemText_(it) {
  const val = it.proof > 0 ? it.proof : it.cap + it.profit;
  return (it.desc || 'بدون وصف') + (it.qty ? ' — الكمية: ' + it.qty : '') + ' — القيمة: ' + val.toFixed(2) + ' ريال' +
    (it.proof > 0 ? ' (إثبات فقط، غير مخصومة)' : ' (مخصومة: رأس المال ' + it.cap.toFixed(2) + ' / الربح ' + it.profit.toFixed(2) + ')');
}

/* عمود «المرتجعات» نصًّا (للتصدير والطباعة): كل صنف مفصول بـ ؛ */
function invoiceReturnText_(inv) {
  return invoiceReturnItems_(inv).map(returnItemText_).join(' ؛ ');
}

/* عمود «المرتجعات» داخل الجدول: كل صنف في سطر */
function invoiceReturnHtml_(inv) {
  return invoiceReturnItems_(inv).map(function (it) { return htmlEscape_(returnItemText_(it)); }).join('<br>');
}

/* ---- تظليل الفواتير المكررة: نفس رقم الفاتورة مكتوب أكثر من مرة لنفس المركز ---- */
function invoiceDupKey_(inv) {
  let n = String((inv && inv['رقم الفاتورة']) == null ? '' : inv['رقم الفاتورة']).trim();
  if (!n || n === '—') return '';
  n = n.replace(/[٠-٩]/g, function (d) { return String('٠١٢٣٤٥٦٧٨٩'.indexOf(d)); }).replace(/\s+/g, '').toLowerCase();
  return String(inv['اسم المركز'] || '').trim() + '|' + n;
}
function dupInvoiceNumbers_(invoices) {
  const cnt = {}, dups = {};
  (invoices || []).forEach(function (inv) { const k = invoiceDupKey_(inv); if (k) cnt[k] = (cnt[k] || 0) + 1; });
  Object.keys(cnt).forEach(function (k) { if (cnt[k] > 1) dups[k] = true; });
  return dups;
}
function isDupInvoice_(dups, inv) { const k = invoiceDupKey_(inv); return !!(k && dups && dups[k]); }

/* قائمة المرتجعات الموحّدة: رجيع بيان الفواتير + المرتجعات المسجّلة سابقًا (بنفس مفاتيح شيت «المرتجعات») */
function mergeInvoiceReturnsRows_(oldRows, invoices) {
  const out = [];
  const dups_ = dupInvoiceNumbers_(invoices);
  (invoices || []).forEach(function (inv) {
    invoiceReturnItems_(inv).forEach(function (it) {
      const val = it.proof > 0 ? it.proof : it.cap + it.profit;
      out.push({
        'اسم المركز': inv['اسم المركز'] || '', 'اليوم': inv['اليوم'] || '', 'التاريخ': inv['التاريخ'] || '',
        'وصف الصنف': it.desc || 'بدون وصف', 'الكمية': it.qty || '', 'القيمة': val,
        'ملاحظات': 'من بيان الفواتير' + (inv['رقم الفاتورة'] ? ' — فاتورة ' + inv['رقم الفاتورة'] : ''),
        _dup: isDupInvoice_(dups_, inv),
        _inv: inv
      });
    });
  });
  (oldRows || []).forEach(function (r) { out.push(r); });
  out.sort(function (a, b) { return String(b['التاريخ'] || '').localeCompare(String(a['التاريخ'] || '')); });
  return out;
}

/* الملاحظات كما كتبتها المسؤولة (الرجيع صار له عمود مستقل: المرتجعات) */
function invoiceNotesText_(inv) {
  const n = String((inv && inv['ملاحظات']) || '');
  const tag = (inv && String(inv['سجّلتها الإدارة'] || '').trim() === 'نعم') ? 'تم تسجيلها من قبل الإدارة' : '';
  return tag ? (n ? n + ' — ' + tag : tag) : n;
}

function invoiceSummary_(list) {
  const s = { invoiceCapital: 0, invoiceProfit: 0, purchasesProfit: 0, purchasesCost: 0, expenses: 0, deliverable: 0, returns: 0, proofReturns: 0 };
  (list || []).forEach(function (inv) {
    const p = invoiceRowParts_(inv);
    if (p.type === 'فاتورة') { s.invoiceCapital += p.amount; s.invoiceProfit += p.profit; s.returns += p.retCap + p.retProfit; s.proofReturns += p.retProof; }
    else if (p.type === 'مشتريات') { s.purchasesCost += p.amount; s.purchasesProfit += p.profit; }
    else { s.expenses += p.amount; }
  });
  s.deliverable = s.invoiceCapital + s.invoiceProfit + s.purchasesProfit - s.expenses - s.returns;
  Object.keys(s).forEach(function (k) { s[k] = Math.round(s[k] * 100) / 100; });
  return s;
}

/* سطر «أرباح المشتريات» يظهر فقط للمركز المفعّل له المشتريات (purchasesLineOn_) أو لو فيه قيود مشتريات فعلاً */
let purchasesLineOn_ = false;
let expensesLineOn_ = false;   /* نفس الفكرة لسطر «المصروفات» */

function invoiceSummaryLines_(s) {
  const lines = [
    ['رأس المال', s.invoiceCapital],
    ['الأرباح (+)', s.invoiceProfit]
  ];
  if (purchasesLineOn_ || s.purchasesCost > 0 || s.purchasesProfit !== 0) lines.push(['أرباح المشتريات (+)', s.purchasesProfit]);
  if (expensesLineOn_ || s.expenses > 0) lines.push(['المصروفات (−)', s.expenses]);
  if (s.returns > 0) lines.push(['المرتجعات (−)', s.returns]);
  lines.push(['المطلوب تسليمه', s.deliverable]);
  return lines;
}

function invoiceSummaryHtml_(s, receiptNotices, deliveryNotices) {
  const lines = invoiceSummaryLines_(s);
  let h = '<div style="margin-top:14px;padding:12px 14px;border:1px solid var(--gold,#C2AA85);border-radius:10px;background:var(--cream,#FBF8F3);">';
  lines.forEach(function (l, i) {
    const last = i === lines.length - 1;
    h += '<div style="display:flex;justify-content:space-between;gap:12px;padding:5px 0;' +
      (last ? 'margin-top:6px;border-top:2px solid var(--gold,#C2AA85);font-weight:800;font-size:1.05rem;color:var(--maroon,#8C1A2C);' : '') +
      '"><span>' + l[0] + '</span><span dir="ltr">' + l[1].toFixed(2) + ' ريال</span></div>';
  });
  /* احتساب المبلغ المطلوب توثيقه في إشعار الاستلام = المطلوب تسليمه − إشعارات الاستلام السابقة (بدون خصم المكافآت والرسوم) */
  const deliverable = Number(s.deliverable || 0);
  /* إشعار الاستلام يُخصم من المطلوب تسليمه بمجرد أن توقّعه المديرة وتُرسله (بانتظار الاطلاع أو تم الاطلاع)،
     بغض النظر عن اطلاع الإدارة، لأنها سلّمت المبلغ فعلاً ولتعرف الصافي المتبقي. يبقى إشعار الإدارة «بانتظار توقيع المركز» خارج الخصم */
  const allReceipts_ = (receiptNotices || []).filter(function (n) { return String((n && n['النوع']) || '').trim() === 'استلام'; });
  /* أي إشعار سجّلته الإدارة يُحسب دائمًا (اطّلعت عليه أو لا، وُقّع أو لا) لأن مبلغه موثّق من الإدارة */
  const countedReceipts_ = allReceipts_.filter(function (n) { const st = String((n && n['الحالة']) || '').trim(); return st === 'تم الاطلاع' || st === 'بانتظار الاطلاع' || String((n && n['سجّل بواسطة']) || '').trim() === 'الإدارة'; });
  const unreviewedReceipts_ = countedReceipts_.filter(function (n) { return String((n && n['الحالة']) || '').trim() === 'بانتظار الاطلاع'; });
  const unreviewedSum = unreviewedReceipts_.reduce(function (sum, n) { return sum + (Number(n['المبلغ']) || 0); }, 0);
  const receiptSum = countedReceipts_.reduce(function (sum, n) { return sum + (Number(n['المبلغ']) || 0); }, 0);
  const deliverySum = (deliveryNotices || []).filter(function (n) { return String((n && n['النوع']) || '').trim() === 'تسليم'; })
    .reduce(function (sum, n) { return sum + (Number(n['المبلغ']) || 0); }, 0);
  const amountToDocument = deliverable - receiptSum;   // المبلغ المطلوب توثيقه في إشعار الاستلام (بدون خصم المكافآت والرسوم)
  const netRemaining = amountToDocument - deliverySum; // صافي المبلغ المتبقي للتسليم (بعد خصم المكافآت والرسوم)
  /* توضيح رمادي يظهر فقط لو ما في إشعارات استلام سابقة */
  if (receiptSum === 0 && !unreviewedReceipts_.length) {
    h += '<div style="font-size:0.8rem;color:#8a7d76;margin-top:6px;">هذا المبلغ (المطلوب تسليمه) هو نفسه المبلغ اللي يُكتب في إشعار «الاستلام»</div>';
  }
  /* لو تساوى إشعارات الاستلام السابقة مع المبلغ المستحق، ما يショー شيء للتوثيق */
  const overDelivered_ = Math.round((receiptSum - deliverable) * 100) / 100;   // الزيادة: المبلغ المسلَّم − قيمة الفواتير
  if (overDelivered_ >= 1) {   /* فرق أقل من ريال = تقريب في كتابة المبلغ، لا يُعدّ زيادة */
    h += '<div style="font-size:0.8rem;color:#8a7d76;margin-top:6px;">المبلغ المستحق وفق الفواتير: <b>' + deliverable.toFixed(2) + ' ريال</b></div>';
    h += '<div style="font-size:0.8rem;color:#8a7d76;margin-top:6px;">إشعارات الاستلام المسجّلة: <b>' + receiptSum.toFixed(2) + ' ريال</b></div>';
    h += '<div style="font-size:0.9rem;color:#b8321f;font-weight:800;margin-top:6px;border-top:1px solid #C2AA85;padding-top:6px;">⚠ المبلغ المسلَّم أعلى من قيمة الفواتير، والفرق: <b dir="ltr">' + overDelivered_.toFixed(2) + ' ريال</b></div>';
    if (unreviewedReceipts_.length) {
      h += '<div style="font-size:0.8rem;color:#b8321f;font-weight:700;margin-top:6px;">⏳ من إشعارات الاستلام ما هو بانتظار اطلاع الإدارة (' + unreviewedSum.toFixed(2) + ' ريال) وهو محسوب في المبلغ المسلَّم.</div>';
    }
  } else if (amountToDocument < 1) {   /* المتبقي أقل من ريال يُعدّ مكتملًا (التقريب في كتابة المبلغ) */
    h += '<div style="font-size:0.9rem;color:#1f6b40;font-weight:800;margin-top:6px;border-top:1px solid #C2AA85;padding-top:6px;">✔ تم التسليم بالكامل — لا يوجد مبلغ متبقي.' + (amountToDocument > 0 ? ' <span style="font-weight:400;font-size:0.8rem;color:#8a7d76;">(فرق التقريب ' + amountToDocument.toFixed(2) + ' ريال)</span>' : '') + '</div>';
  } else {
    h += '<div style="font-size:0.8rem;color:#8a7d76;margin-top:6px;">المبلغ المستحق وفق الفواتير: <b>' + deliverable.toFixed(2) + ' ريال</b></div>';
    if (receiptSum > 0) {
      h += '<div style="font-size:0.8rem;color:#8a7d76;margin-top:6px;">− إشعارات الاستلام السابقة: <b>' + receiptSum.toFixed(2) + ' ريال</b></div>';
    }
    h += '<div style="font-size:0.9rem;color:var(--maroon);font-weight:800;margin-top:6px;border-top:1px solid #C2AA85;padding-top:6px;">المبلغ المطلوب توثيقه في إشعار الاستلام: <b>' + amountToDocument.toFixed(2) + ' ريال</b></div>';
    if (unreviewedReceipts_.length) {
      h += '<div style="font-size:0.8rem;color:#b8321f;font-weight:700;margin-top:6px;">⏳ من إشعارات الاستلام السابقة ما هو بانتظار اطلاع الإدارة (' + unreviewedSum.toFixed(2) + ' ريال) وهو محسوب في الخصم.</div>';
    }
    if (deliverySum > 0) {
      h += '<div style="font-size:0.8rem;color:#8a7d76;margin-top:6px;">− إشعارات التسليم (مكافأة / رسوم حفل): <b>' + deliverySum.toFixed(2) + ' ريال</b></div>';
      if (netRemaining > 0) h += '<div style="font-size:0.9rem;color:var(--maroon);font-weight:800;margin-top:6px;">صافي المبلغ المتبقي للتسليم: <b>' + netRemaining.toFixed(2) + ' ريال</b></div>';
    }
  }
  if (s.proofReturns > 0) {
    h += '<div style="font-size:0.8rem;color:#8a7d76;margin-top:6px;">يوجد رجيع للإثبات فقط بقيمة ' + s.proofReturns.toFixed(2) + ' ريال (غير مخصوم من المطلوب تسليمه).</div>';
  }
  if (s.purchasesCost > 0) {
    h += '<div style="font-size:0.8rem;color:#8a7d76;margin-top:6px;">تكلفة المشتريات (' + s.purchasesCost.toFixed(2) +
      ' ريال) ما تُضاف للإجمالي لأنها خرجت من نفس المبالغ؛ يُضاف ربحها فقط.</div>';
  }
  return h + '</div>';
}

/* تضيف صفوف الخلاصة لآخر جدول التصدير/الطباعة (asText=true للطباعة) */
function appendInvoiceSummaryRows_(rows, s, labelKey, valueKey, asText) {
  if (!rows.length) return rows;
  invoiceSummaryLines_(s).forEach(function (l) {
    const o = {};
    Object.keys(rows[0]).forEach(function (k) { o[k] = ''; });
    o[labelKey] = l[0];
    o[valueKey] = asText ? '<span dir="ltr">' + l[1].toFixed(2) + '</span>' : l[1];
    rows.push(o);
  });
  return rows;
}


/* ------------------- مكتبات الـPDF (html2pdf + html-to-image): تحميل متأخر -------------------
   كانت الصفحتين (المديرات والإدارة) تحمّلان ~1 ميقا من هالمكتبات قبل ما يشتغل أي كود بالصفحة، فتتأخر
   شاشة الدخول وكل شي بعدها. الحين الصفحة تضبط window.PDF_LIBS_ENABLED = true وتتحمّل المكتبات بالخلفية
   بعد اكتمال الصفحة، أو لحظة أول ضغطة على زر PDF لو سبقت التحميل. الصفحات اللي ما تضبط العلم
   (مثل صفحة المسؤولات) سلوكها ما تغيّر. */
const PDF_LIB_URLS_ = {
  pdf: 'https://cdnjs.cloudflare.com/ajax/libs/html2pdf.js/0.10.1/html2pdf.bundle.min.js',
  img: 'https://cdn.jsdelivr.net/npm/html-to-image@1.11.11/dist/html-to-image.js'
};
let _pdfLibsPromise_ = null;

function _loadScriptOnce_(src) {
  return new Promise(function (resolve, reject) {
    const el = document.createElement('script');
    el.src = src;
    el.async = true;
    el.onload = function () { resolve(); };
    el.onerror = function () { el.remove(); reject(new Error('script load failed: ' + src)); };
    document.head.appendChild(el);
  });
}

function ensurePdfLibs_() {
  if (typeof html2pdf !== 'undefined' || !window.PDF_LIBS_ENABLED) return Promise.resolve();
  if (!_pdfLibsPromise_) {
    _pdfLibsPromise_ = Promise.all([
      _loadScriptOnce_(PDF_LIB_URLS_.pdf),
      _loadScriptOnce_(PDF_LIB_URLS_.img).catch(function () { /* اختيارية: نرجع لـ html2canvas لو فشلت */ })
    ]).then(function () {}).catch(function (e) { _pdfLibsPromise_ = null; throw e; });
  }
  return _pdfLibsPromise_;
}

if (window.PDF_LIBS_ENABLED) {
  window.addEventListener('load', function () {
    setTimeout(function () { ensurePdfLibs_().catch(function () {}); }, 1500);
  });
}


/* ------------------- تسريع الاستجابة -------------------
   1) إبقاء خادم Apps Script مستيقظاً: الطلب الأول بعد فترة خمول يتأخر عدة ثوانٍ (بدء بارد)،
      لذلك نرسل طلب ping خفيفاً عند فتح الصفحة (أثناء كتابة المستخدمة لكلمة المرور)،
      ثم كل 4 دقائق ما دامت الصفحة ظاهرة.
   2) جلب مسبق: بعد الدخول نطلب بيانات الشاشات الأكثر استخداماً في الخلفية، فتُفتح الأيقونات من الذاكرة فوراً. */
(function () {
  function ping_() {
    try {
      if (document.visibilityState === 'hidden') return;
      fetch(API_URL, { method: 'POST', body: JSON.stringify({ action: 'ping' }), keepalive: true }).catch(function () {});
    } catch (e) {}
  }
  if (typeof window !== 'undefined') {
    ping_();
    setInterval(ping_, 4 * 60 * 1000);
    document.addEventListener('visibilitychange', function () {
      if (document.visibilityState === 'visible') ping_();
    });
  }
})();

function prefetchForCenter_(center) {
  if (!center) return;
  setTimeout(function () {
    ['getTermsList', 'getPriceItems'].forEach(function (a) { callApi(a, {}).catch(function () {}); });
    ['getSales', 'getInvoices', 'getReturns'].forEach(function (a) {
      callApi(a, { center: center, term: 'current' }).catch(function () {});
    });
  }, 400);
}

/* بيانات المسؤولة الشخصية كما تُعرض بالاستمارة (PDF/Excel/لوحة الإدارة): تأتي من «البيانات الشخصية» وتُحفظ لقطةً مع التقييم.
   تدعم التقييمات القديمة (محل الميلاد/المؤهل في القرآن). تُرجع {rows: [[ [التسمية, القيمة] x3 ]...], exp: نص الخبرات} */
function evalPersonalRows_(d) {
  d = d || {};
  const ad = function (v) { return toArabicDigits(v === undefined || v === null ? '' : v); };
  let birth = '';
  if (d.birth) {
    birth = toHijriStr(d.birth);
    try { birth += ' (' + new Intl.DateTimeFormat('ar-SA-u-ca-gregory', { day: 'numeric', month: 'numeric', year: 'numeric' }).format(new Date(d.birth + 'T00:00:00')) + ' م)'; } catch (e) {}
  }
  return { rows: [
    [['الاسم', d.name], ['رقم الجوال', ad(d.phone)], ['مقدار الحفظ في القرآن الكريم', ad(d.juz)]],
    [['الحالة الاجتماعية', d.marital], ['تاريخ الميلاد', birth], ['مكان الميلاد', d.birthplace]],
    [['المؤهل في القرآن', d.quranQual], ['المؤهل العلمي', d.eduQual], ['التخصص', d.major || '']],
    [['سنوات الخبرة كمسؤولة مقصف', ad(d.experience)], ['تاريخ التقييم', ad(d.evalDate)]]
  ], exp: d.expText || '' };
}

/* ======================= تقييم مسؤولة المقصف =======================
   البنود والدرجات المستحقة (نفس الاستمارة الورقية)، وتُستخدم بصفحة المراكز ولوحة الإدارة وملف الـPDF.
   ملاحظة: هذه الاستمارة لا تظهر في صفحة المسؤولات إطلاقاً. */
const EVAL_DIR_ITEMS = [
  ['الالتزام بالحجاب الشرعي واللباس المحتشم', 2],
  ['ملاءمة الشخصية للعمل', 7],
  ['حسن التعامل مع الآخرين', 6],
  ['المحافظة على المواعيد وقلة الغياب', 10],
  ['تفعيل السجلات والبيانات الخاصة بالمقصف إلكترونياً', 5],
  ['متابعة صلاحية البضائع المباعة', 5],
  ['المحافظة على نظافة المقصف وما به من عهد', 5],
  ['تنفيذ ما يُسند إليها من مهام ضمن الاختصاص', 5],
  ['القيام بأعمال البيع وما يتعلق به بكفاءة وفاعلية', 5]
];
/* بنود رئيسة وحدة المقاصف: بند «تفعيل السجلات والبيانات الخاصة بالمقصف إلكترونياً» (١٣ درجة) بند واحد غير مقسَّم،
   وتُؤخذ درجته تلقائياً من مجموع «درجات المسؤولات» للفصل نفسه (لوحة الإدارة) */
const EVAL_HEAD_ITEMS = [
  ['المحافظة على نظافة المقصف', 5],
  ['حضور الاجتماعات والدورات التدريبية', 10],
  ['سرعة جرد الفواتير بدقة', 10],
  ['السعي لتطوير أداء المقصف وابتكار حلول للتحديات', 2],
  ['حسن التعامل مع الآخرين', 5],
  ['تفعيل السجلات والبيانات الخاصة بالمقصف إلكترونياً', 13],
  ['المحافظة على الواردات المالية وتسليمها دورياً', 5]
];
/* رقم البند المرتبط بدرجات المسؤولات داخل EVAL_HEAD_ITEMS */
const EVAL_HEAD_LINKED_INDEX = 5;
/* الصيغة المقسَّمة إلى ستة بنود فرعية (استُخدمت لفترة قصيرة) للتقييمات المحفوظة بها */
const EVAL_HEAD_ITEMS_SPLIT = [
  ['المحافظة على نظافة المقصف', 5],
  ['حضور الاجتماعات والدورات التدريبية', 10],
  ['سرعة جرد الفواتير بدقة', 10],
  ['السعي لتطوير أداء المقصف وابتكار حلول للتحديات', 2],
  ['حسن التعامل مع الآخرين', 5],
  ['تفعيل السجلات إلكترونياً: تسجيل الفواتير', 3],
  ['تفعيل السجلات إلكترونياً: توثيق إشعار الاستلام', 2],
  ['تفعيل السجلات إلكترونياً: الاطلاع على التعهد والالتزام به', 1.5],
  ['تفعيل السجلات إلكترونياً: الاطلاع على المهام', 1.5],
  ['تفعيل السجلات إلكترونياً: تسجيل المبيعات اليومية', 3],
  ['تفعيل السجلات إلكترونياً: الالتزام بتنفيذ التوجيهات والتنبيهات خلال الوقت المحدد', 2],
  ['المحافظة على الواردات المالية وتسليمها دورياً', 5]
];
function evalHeadItemsOf_(scores) {
  return (scores && scores.length === EVAL_HEAD_ITEMS_SPLIT.length) ? EVAL_HEAD_ITEMS_SPLIT : EVAL_HEAD_ITEMS;
}
function evalHeadDone_(scores) {
  return !!scores && (scores.length === EVAL_HEAD_ITEMS.length || scores.length === EVAL_HEAD_ITEMS_SPLIT.length);
}
/* تحويل الدرجات المحفوظة بالصيغة المقسَّمة إلى الصيغة الحالية (تُجمع البنود الفرعية الستة في بند واحد) */
function evalHeadExpand_(scores) {
  if (scores && scores.length === EVAL_HEAD_ITEMS_SPLIT.length) {
    const sub = scores.slice(5, 11);
    const blank = sub.every(function (v) { return v === '' || v === null || v === undefined; });
    return scores.slice(0, 5).concat([blank ? '' : evalSum_(sub)], [scores[11]]);
  }
  return scores || [];
}
const EVAL_QURAN_QUALS = ['مجازة', 'خاتمة', 'حافظة', 'دورات حفظ', 'خريجة دبلوم عالي إعداد المعلمات',
  'خريجة دبلوم متوسط لتأهيل المعلمات', 'خريجة تأهيل معلمات', 'خريجة دورة تأهيل منتهي بالتوظيف'];

function evalSum_(arr) {
  return Math.round((arr || []).reduce(function (s, v) { return s + (Number(v) || 0); }, 0) * 100) / 100;
}

function evalNum_(v) {
  return (v === '' || v === null || v === undefined) ? '' : toArabicDigits(v);
}

const EV_DOC_CSS_ =
  '.ev-doc{width:794px;background:#fff;color:#1f1a19;font-family:"Tajawal",sans-serif;direction:rtl;}' +
  '.ev-doc *{letter-spacing:normal !important;box-sizing:border-box;}' +
  '.ev-lh{width:100%;height:auto;display:block;margin:0;border:0;}' +
  '.ev-body{--z:1;padding:calc(6px * var(--z)) 28px calc(16px * var(--z));font-size:calc(14px * var(--z));}' +
  '.ev-title{font-family:"Amiri",serif;color:#8C1A2C;text-align:center;font-size:calc(25px * var(--z));margin:calc(2px * var(--z)) 0 calc(8px * var(--z));}' +
  '.ev-tbl{width:100%;border-collapse:collapse;margin-bottom:calc(8px * var(--z));}' +
  '.ev-tbl td,.ev-tbl th{border:1px solid #3a3230;padding:calc(5px * var(--z)) 7px;vertical-align:middle;}' +
  '.ev-tbl th{background:#8C1A2C;color:#fff;font-weight:800;text-align:center;}' +
  '.ev-k{background:#f4efe9;font-weight:800;white-space:nowrap;}' +
  '.ev-v{font-weight:700;color:#8C1A2C;}' +
  '.ev-side{background:#f4efe9;font-weight:800;text-align:center;width:13%;}' +
  '.ev-c{text-align:center;font-weight:800;}' +
  '.ev-got{text-align:center;font-weight:800;color:#8C1A2C;font-size:1.08em;}' +
  '.ev-sum td{background:#efe6dc;font-weight:800;}' +
  '.ev-grand td{background:#8C1A2C;color:#fff;font-weight:800;font-size:1.06em;}' +
  '.ev-txt{min-height:calc(46px * var(--z));white-space:pre-wrap;font-weight:600;line-height:1.7;}' +
  '.ev-sigs{display:grid;grid-template-columns:1fr 1fr;gap:20px;margin-top:calc(10px * var(--z));font-weight:800;break-inside:avoid;}' +
  '.ev-sigcol{display:flex;flex-direction:column;align-items:center;gap:2px;text-align:center;}' +
  '.ev-sigcol img{max-width:150px;max-height:calc(70px * var(--z));object-fit:contain;}' +
  '.ev-sigcol .ev-nm{color:#8C1A2C;}';

function evalEsc_(t) {
  return String(t == null ? '' : t).replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; });
}

/* ev: كما يرجع من الخادم (center, masoula, period, term, year, data, directorName, headName, status)
   sigs: { directorSig, headSig } */
function buildMasoulaEvalHTML(ev, sigs) {
  const d = ev.data || {};
  const s = sigs || {};
  const lh = (typeof FURQAN_LETTERHEAD_URL !== 'undefined') ? FURQAN_LETTERHEAD_URL : '';
  const dir = d.dirScores || [];
  const head = d.headScores || [];
  const hasHead = evalHeadDone_(head);
  const HI = hasHead ? evalHeadItemsOf_(head) : EVAL_HEAD_ITEMS;
  const dirMax = evalSum_(EVAL_DIR_ITEMS.map(function (x) { return x[1]; }));
  const headMax = evalSum_(HI.map(function (x) { return x[1]; }));
  const kv = function (k, v, span) { return '<td class="ev-k">' + k + '</td><td class="ev-v"' + (span ? ' colspan="' + span + '"' : '') + '>' + evalEsc_(v || '') + '</td>'; };

  let h = '<div class="ev-doc">';
  if (lh) h += '<img class="ev-lh" src="' + lh + '" width="1600" height="281" alt="كليشة جمعية فرقان">';
  h += '<div class="ev-body"><h1 class="ev-title">استمارة تقييم مسؤولة المقصف</h1>';

  h += '<table class="ev-tbl"><tr>' + kv('اسم المركز', ev.center || d.center) + kv('الفترة', d.period) + '</tr>' +
    '<tr>' + kv('الفصل الدراسي', d.term) + kv('العام', d.year ? toArabicDigits(d.year) : '') + '</tr></table>';

  const pr = evalPersonalRows_(d);
  h += '<table class="ev-tbl"><tr><th colspan="6">المعلومات الشخصية</th></tr>' +
    pr.rows.map(function (r) { return '<tr>' + r.map(function (x, i) { return kv(x[0], x[1], r.length === 2 && i === 1 ? 3 : 0); }).join('') + '</tr>'; }).join('') +
    (pr.exp ? '<tr>' + kv('الخبرات السابقة', pr.exp, 5) + '</tr>' : '') + '</table>';

  h += '<table class="ev-tbl"><tr><th colspan="2">البيان</th><th style="width:14%">الدرجة المستحقة</th><th style="width:14%">الدرجة المكتسبة</th></tr>';
  EVAL_DIR_ITEMS.forEach(function (it, i) {
    h += '<tr>' + (i === 0 ? '<td class="ev-side" rowspan="' + EVAL_DIR_ITEMS.length + '">بنود خاصة بمديرة المركز</td>' : '') +
      '<td>' + it[0] + '</td><td class="ev-c">' + toArabicDigits(it[1]) + '</td><td class="ev-got">' + evalNum_(dir[i]) + '</td></tr>';
  });
  h += '<tr class="ev-sum"><td colspan="2">المجموع</td><td class="ev-c">' + toArabicDigits(dirMax) + '</td><td class="ev-got">' + (dir.length ? toArabicDigits(evalSum_(dir)) : '') + '</td></tr>';
  HI.forEach(function (it, i) {
    h += '<tr>' + (i === 0 ? '<td class="ev-side" rowspan="' + HI.length + '">بنود خاصة برئيسة وحدة المقاصف</td>' : '') +
      '<td>' + it[0] + '</td><td class="ev-c">' + toArabicDigits(it[1]) + '</td><td class="ev-got">' + (hasHead ? evalNum_(head[i]) : '') + '</td></tr>';
  });
  h += '<tr class="ev-sum"><td colspan="2">المجموع</td><td class="ev-c">' + toArabicDigits(headMax) + '</td><td class="ev-got">' + (hasHead ? toArabicDigits(evalSum_(head)) : '') + '</td></tr>';
  h += '<tr class="ev-grand"><td colspan="2">المجموع الكلي</td><td class="ev-c">' + toArabicDigits(dirMax + headMax) + '</td><td class="ev-c">' +
    (hasHead && dir.length ? toArabicDigits(evalSum_(dir) + evalSum_(head)) : '') + '</td></tr></table>';

  h += '<table class="ev-tbl"><tr><td class="ev-k" style="width:18%">الإيجابيات</td><td><div class="ev-txt">' + evalEsc_(d.positives || '') + '</div></td></tr>' +
    '<tr><td class="ev-k">نقاط تحتاج إلى تحسين</td><td><div class="ev-txt">' + evalEsc_(d.improvements || '') + '</div></td></tr></table>';

  h += '<div class="ev-sigs">' +
    '<div class="ev-sigcol"><span>رئيسة وحدة المقاصف</span><span class="ev-nm">' + evalEsc_(ev.headName || '') + '</span>' +
      '<span>التوقيع:</span>' + (s.headSig ? '<img src="' + s.headSig + '" alt="توقيع الرئيسة">' : '') + '</div>' +
    '<div class="ev-sigcol"><span>مديرة المركز</span><span class="ev-nm">' + evalEsc_(ev.directorName || '') + '</span>' +
      '<span>التوقيع:</span>' + (s.directorSig ? '<img src="' + s.directorSig + '" alt="توقيع المديرة">' : '') + '</div>' +
    '</div>';
  h += '</div></div>';
  return h;
}

/* تصغير المحتوى (بدون الكليشة) ليكفي صفحة A4 طولية واحدة */
function fitMasoulaEvalToPage_(root) {
  const body = root.querySelector('.ev-body');
  const img = root.querySelector('.ev-lh');
  if (!body) return;
  const pageH = 1123 - 6;
  const lhH = img ? img.offsetHeight : 0;
  let z = 1;
  body.style.setProperty('--z', '1');
  for (let i = 0; i < 40 && z > 0.6 && (lhH + body.offsetHeight) > pageH; i++) {
    z = Math.max(0.6, z - 0.02);
    body.style.setProperty('--z', String(z));
  }
}

function masoulaEvalFileName_(ev) {
  return ('تقييم مسؤولة المقصف - ' + ((ev.data && ev.data.name) || ev.masoula || '') + ' - ' + evalCenterBase_(ev.center) + (evalPeriodOf_(ev) ? ' - ' + evalPeriodOf_(ev) : '') + '.pdf').replace(/[\\/:*?"<>|]+/g, '-');
}

async function masoulaEvalPdfBlob_(ev, sigs) {
  window.PDF_LIBS_ENABLED = true;
  if (typeof html2pdf === 'undefined') { try { await ensurePdfLibs_(); } catch (e) {} }
  if (typeof html2pdf === 'undefined') throw new Error('nolib');
  const fileName = masoulaEvalFileName_(ev);
  const pdfOpts = {
    margin: 0, filename: fileName, image: { type: 'jpeg', quality: 0.98 },
    html2canvas: { scale: 2, useCORS: true, scrollX: 0, scrollY: 0, windowWidth: 794 },
    jsPDF: { unit: 'mm', format: 'a4', orientation: 'portrait' },
    pagebreak: { mode: ['css', 'legacy'] }
  };
  const tmp = document.createElement('div');
  tmp.style.cssText = 'position:fixed;left:-20000px;top:0;width:794px;background:#fff;pointer-events:none;direction:rtl;';
  tmp.innerHTML = '<style>' + EV_DOC_CSS_ + '</style>' + buildMasoulaEvalHTML(ev, sigs);
  document.body.appendChild(tmp);
  try {
    const el = tmp.querySelector('.ev-doc');
    await Promise.all(Array.from(tmp.querySelectorAll('img')).map(function (im) {
      return im.complete ? Promise.resolve() : new Promise(function (res) { im.onload = im.onerror = res; });
    }));
    fitMasoulaEvalToPage_(el);
    if (typeof htmlToImage !== 'undefined') {
      try {
        const imgOpts = { pixelRatio: 2, backgroundColor: '#ffffff', width: 794, style: { width: '794px', margin: '0' },
          imagePlaceholder: 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7' };
        const fontCss = await vrFontEmbedCss_();
        if (fontCss) imgOpts.fontEmbedCSS = fontCss;
        const canvas = await htmlToImage.toCanvas(el, imgOpts);
        return await html2pdf().set(pdfOpts).from(canvas, 'canvas').outputPdf('blob');
      } catch (e) { console.warn('html-to-image failed, falling back to html2canvas', e); }
    }
    return await html2pdf().set(pdfOpts).from(el).outputPdf('blob');
  } finally {
    tmp.remove();
  }
}

/* mode: 'print' فتح للعرض والطباعة، 'save' حفظ بالجهاز، 'share' مشاركة (واتساب وغيره) */
async function masoulaEvalPdf(ev, sigs, mode, btn) {
  if (mode === 'print') mode = 'save';   // لا طباعة: تنزيل PDF مباشر
  let win = null;
  if (mode === 'print') {
    win = window.open('', '_blank');
    if (!win) { alert('يُرجى السماح بالنوافذ المنبثقة (Popups) لهذا الموقع لكي تتمكّني من عرض الاستمارة'); return; }
    try { win.document.write('<!DOCTYPE html><html dir="rtl"><head><meta charset="UTF-8"><title>جارِ التجهيز</title></head><body style="font-family:sans-serif;text-align:center;padding-top:80px;">جارِ تجهيز الاستمارة...</body></html>'); } catch (e) {}
  }
  if (btn) setBtnBusy(btn, true, 'جارِ التجهيز...');
  try {
    const blob = await masoulaEvalPdfBlob_(ev, sigs);
    const fileName = masoulaEvalFileName_(ev);
    if (mode === 'print') { win.location.href = URL.createObjectURL(blob); return; }
    if (mode === 'share') {
      const file = new File([blob], fileName, { type: 'application/pdf' });
      if (navigator.canShare && navigator.canShare({ files: [file] })) {
        try { await navigator.share({ files: [file], title: 'تقييم مسؤولة المقصف', text: 'استمارة تقييم مسؤولة المقصف - ' + (ev.center || '') }); }
        catch (e) { if (!e || e.name !== 'AbortError') throw e; }
        return;
      }
      alert('جهازك لا يدعم المشاركة المباشرة من المتصفح، سيُحفظ الملف بدلاً من ذلك ثم أرفقيه يدوياً.');
    }
    vrDownloadBlob_(blob, fileName);
  } catch (e) {
    if (win) { try { win.close(); } catch (e2) {} }
    alert(e && e.message === 'nolib' ? 'تعذّر تحميل أداة إنشاء PDF، تأكدي من الاتصال بالإنترنت وحاولي مرة أخرى.' : 'حدث خطأ أثناء إنشاء ملف PDF، حاولي مرة أخرى.');
  } finally {
    if (btn) setBtnBusy(btn, false);
  }
}

/* تصغير صورة التوقيع قبل الحفظ (حد خلية الشيت ٥٠ ألف حرف) */
function evalShrinkSig_(dataUrl) {
  return new Promise(function (resolve) {
    const img = new Image();
    img.onload = function () {
      let w = img.naturalWidth, h = img.naturalHeight;
      if (w > 420) { h = Math.round(h * 420 / w); w = 420; }
      const c = document.createElement('canvas');
      c.width = w; c.height = h;
      c.getContext('2d').drawImage(img, 0, 0, w, h);
      let out = c.toDataURL('image/png');
      if (out.length > 40000) {
        const ctx = c.getContext('2d');
        ctx.globalCompositeOperation = 'destination-over';
        ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, w, h);
        out = c.toDataURL('image/jpeg', 0.8);
      }
      resolve(out.length > 44000 ? '' : out);
    };
    img.onerror = function () { resolve(dataUrl.length > 44000 ? '' : dataUrl); };
    img.src = dataUrl;
  });
}

/* هل في توقيع فعلي داخل أداة التوقيع؟ */
function evalSigFilled_(id) {
  const w = _sigWidgets[id];
  if (!w) return false;
  if (w.mode === 'upload') return !!(w.uploadTrimmed || w.uploadDataUrl);
  const c = document.getElementById(id);
  return !!(c && trimToCanvas_(c));
}

/* جدول إدخال درجات (يُستخدم بصفحة المراكز لبنود المديرة، وبالإدارة لبنود الرئيسة) */
function evalScoresTableHtml_(items, prefix, values, readOnly) {
  let h = '<table class="log-table ev-input-tbl"><thead><tr><th>البند</th><th>المستحقة</th><th>المكتسبة</th></tr></thead><tbody>';
  items.forEach(function (it, i) {
    const v = values && values[i] !== undefined ? values[i] : '';
    h += '<tr><td style="text-align:right;">' + it[0] + '</td><td>' + toArabicDigits(it[1]) + '</td><td>' +
      (readOnly ? '<b style="color:var(--maroon);">' + evalNum_(v) + '</b>'
        : '<input type="text" inputmode="decimal" class="ev-score" id="' + prefix + i + '" data-max="' + it[1] + '" value="' + evalEsc_(v) + '" style="width:70px;text-align:center;margin:0;">') +
      '</td></tr>';
  });
  h += '</tbody></table>';
  return h;
}

/* قراءة الدرجات من الحقول مع التحقق. يرجّع {ok, scores, error} */
function evalReadScores_(items, prefix) {
  const scores = [];
  for (let i = 0; i < items.length; i++) {
    const el = document.getElementById(prefix + i);
    const raw = String(el ? el.value : '').replace(/[٠-٩]/g, function (c) { return String(c.charCodeAt(0) - 0x0660); }).replace('٫', '.').trim();
    if (raw === '') return { ok: false, error: 'أكملي درجة البند: ' + items[i][0], el: el };
    const n = Number(raw);
    if (isNaN(n) || n < 0 || n > items[i][1]) return { ok: false, error: 'درجة «' + items[i][0] + '» يجب أن تكون بين ٠ و' + toArabicDigits(items[i][1]), el: el };
    scores.push(n);
  }
  return { ok: true, scores: scores };
}

/* تحديث المجموع أثناء الكتابة */
function evalLiveTotal_(items, prefix, outId) {
  let t = 0;
  for (let i = 0; i < items.length; i++) {
    const el = document.getElementById(prefix + i);
    const n = Number(String(el ? el.value : '').replace(/[٠-٩]/g, function (c) { return String(c.charCodeAt(0) - 0x0660); }).replace('٫', '.'));
    const bad = el && el.value.trim() !== '' && (isNaN(n) || n < 0 || n > items[i][1]);
    if (el) el.style.borderColor = bad ? '#c0392b' : '';
    if (!isNaN(n) && !bad) t += n;
  }
  const out = document.getElementById(outId);
  if (out) out.textContent = toArabicDigits(Math.round(t * 100) / 100) + ' / ' + toArabicDigits(evalSum_(items.map(function (x) { return x[1]; })));
}

/* ======== Excel منسّق لتقييم مسؤولة المقصف (مكتبة ExcelJS: ألوان وحدود ودمج خلايا واتجاه يمين لليسار) ======== */
let _excelJsPromise_ = null;
function ensureExcelJs_() {
  if (typeof ExcelJS !== 'undefined') return Promise.resolve();
  if (!_excelJsPromise_) {
    _excelJsPromise_ = _loadScriptOnce_('https://cdn.jsdelivr.net/npm/exceljs@4.4.0/dist/exceljs.min.js')
      .catch(function (e) { _excelJsPromise_ = null; throw e; });
  }
  return _excelJsPromise_;
}

const XL_MAROON_ = 'FF8C1A2C';
const XL_CREAM_ = 'FFF4EFE9';
const XL_SUM_ = 'FFEFE6DC';
const XL_BORDER_ = { top: { style: 'thin', color: { argb: 'FF7A6E6B' } }, left: { style: 'thin', color: { argb: 'FF7A6E6B' } },
  bottom: { style: 'thin', color: { argb: 'FF7A6E6B' } }, right: { style: 'thin', color: { argb: 'FF7A6E6B' } } };

function xlStyle_(cell, o) {
  o = o || {};
  cell.font = { name: 'Arial', size: o.size || 12, bold: !!o.bold, color: { argb: o.color || 'FF1F1A19' } };
  cell.alignment = { horizontal: o.h || 'right', vertical: o.v || 'middle', wrapText: true, readingOrder: 'rtl' };
  if (o.fill) cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: o.fill } };
  if (o.border !== false) cell.border = XL_BORDER_;
}

async function xlDownload_(wb, fileName) {
  const buf = await wb.xlsx.writeBuffer();
  vrDownloadBlob_(new Blob([buf], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }), fileName);
}

/* إضافة الكليشة الحمراء أعلى ورقة Excel (تُحمَّل صورة الكليشة من الموقع نفسه). ترجع رقم أول صف فارغ بعدها. */
async function xlLetterhead_(wb, ws, widthPx) {
  const url = (typeof FURQAN_LETTERHEAD_URL !== 'undefined') ? FURQAN_LETTERHEAD_URL : '';
  if (!url) return 1;
  try {
    const res = await fetch(url);
    if (!res.ok) return 1;
    const buf = await res.arrayBuffer();
    const id = wb.addImage({ buffer: buf, extension: /\.png(\?|$)/i.test(url) ? 'png' : 'jpeg' });
    const h = Math.round(widthPx * 281 / 1600);
    ws.addImage(id, { tl: { col: 0, row: 0 }, ext: { width: widthPx, height: h } });
    const rows = Math.ceil(h / 20);
    for (let i = 1; i <= rows; i++) ws.getRow(i).height = 15;
    return rows + 1;
  } catch (e) { return 1; }
}

function xlNum_(v) {
  if (v === '' || v === null || v === undefined) return '';
  const n = Number(v);
  return isNaN(n) ? v : n;
}

/* اسم المركز بدون لاحقة الفترة («- الفترة الصباحية» / «المسائية»...) والفترة تُعرض في بندها المستقل */
function evalCenterBase_(name) {
  let n = String(name == null ? '' : name);
  const P = '(?:و)?\\s*(?:الفترة|فترة)?\\s*(?:و)?(?:ال)?(?:صباحي|مسائي|عصري)[ةه]?';
  // أي ذكر للفترة في أي موضع: «- الفترة الصباحية» / «- والمسائية» / «(مسائي)» / «الصباحية» ...
  n = n.replace(new RegExp('[(（]\\s*' + P + '\\s*[)）]', 'g'), ' ')
       .replace(new RegExp('(^|[\\s\\-–—])' + P + '(?=$|[\\s\\-–—])', 'g'), ' ')
       .replace(/(^|[\s\-–—])(?:الفترة|فترة)(?=$|[\s\-–—])/g, ' ');
  return n.replace(/\s*[-–—]\s*[-–—]\s*/g, ' - ').replace(/^[\s\-–—]+|[\s\-–—]+$/g, '').replace(/\s+/g, ' ').trim();
}
function evalPeriodOf_(ev) {
  const d = (ev && ev.data) || {};
  const given = String(d.period || ev.period || '').trim();
  if (given) return given;
  const n = String((ev && (ev.center || d.center)) || '');
  if (/مسائ|عصر/.test(n) && /صباح/.test(n)) return 'صباحية ومسائية';
  if (/مسائ|عصر/.test(n)) return 'مسائية';
  if (/صباح/.test(n)) return 'صباحية';
  return '';
}

/* حفظ تقييم واحد كملف Excel بنفس تصميم استمارة PDF: الكليشة، الجداول، المجاميع، التواقيع.
   sigs (اختياري): { headSig, directorSig } صور التواقيع لتظهر أسفل الاستمارة */
async function exportMasoulaEvalExcel(ev, sigs) {
  try { await ensureExcelJs_(); } catch (e) { alert('تعذّر تحميل أداة Excel، تأكدي من الاتصال بالإنترنت وحاولي مرة أخرى'); return; }
  const d = ev.data || {};
  const s = sigs || {};
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('التقييم', {
    views: [{ rightToLeft: true, showGridLines: false }],
    pageSetup: { paperSize: 9, orientation: 'portrait', fitToPage: true, fitToWidth: 1, fitToHeight: 1,
      margins: { left: 0.3, right: 0.3, top: 0.3, bottom: 0.3, header: 0.1, footer: 0.1 } }
  });
  ws.columns = [{ width: 17 }, { width: 20 }, { width: 17 }, { width: 20 }, { width: 17 }, { width: 20 }];
  let r = await xlLetterhead_(wb, ws, 840);
  const merge = function (row, c1, c2) { if (c2 > c1) ws.mergeCells(row, c1, row, c2); };
  const ad = function (v) { return (v === undefined || v === null || v === '') ? '' : toArabicDigits(String(v)); };

  // العنوان
  merge(r, 1, 6);
  ws.getCell(r, 1).value = 'استمارة تقييم مسؤولة المقصف';
  xlStyle_(ws.getCell(r, 1), { size: 18, bold: true, h: 'center', color: XL_MAROON_, border: false });
  ws.getRow(r).height = 38; r++;

  // اسم المركز | الفترة   ثم   الفصل الدراسي | العام  (كل قيمة مدموجة على عمودين، منسّقة ومتساوية)
  const pair = function (lbl1, val1, lbl2, val2) {
    [[1, lbl1, val1], [4, lbl2, val2]].forEach(function (x) {
      ws.getCell(r, x[0]).value = x[1];
      xlStyle_(ws.getCell(r, x[0]), { bold: true, fill: XL_CREAM_, h: 'center' });
      merge(r, x[0] + 1, x[0] + 2);
      ws.getCell(r, x[0] + 1).value = x[2] === undefined || x[2] === null ? '' : String(x[2]);
      xlStyle_(ws.getCell(r, x[0] + 1), { bold: true, color: XL_MAROON_, h: 'center' });
      ws.getCell(r, x[0] + 2).border = XL_BORDER_;
    });
    ws.getRow(r).height = 26; r++;
  };
  pair('اسم المركز', evalCenterBase_(ev.center || d.center), 'الفترة', evalPeriodOf_(ev));
  pair('الفصل الدراسي', d.term, 'العام', ad(d.year));
  r++;

  // المعلومات الشخصية (ثلاثة أزواج في كل صف مثل الاستمارة)
  merge(r, 1, 6);
  ws.getCell(r, 1).value = 'المعلومات الشخصية';
  xlStyle_(ws.getCell(r, 1), { bold: true, h: 'center', color: 'FFFFFFFF', fill: XL_MAROON_, size: 13 });
  ws.getRow(r).height = 24; r++;
  const trio = function (a, b, c) {
    [[1, a], [3, b], [5, c]].forEach(function (x) {
      ws.getCell(r, x[0]).value = x[1][0];
      xlStyle_(ws.getCell(r, x[0]), { bold: true, fill: XL_CREAM_, wrap: true });
      ws.getCell(r, x[0] + 1).value = x[1][1] === undefined || x[1][1] === null ? '' : String(x[1][1]);
      xlStyle_(ws.getCell(r, x[0] + 1), { bold: true, color: XL_MAROON_, h: 'center', wrap: true });
    });
    ws.getRow(r).height = 34; r++;
  };
  const pr = evalPersonalRows_(d);
  pr.rows.forEach(function (row) { trio(row[0], row[1], row[2] || ['', '']); });
  if (pr.exp) {
    ws.getCell(r, 1).value = 'الخبرات السابقة'; xlStyle_(ws.getCell(r, 1), { bold: true, fill: XL_CREAM_, wrap: true });
    merge(r, 2, 6); ws.getCell(r, 2).value = pr.exp; xlStyle_(ws.getCell(r, 2), { bold: true, color: XL_MAROON_, wrap: true });
    ws.getRow(r).height = Math.max(34, 18 * pr.exp.split('\n').length); r++;
  }
  r++;

  // جدول البنود: القسم | البيان (٣ أعمدة) | المستحقة | المكتسبة
  ws.getCell(r, 1).value = 'القسم';
  xlStyle_(ws.getCell(r, 1), { bold: true, h: 'center', color: 'FFFFFFFF', fill: XL_MAROON_ });
  merge(r, 2, 4);
  ws.getCell(r, 2).value = 'البيان';
  xlStyle_(ws.getCell(r, 2), { bold: true, h: 'center', color: 'FFFFFFFF', fill: XL_MAROON_ });
  [3, 4].forEach(function (k) { ws.getCell(r, k).border = XL_BORDER_; });
  ws.getCell(r, 5).value = 'الدرجة المستحقة'; xlStyle_(ws.getCell(r, 5), { bold: true, h: 'center', color: 'FFFFFFFF', fill: XL_MAROON_ });
  ws.getCell(r, 6).value = 'الدرجة المكتسبة'; xlStyle_(ws.getCell(r, 6), { bold: true, h: 'center', color: 'FFFFFFFF', fill: XL_MAROON_ });
  ws.getRow(r).height = 24; r++;

  const block = function (title, items, scores, show) {
    const start = r;
    items.forEach(function (it, i) {
      merge(r, 2, 4);
      ws.getCell(r, 2).value = it[0]; xlStyle_(ws.getCell(r, 2), { wrap: true });
      [3, 4].forEach(function (k) { ws.getCell(r, k).border = XL_BORDER_; });
      ws.getCell(r, 5).value = it[1]; xlStyle_(ws.getCell(r, 5), { h: 'center', bold: true });
      ws.getCell(r, 6).value = show ? xlNum_((scores || [])[i]) : ''; xlStyle_(ws.getCell(r, 6), { h: 'center', bold: true, color: XL_MAROON_ });
      ws.getRow(r).height = 22; r++;
    });
    ws.mergeCells(start, 1, r - 1, 1);
    ws.getCell(start, 1).value = title;
    xlStyle_(ws.getCell(start, 1), { bold: true, h: 'center', fill: XL_CREAM_, wrap: true });
    for (let k = start; k < r; k++) ws.getCell(k, 1).border = XL_BORDER_;
    merge(r, 1, 4);
    ws.getCell(r, 1).value = 'المجموع';
    xlStyle_(ws.getCell(r, 1), { bold: true, h: 'center', fill: XL_SUM_ });
    [2, 3, 4].forEach(function (k) { ws.getCell(r, k).border = XL_BORDER_; });
    ws.getCell(r, 5).value = { formula: 'SUM(E' + start + ':E' + (r - 1) + ')', result: evalSum_(items.map(function (x) { return x[1]; })) };
    xlStyle_(ws.getCell(r, 5), { bold: true, h: 'center', fill: XL_SUM_ });
    ws.getCell(r, 6).value = show ? { formula: 'SUM(F' + start + ':F' + (r - 1) + ')', result: evalSum_(scores) } : '';
    xlStyle_(ws.getCell(r, 6), { bold: true, h: 'center', fill: XL_SUM_, color: XL_MAROON_ });
    ws.getRow(r).height = 22;
    const sumRow = r; r++;
    return sumRow;
  };
  const dirShown = (d.dirScores || []).length === EVAL_DIR_ITEMS.length;
  const headShown = evalHeadDone_(d.headScores);
  const s1 = block('بنود خاصة بمديرة المركز', EVAL_DIR_ITEMS, d.dirScores, dirShown);
  const s2 = block('بنود خاصة برئيسة وحدة المقاصف', headShown ? evalHeadItemsOf_(d.headScores) : EVAL_HEAD_ITEMS, d.headScores, headShown);
  merge(r, 1, 4);
  ws.getCell(r, 1).value = 'المجموع الكلي';
  xlStyle_(ws.getCell(r, 1), { bold: true, size: 13, h: 'center', color: 'FFFFFFFF', fill: XL_MAROON_ });
  [2, 3, 4].forEach(function (k) { ws.getCell(r, k).border = XL_BORDER_; });
  ws.getCell(r, 5).value = { formula: 'E' + s1 + '+E' + s2, result: 100 };
  xlStyle_(ws.getCell(r, 5), { bold: true, size: 13, h: 'center', color: 'FFFFFFFF', fill: XL_MAROON_ });
  ws.getCell(r, 6).value = (dirShown && headShown) ? { formula: 'F' + s1 + '+F' + s2, result: evalSum_(d.dirScores) + evalSum_(d.headScores) } : '';
  xlStyle_(ws.getCell(r, 6), { bold: true, size: 13, h: 'center', color: 'FFFFFFFF', fill: XL_MAROON_ });
  ws.getRow(r).height = 26;
  r += 2;

  // الإيجابيات ونقاط التحسين
  const textRow = function (label, text) {
    ws.getCell(r, 1).value = label; xlStyle_(ws.getCell(r, 1), { bold: true, fill: XL_CREAM_, wrap: true });
    merge(r, 2, 6);
    ws.getCell(r, 2).value = text || ''; xlStyle_(ws.getCell(r, 2), { bold: true, wrap: true, v: 'top' });
    [3, 4, 5, 6].forEach(function (k) { ws.getCell(r, k).border = XL_BORDER_; });
    const lines = String(text || '').split('\n').length;
    ws.getRow(r).height = Math.max(48, Math.min(170, lines * 20 + Math.ceil(String(text || '').length / 80) * 16));
    r++;
  };
  textRow('الإيجابيات', d.positives);
  textRow('نقاط تحتاج إلى تحسين', d.improvements);
  r++;

  // التواقيع: اليمين رئيسة الوحدة، اليسار مديرة المركز (كما في الاستمارة)
  const addSig = function (dataUrl, col) {
    if (!dataUrl || typeof dataUrl !== 'string') return;
    try {
      const m = /^data:image\/(png|jpe?g|gif);base64,/i.exec(dataUrl);
      const ext = m ? (m[1].toLowerCase() === 'png' ? 'png' : (m[1].toLowerCase() === 'gif' ? 'gif' : 'jpeg')) : 'png';
      const id = wb.addImage({ base64: dataUrl, extension: ext });
      ws.addImage(id, { tl: { col: col, row: r - 1 + 0.1 }, ext: { width: 170, height: 70 } });
    } catch (e) {}
  };
  merge(r, 1, 3); ws.getCell(r, 1).value = 'رئيسة وحدة المقاصف';
  merge(r, 4, 6); ws.getCell(r, 4).value = 'مديرة المركز';
  xlStyle_(ws.getCell(r, 1), { bold: true, h: 'center', border: false });
  xlStyle_(ws.getCell(r, 4), { bold: true, h: 'center', border: false });
  ws.getRow(r).height = 22; r++;
  merge(r, 1, 3); ws.getCell(r, 1).value = ev.headName || '';
  merge(r, 4, 6); ws.getCell(r, 4).value = ev.directorName || '';
  xlStyle_(ws.getCell(r, 1), { bold: true, h: 'center', color: XL_MAROON_, border: false });
  xlStyle_(ws.getCell(r, 4), { bold: true, h: 'center', color: XL_MAROON_, border: false });
  ws.getRow(r).height = 22; r++;
  merge(r, 1, 3); ws.getCell(r, 1).value = 'التوقيع:';
  merge(r, 4, 6); ws.getCell(r, 4).value = 'التوقيع:';
  xlStyle_(ws.getCell(r, 1), { bold: true, h: 'center', border: false });
  xlStyle_(ws.getCell(r, 4), { bold: true, h: 'center', border: false });
  ws.getRow(r).height = 22; r++;
  ws.getRow(r).height = 62;
  addSig(s.headSig, 0.7);
  addSig(s.directorSig, 3.7);

  await xlDownload_(wb, masoulaEvalFileName_(ev).replace(/\.pdf$/, '.xlsx'));
}

/* ترتيب التقييمات: حسب اسم المركز ثم الفترة ثم اسم المسؤولة (لقراءة أسهل) */
function evalSortList_(list) {
  const key = function (e) { return [evalCenterBase_(e.center), evalPeriodOf_(e), e.masoula || '']; };
  return (list || []).slice().sort(function (a, b) {
    const x = key(a), y = key(b);
    for (let i = 0; i < 3; i++) { const c = String(x[i]).localeCompare(String(y[i]), 'ar'); if (c) return c; }
    return 0;
  });
}
function xlPx_(widths) { return Math.round(widths.reduce(function (s, w) { return s + w * 7 + 5; }, 0)); }

/* Excel تفصيلي: ثلاث أوراق مرتبة بعناوين أفقية واضحة (بنود المديرة / بنود الوحدة / الملاحظات) لكل مسؤولة صف */
async function exportMasoulaEvalsDetailExcel(list) {
  if (!list || !list.length) { alert('لا يوجد بيانات لتصديرها'); return; }
  try { await ensureExcelJs_(); } catch (e) { alert('تعذّر تحميل أداة Excel، تأكدي من الاتصال بالإنترنت وحاولي مرة أخرى'); return; }
  list = evalSortList_(list);
  const wb = new ExcelJS.Workbook();
  const baseH = ['م', 'المركز', 'الفترة', 'اسم المسؤولة', 'الفصل'];
  const baseW = [5, 28, 11, 24, 16];
  const baseVals = function (e, i) { return [i + 1, evalCenterBase_(e.center), evalPeriodOf_(e), e.masoula || '', (e.term || '') + (e.year ? ' ' + e.year : '')]; };

  // ينشئ ورقة: الكليشة + العنوان + الجدول. cols: [{h, w, get(e,d,done,hx), kind: 'text'|'num'|'sum'|'status'}]
  const sheet = async function (name, title, cols) {
    const ws = wb.addWorksheet(name, {
      views: [{ rightToLeft: true, showGridLines: false }],
      pageSetup: { paperSize: 9, orientation: 'landscape', fitToPage: true, fitToWidth: 1, fitToHeight: 0,
        margins: { left: 0.4, right: 0.4, top: 0.4, bottom: 0.5, header: 0.2, footer: 0.2 } }
    });
    const widths = baseW.concat(cols.map(function (c) { return c.w; }));
    ws.columns = widths.map(function (w) { return { width: w }; });
    const nCols = widths.length;
    let r = await xlLetterhead_(wb, ws, xlPx_(widths));
    ws.mergeCells(r, 1, r, nCols);
    ws.getCell(r, 1).value = title;
    xlStyle_(ws.getCell(r, 1), { size: 16, bold: true, h: 'center', color: 'FFFFFFFF', fill: XL_MAROON_ });
    ws.getRow(r).height = 30; r += 2;
    baseH.concat(cols.map(function (c) { return c.h; })).forEach(function (h, i) {
      const c = ws.getCell(r, i + 1); c.value = h;
      xlStyle_(c, { bold: true, h: 'center', color: 'FFFFFFFF', fill: XL_MAROON_, size: 11 });
    });
    ws.getRow(r).height = 62;
    const headRow = r; r++;
    list.forEach(function (e, idx) {
      const d = e.data || {};
      const done = evalHeadDone_(d.headScores);
      const hx = evalHeadExpand_(d.headScores);
      const vals = baseVals(e, idx).concat(cols.map(function (c) { return c.get(e, d, done, hx); }));
      let maxLen = 0;
      vals.forEach(function (v, i) {
        const c = ws.getCell(r, i + 1); c.value = v;
        const col = i < baseH.length ? { kind: (i === 1 || i === 3) ? 'text' : 'plain' } : cols[i - baseH.length];
        const k = col.kind;
        if (k === 'text') maxLen = Math.max(maxLen, String(v || '').length);
        xlStyle_(c, {
          size: 11, h: (k === 'text' && i >= baseH.length) ? 'right' : (i === 1 || i === 3 ? 'right' : 'center'),
          bold: k === 'sum' || i === 1 || i === 3, v: (k === 'text' && i >= baseH.length) ? 'top' : 'middle',
          color: k === 'sum' ? XL_MAROON_ : (k === 'status' ? (done ? 'FF1F8F4E' : XL_MAROON_) : undefined),
          fill: k === 'sum' ? XL_SUM_ : (idx % 2 ? 'FFFBF8F4' : undefined)
        });
      });
      const wide = cols.some(function (c) { return c.kind === 'text'; });
      ws.getRow(r).height = wide ? Math.max(30, Math.min(160, 18 * Math.ceil(maxLen / 55))) : 26;
      r++;
    });
    ws.views = [{ rightToLeft: true, showGridLines: false, state: 'frozen', xSplit: 0, ySplit: headRow }];
    ws.autoFilter = { from: { row: headRow, column: 1 }, to: { row: r - 1, column: nCols } };
    ws.pageSetup.printTitlesRow = headRow + ':' + headRow;
  };

  const dirCols = EVAL_DIR_ITEMS.map(function (it, i) {
    return { h: it[0] + '\n(' + toArabicDigits(it[1]) + ')', w: 15, kind: 'num', get: function (e, d) { return xlNum_((d.dirScores || [])[i]); } };
  }).concat([{ h: 'مجموع المديرة\n(٥٠)', w: 14, kind: 'sum', get: function (e) { return xlNum_(e.dirTotal); } }]);
  const headCols = EVAL_HEAD_ITEMS.map(function (it, i) {
    return { h: it[0] + '\n(' + toArabicDigits(it[1]) + ')', w: 16, kind: 'num', get: function (e, d, done, hx) { return done ? xlNum_(hx[i]) : ''; } };
  }).concat([
    { h: 'مجموع الوحدة\n(٥٠)', w: 14, kind: 'sum', get: function (e, d, done) { return done ? xlNum_(e.headTotal) : ''; } },
    { h: 'المجموع الكلي\n(١٠٠)', w: 14, kind: 'sum', get: function (e, d, done) { return done ? xlNum_(e.total) : ''; } },
    { h: 'الحالة', w: 22, kind: 'status', get: function (e, d, done) { return done ? 'معتمد' : 'بانتظار اعتماد الوحدة'; } }
  ]);
  const noteCols = [
    { h: 'الإيجابيات', w: 50, kind: 'text', get: function (e, d) { return d.positives || ''; } },
    { h: 'نقاط تحتاج إلى تحسين', w: 50, kind: 'text', get: function (e, d) { return d.improvements || ''; } }
  ];
  await sheet('بنود المديرة', 'تقييم مسؤولات المقاصف — بنود مديرة المركز', dirCols);
  await sheet('بنود الوحدة', 'تقييم مسؤولات المقاصف — بنود رئيسة الوحدة والنتيجة', headCols);
  await sheet('الملاحظات', 'تقييم مسؤولات المقاصف — الإيجابيات ونقاط التحسين', noteCols);
  await xlDownload_(wb, 'تقييم مسؤولات المقاصف (تفصيلي).xlsx');
}

/* ملف تقييم مختصر (Excel): جدول صغير بالمجاميع فقط + الكليشة الحمراء أعلى الورقة */
function evalCompactRows_(list) {
  return evalSortList_(list).map(function (e, i) {
    const d = e.data || {};
    const done = evalHeadDone_(d.headScores);
    return {
      n: i + 1, center: evalCenterBase_(e.center), period: evalPeriodOf_(e), masoula: e.masoula || '',
      term: (e.term || '') + (e.year ? ' ' + e.year : ''),
      dir: xlNum_(e.dirTotal), head: done ? xlNum_(e.headTotal) : '', total: done ? xlNum_(e.total) : '',
      status: done ? 'معتمد' : 'بانتظار اعتماد الوحدة', done: done
    };
  });
}

async function exportMasoulaEvalsListExcel(list) {
  if (!list || !list.length) { alert('لا يوجد بيانات لتصديرها'); return; }
  try { await ensureExcelJs_(); } catch (e) { alert('تعذّر تحميل أداة Excel، تأكدي من الاتصال بالإنترنت وحاولي مرة أخرى'); return; }
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('تقييم المسؤولات', {
    views: [{ rightToLeft: true, showGridLines: false }],
    pageSetup: { paperSize: 9, orientation: 'landscape', fitToPage: true, fitToWidth: 1, fitToHeight: 0,
      margins: { left: 0.4, right: 0.4, top: 0.4, bottom: 0.5, header: 0.2, footer: 0.2 } }
  });
  const widths = [5, 30, 11, 26, 16, 12, 12, 12, 22];
  ws.columns = widths.map(function (w) { return { width: w }; });
  const nCols = widths.length;
  let r = await xlLetterhead_(wb, ws, xlPx_(widths));
  ws.mergeCells(r, 1, r, nCols);
  ws.getCell(r, 1).value = 'تقييم مسؤولات المقاصف';
  xlStyle_(ws.getCell(r, 1), { size: 16, bold: true, h: 'center', color: 'FFFFFFFF', fill: XL_MAROON_ });
  ws.getRow(r).height = 30; r++;
  r++;

  const heads = ['م', 'المركز', 'الفترة', 'اسم المسؤولة', 'الفصل', 'المديرة (٥٠)', 'الوحدة (٥٠)', 'الكلي (١٠٠)', 'الحالة'];
  heads.forEach(function (h, i) {
    const c = ws.getCell(r, i + 1); c.value = h;
    xlStyle_(c, { bold: true, h: 'center', color: 'FFFFFFFF', fill: XL_MAROON_, size: 11 });
  });
  ws.getRow(r).height = 26;
  const headRow = r; r++;
  evalCompactRows_(list).forEach(function (x, idx) {
    const vals = [x.n, x.center, x.period, x.masoula, x.term, x.dir, x.head, x.total, x.status];
    vals.forEach(function (v, i) {
      const c = ws.getCell(r, i + 1); c.value = v;
      const isTot = i === 7;
      xlStyle_(c, {
        size: 11, h: (i === 1 || i === 3) ? 'right' : 'center', bold: i === 1 || i === 3 || i === 7,
        color: i === 7 ? XL_MAROON_ : (i === 8 ? (x.done ? 'FF1F8F4E' : XL_MAROON_) : undefined),
        fill: isTot ? XL_SUM_ : (idx % 2 ? 'FFFBF8F4' : undefined)
      });
    });
    ws.getRow(r).height = 24; r++;
  });
  ws.views = [{ rightToLeft: true, showGridLines: false, state: 'frozen', ySplit: headRow }];
  ws.autoFilter = { from: { row: headRow, column: 1 }, to: { row: r - 1, column: nCols } };
  ws.pageSetup.printTitlesRow = headRow + ':' + headRow;
  await xlDownload_(wb, 'تقييم مسؤولات المقاصف.xlsx');
}

/* طباعة / حفظ PDF لقائمة التقييمات بالكليشة الحمراء (جدول مختصر) */
function printMasoulaEvalsList(list) {
  if (!list || !list.length) { alert('لا يوجد بيانات للطباعة'); return; }
  const rows = evalCompactRows_(list).map(function (x) {
    return { n: toArabicDigits(x.n), center: x.center, period: x.period, masoula: x.masoula, term: x.term,
      dir: x.dir === '' ? '' : toArabicDigits(x.dir), head: x.head === '' ? '—' : toArabicDigits(x.head),
      total: x.total === '' ? '—' : toArabicDigits(x.total), status: x.status };
  });
  printReport('تقييم مسؤولات المقاصف', 'عدد التقييمات: ' + toArabicDigits(rows.length), [
    { key: 'n', label: 'م' }, { key: 'center', label: 'المركز' }, { key: 'period', label: 'الفترة' },
    { key: 'masoula', label: 'المسؤولة' }, { key: 'term', label: 'الفصل' },
    { key: 'dir', label: 'المديرة (٥٠)' }, { key: 'head', label: 'الوحدة (٥٠)' }, { key: 'total', label: 'الكلي (١٠٠)' },
    { key: 'status', label: 'الحالة' }
  ], rows);
}

/* ==================== إشعارات تنشئها الإدارة نيابةً عن المركز (توقيع المركز) ====================
   تظهر للمديرة/المسؤولة بحالة «بانتظار توقيع المركز»؛ تضغط «توقيع الإشعار» فتُملأ بيانات النموذج وتُقفل،
   وتوقّع فقط، ثم يُرسَل إلى الإدارة كأي إشعار عادي. */
const NOTICE_AWAIT_CENTER_ = 'بانتظار توقيع المركز';
let signingNoticeId_ = '';
let signingAdminSig_ = '';    // إشعار استلام أنشأته الإدارة: توقيع المستلمة (الإدارة) المحفوظ مسبقًا
let signingNoticeDate_ = '';   // تاريخ الإشعار الذي حدّدته الإدارة (يُرسم في صورة الإشعار بدل تاريخ اليوم)
let signingAdminName_ = '';   // إشعار تسليم أنشأته الإدارة: اسم المسلّمة (الإدارة) لعرضه في صورة المركز
let formNoticesCache_ = [];

/* إشعار التسليم (مكافأة / رسوم حفل): المركز هي «المستلمة» والإدارة هي «المسلّمة» — عكس إشعار الاستلام */
function noticeIsDelivery_(n) { return String((n && n['النوع']) || '').trim() === 'تسليم'; }
function noticeIsRecvFlag_(n) { return String((n && n['دور المركز']) || '').trim() === 'مستلمة'; }
/* اسم موقّعة المركز (يدعم الإشعارات القديمة التي كان اسمها في «اسم المسلّمة») */
function noticeCenterName_(n) {
  if (!noticeIsDelivery_(n)) return (n && n['اسم المسلّمة']) || '';
  return noticeIsRecvFlag_(n) ? (n['اسم المستلمة'] || '') : (n['اسم المسلّمة'] || '');
}
/* اسم الإدارة في إشعار التسليم (المسلّمة) — القديم كان في «اسم المستلمة» */
function noticeAdminName_(n) {
  if (!noticeIsDelivery_(n)) return (n && n['اسم المستلمة']) || '';
  return noticeIsRecvFlag_(n) ? (n['اسم المسلّمة'] || '') : (n['اسم المستلمة'] || '');
}
function applyNoticeNameLabel_(isDelivery) {
  const lb = document.getElementById('senderNameLabel');
  if (lb) lb.textContent = isDelivery ? 'اسم المستلمة' : 'اسم المسلّمة';
}

function noticeLabel_(type, reason) {
  if (type === 'إقرار') return 'إقرار عدم الرغبة في المكافأة';
  if (type === 'استلام') return 'إشعار استلام';
  if (reason) return 'إشعار تسليم ' + String(reason).replace(/^قيمة\s*/, '');
  return 'إشعار تسليم المكافأة';
}

function sigLooksBlank_(canvasId, dataUrl) {
  if (!dataUrl) return true;
  const c = document.getElementById(canvasId);
  if (!c || !c.width) return false;
  try {
    const b = document.createElement('canvas');
    b.width = c.width; b.height = c.height;
    return dataUrl === b.toDataURL('image/png');
  } catch (e) { return false; }
}

function startSignById_(id) {
  const n = (formNoticesCache_ || []).find(function (x) { return x['معرف'] === id; });
  if (n) startSignAdminNotice_(n);
}

function startSignAdminNotice_(n) {
  signingNoticeId_ = n['معرف'];
  signingNoticeDate_ = /^\d{4}-\d{2}-\d{2}/.test(String(n['تاريخ الإرسال'] || '')) ? String(n['تاريخ الإرسال']).slice(0, 10) : '';
  signingAdminName_ = noticeAdminName_(n) || '';
  signingAdminSig_ = '';
  if (!noticeIsDelivery_(n) && String(n['النوع'] || '').trim() === 'استلام') {
    const sid_ = n['معرف'];
    callApi('getNoticePreSignature', { id: sid_, center: n['اسم المركز'] }).then(function (r) {
      if (signingNoticeId_ === sid_ && r && r.ok && r.dataUrl) { signingAdminSig_ = r.dataUrl; if (typeof livePreview_ === 'function') livePreview_(); }
    }).catch(function () {});
  }   // تسليم: المسلّمة (الإدارة)، استلام: المستلمة (الإدارة)
  if (typeof applyRewardMode_ === 'function') applyRewardMode_();   // التوقيع على إشعار من الإدارة: بدون خانات المسلّمة/لا ترغب
  const setVal = function (id, v) { const el = document.getElementById(id); if (el) el.value = v; };
  setVal('senderName', noticeCenterName_(n));
  applyNoticeNameLabel_(noticeIsDelivery_(n));
  setVal('noticeAmount', n['المبلغ']);
  if (typeof rewardAmountManual_ !== 'undefined') rewardAmountManual_ = true;
  const ensureOpt = function (id, v) {
    const sel = document.getElementById(id);
    if (!sel || !v) return;
    if (!Array.from(sel.options).some(function (o) { return o.value === v; })) {
      const o = document.createElement('option'); o.value = v; o.textContent = v; sel.appendChild(o);
    }
    sel.value = v;
  };
  ensureOpt('noticeTerm', n['الفصل الدراسي']);
  ensureOpt('noticeYear', n['العام']);
  const months = String(n['الشهر'] || '').split('،').map(function (m) { return m.trim(); }).filter(Boolean);
  const chips = document.getElementById('noticeMonthChips');
  if (chips) {
    chips.querySelectorAll('.month-chip').forEach(function (c) { c.classList.toggle('selected', months.indexOf(c.textContent) !== -1); });
    chips.style.pointerEvents = 'none'; chips.style.opacity = '0.75';
  }
  ['senderName', 'noticeAmount', 'noticeTerm', 'noticeYear'].forEach(function (id) {
    const el = document.getElementById(id); if (el) el.disabled = true;
  });
  const view = document.getElementById('noticeFormView');
  let b = document.getElementById('signNoticeBanner');
  if (!b) {
    b = document.createElement('div');
    b.id = 'signNoticeBanner';
    b.className = 'card';
    b.style.cssText = 'border-right:5px solid var(--maroon);background:#fff8ec;';
    const back = view.querySelector('.back-link');
    if (back && back.nextSibling) view.insertBefore(b, back.nextSibling); else view.insertBefore(b, view.firstChild);
  }
  b.innerHTML = '<strong style="color:var(--maroon);">أنشأت الإدارة هذا الإشعار نيابةً عنكم.</strong>' +
    '<div style="margin-top:6px;font-size:0.92rem;">راجعي البيانات أدناه ثم وقّعي في خانة التوقيع واضغطي «إرسال».</div>' +
    '<a href="#" id="signNoticeCancel" style="display:inline-block;margin-top:8px;font-size:0.88rem;color:var(--maroon);text-decoration:underline;">إلغاء التوقيع</a>';
  document.getElementById('signNoticeCancel').onclick = function (e) { e.preventDefault(); endSignMode_(true); };
  const pv = document.getElementById('noticePreviewCard'); if (pv) pv.classList.remove('hidden');
  if (typeof livePreview_ === 'function') setTimeout(livePreview_, 100);   // الإشعار يتعبّى تلقائياً بالأعلى
  const sb = document.getElementById('sendNoticeBtn'); if (sb) sb.classList.remove('hidden');
  const ok = document.getElementById('noticeSuccess'); if (ok) ok.style.display = 'none';
  view.scrollIntoView({ behavior: 'smooth', block: 'start' });
}

function endSignMode_(clearFields) {
  const was = !!signingNoticeId_;
  signingNoticeId_ = '';
  signingNoticeDate_ = '';
  signingAdminName_ = '';
  signingAdminSig_ = '';
  ['senderName', 'noticeAmount', 'noticeTerm', 'noticeYear'].forEach(function (id) {
    const el = document.getElementById(id); if (el) el.disabled = false;
  });
  const chips = document.getElementById('noticeMonthChips');
  if (chips) { chips.style.pointerEvents = ''; chips.style.opacity = ''; }
  const b = document.getElementById('signNoticeBanner');
  if (b) b.remove();
  if (was && clearFields) {
    const sn = document.getElementById('senderName'); if (sn) sn.value = '';
    const am = document.getElementById('noticeAmount'); if (am) am.value = '';
    if (typeof renderMonthChips === 'function') renderMonthChips('noticeMonthChips');
  }
}

/* شريط الشاشة الرئيسية: إشعارات أنشأتها الإدارة بانتظار توقيع المركز */
function renderToSignBanner_(list) {
  const box = document.getElementById('toSignBanner');
  if (!box) return;
  box.innerHTML = '';
  list = list || [];
  if ((typeof isReadOnlyCenter !== 'undefined') && isReadOnlyCenter) return;
  if (!list.length) return;
  const groups = {};
  list.forEach(function (x) {
    const k = x.type + '|' + (x.reason || '');
    if (!groups[k]) groups[k] = { type: x.type, reason: x.reason || '', n: 0 };
    groups[k].n++;
  });
  const card = document.createElement('div');
  card.className = 'card';
  card.style.cssText = 'border-right:5px solid var(--maroon);background:#fff8ec;';
  const title = document.createElement('strong');
  title.style.color = 'var(--maroon)';
  title.textContent = 'لديك ' + toArabicDigits(list.length) + (list.length === 1 ? ' إشعار' : ' إشعارات') + ' أنشأتها الإدارة بانتظار توقيعك';
  card.appendChild(title);
  const row = document.createElement('div');
  row.style.cssText = 'display:flex;gap:8px;flex-wrap:wrap;margin-top:10px;';
  Object.keys(groups).forEach(function (k) {
    const g = groups[k];
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'btn outline';
    btn.style.cssText = 'width:auto;padding:8px 14px;';
    btn.textContent = noticeLabel_(g.type, g.reason) + ' (' + toArabicDigits(g.n) + ') ← توقيع';
    btn.onclick = function () { openNoticeForm(g.type, g.reason); };
    row.appendChild(btn);
  });
  card.appendChild(row);
  box.appendChild(card);
}


/* ------------------- مؤشر «جارِ التنزيل...» لكل أزرار PDF -------------------
   تجهيز ملف PDF قد يستغرق عدة ثوانٍ، فيظهر مؤشر واضح فور الضغطة ويختفي عند بدء التنزيل.
   تُغلَّف الدوال بعد اكتمال تحميل الصفحة (لأن بعضها معرَّف داخل الصفحة نفسها). */
(function () {
  let depth = 0, box = null;
  function ensureBox() {
    if (box) return box;
    const st = document.createElement('style');
    st.textContent = '#pdfBusyBox{position:fixed;inset:0;z-index:99999;background:rgba(43,35,33,.45);display:none;align-items:center;justify-content:center;direction:rtl;font-family:Tajawal,sans-serif}' +
      '#pdfBusyBox .pb{background:#fff;border-radius:14px;padding:22px 30px;display:flex;align-items:center;gap:14px;box-shadow:0 10px 40px rgba(0,0,0,.25);color:#6e1523;font-weight:700;font-size:1.05rem}' +
      '#pdfBusyBox .sp{width:26px;height:26px;border:3px solid #e8dcc8;border-top-color:#8C1A2C;border-radius:50%;animation:pdfspin .8s linear infinite}@keyframes pdfspin{to{transform:rotate(360deg)}}';
    document.head.appendChild(st);
    box = document.createElement('div');
    box.id = 'pdfBusyBox';
    box.innerHTML = '<div class="pb"><div class="sp"></div><span id="pdfBusyTxt">جارِ التنزيل...</span></div>';
    document.body.appendChild(box);
    return box;
  }
  function show(text) { try { const b = ensureBox(); document.getElementById('pdfBusyTxt').textContent = text; b.style.display = 'flex'; depth++; } catch (e) {} }
  function hide() { try { depth = Math.max(0, depth - 1); if (!depth && box) box.style.display = 'none'; } catch (e) {} }
  function wrap(owner, name) {
    const fn = owner && owner[name];
    if (typeof fn !== 'function' || fn.__pdfBusy) return;
    const w = async function () {
      const args = arguments;
      const share = Array.prototype.some.call(args, function (a) { return a === 'share'; });
      show(share ? 'جارِ التجهيز...' : 'جارِ التنزيل...');
      try {
        await new Promise(function (r) { requestAnimationFrame(function () { setTimeout(r, 30); }); });
        return await fn.apply(this, args);
      } finally { hide(); }
    };
    w.__pdfBusy = true;
    owner[name] = w;
  }
  window.addEventListener('load', function () {
    ['printReport', 'printVisitReportWindow', 'printMeetingMinutesWindow', 'saveVisitReportPdf', 'shareVisitReportPdf',
     'saveMeetingMinutesPdf', 'shareMeetingMinutesPdf', 'canteenOrderPdf', 'masoulaEvalPdf', 'prfAdminPdf_', 'dlvPdf_'].forEach(function (n) { wrap(window, n); });
    if (window.PriceMenu) wrap(window.PriceMenu, 'exportPdf');
  });
})();


/* ------------------- موعد تسليم المركز: بطاقة وإقرار «تم الاطلاع» -------------------
   تُستدعى بعد الدخول من صفحة المديرة (role = مديرة) أو المسؤولة (role = مسؤولة).
   تعرض موعد المركز نفسه فقط (لا الجدول كاملاً)، وتطلب تأكيد الاطلاع عليه؛ ويظهر للإدارة من اطّلع ومن لم يطّلع. */
(function () {
  const DAYS = ['الأحد', 'الاثنين', 'الثلاثاء', 'الأربعاء', 'الخميس', 'الجمعة', 'السبت'];
  function parse(s) { const p = String(s || '').split('-'); return p.length === 3 ? new Date(+p[0], +p[1] - 1, +p[2]) : null; }
  function greg(d) { try { return new Intl.DateTimeFormat('ar-SA-u-ca-gregory', { day: 'numeric', month: 'numeric', year: 'numeric' }).format(d) + ' م'; } catch (e) { return ''; } }
  let ctx = null;

  function ensureStyle() {
    if (document.getElementById('dlvNoticeStyle')) return;
    const st = document.createElement('style'); st.id = 'dlvNoticeStyle';
    st.textContent = '#dlvNoticeOv{position:fixed;inset:0;z-index:99998;background:rgba(43,35,33,.55);display:flex;align-items:center;justify-content:center;padding:16px;direction:rtl;font-family:Tajawal,sans-serif}' +
      '#dlvNoticeOv .dn{background:#fff;border-radius:18px;max-width:420px;width:100%;overflow:hidden;box-shadow:0 14px 50px rgba(0,0,0,.3)}' +
      '#dlvNoticeOv .dn-h{background:linear-gradient(90deg,#8C1A2C,#a8283c);color:#fff;padding:14px 18px;font-weight:800;font-size:1.05rem}' +
      '#dlvNoticeOv .dn-b{padding:18px;text-align:center}#dlvNoticeOv .dn-c{color:#6e1523;font-weight:700;margin-bottom:10px}' +
      '#dlvNoticeOv .dn-d{font-family:Amiri,serif;font-size:1.7rem;color:#8C1A2C;font-weight:700;line-height:1.5}#dlvNoticeOv .dn-g{color:#8a7d76;font-size:.9rem;margin-top:4px}' +
      '#dlvNoticeOv .dn-k{display:flex;align-items:center;justify-content:center;gap:10px;margin:18px 0 12px;font-weight:700;color:#2b2321;cursor:pointer}#dlvNoticeOv .dn-k input{width:22px;height:22px;margin:0}' +
      '#dlvNoticeOv .dn-e{color:#b3261e;font-size:.85rem;min-height:1.2em;margin-top:6px}' +
      '.dlv-home-card{border:1px solid #e3d3c9;border-right:5px solid #8C1A2C;background:#fff;border-radius:12px;padding:12px 14px;margin-bottom:12px;direction:rtl}' +
      '.dlv-home-card .t{color:#6e1523;font-weight:800;margin-bottom:4px}.dlv-home-card .d{font-weight:700;color:#2b2321}.dlv-home-card .s{margin-top:6px;font-size:.88rem}' +
      '.dlv-home-card .ok{color:#1f6b40;font-weight:700}.dlv-home-card .no{color:#b3261e;font-weight:700}';
    document.head.appendChild(st);
  }
  function dateText(iso) { const d = parse(iso); return DAYS[d.getDay()] + ' ' + toHijriStr(iso); }

  function renderCard() {
    const home = document.getElementById('homeView'); if (!home) return;
    let c = document.getElementById('dlvHomeCard');
    if (!ctx || !ctx.date) { if (c) c.remove(); return; }
    if (!c) { c = document.createElement('div'); c.id = 'dlvHomeCard'; c.className = 'dlv-home-card'; home.insertBefore(c, home.firstChild); }
    const d = parse(ctx.date);
    c.innerHTML = '<div class="t">📅 موعد تسليم مبالغ المقصف</div><div class="d">' + dateText(ctx.date) + ' <span style="font-weight:400;color:#8a7d76;font-size:.85rem;">(الموافق ' + greg(d) + ')</span></div>' +
      '<div class="s">' + (ctx.acked ? '<span class="ok">✔ تم الاطلاع على الموعد</span>' : '<span class="no">لم يُؤكَّد الاطلاع بعد</span> — <a href="#" id="dlvHomeAck" style="color:#8C1A2C;font-weight:700;">تأكيد الاطلاع</a>') + '</div>';
    const a = document.getElementById('dlvHomeAck'); if (a) a.onclick = function (e) { e.preventDefault(); showModal(); };
  }
  function closeModal() { const o = document.getElementById('dlvNoticeOv'); if (o) o.remove(); }
  function showModal() {
    if (!ctx || !ctx.date) return;
    ensureStyle(); closeModal();
    const d = parse(ctx.date);
    const o = document.createElement('div'); o.id = 'dlvNoticeOv';
    o.innerHTML = '<div class="dn"><div class="dn-h">📅 موعد تسليم مبالغ المقصف</div><div class="dn-b">' +
      '<div class="dn-c">' + (/^مركز\s/.test(ctx.center) ? '' : 'مركز ') + String(ctx.center).replace(/[&<>]/g, function (m) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;' }[m]; }) + '</div>' +
      '<div class="dn-d">' + DAYS[d.getDay()] + '<br>' + toHijriStr(ctx.date) + '</div><div class="dn-g">الموافق ' + greg(d) + '</div>' +
      '<label class="dn-k"><input type="checkbox" id="dlvNoticeCk"> <span>تم الاطلاع على الموعد المحدد</span></label>' +
      '<button class="btn" id="dlvNoticeBtn" disabled style="opacity:.55">تأكيد</button><div class="dn-e" id="dlvNoticeErr"></div></div></div>';
    document.body.appendChild(o);
    const ck = document.getElementById('dlvNoticeCk'), bt = document.getElementById('dlvNoticeBtn'), er = document.getElementById('dlvNoticeErr');
    ck.onchange = function () { bt.disabled = !ck.checked; bt.style.opacity = ck.checked ? '1' : '.55'; };
    bt.onclick = function () {
      bt.disabled = true; bt.textContent = 'جارِ الحفظ...'; er.textContent = '';
      callApi('ackCenterDelivery', { center: ctx.center, role: ctx.role, name: ctx.name || '', date: ctx.date }).then(function (r) {
        if (r && r.ok) { ctx.acked = true; closeModal(); renderCard(); return; }
        er.textContent = (r && r.error) || 'تعذّر الحفظ، حاولي مرة أخرى';
        bt.disabled = false; bt.textContent = 'تأكيد';
        if (r && /تغيّر الموعد/.test(r.error || '')) { er.innerHTML += ' <a href="#" id="dlvNoticeReload" style="color:#8C1A2C;font-weight:700;">تحديث</a>'; document.getElementById('dlvNoticeReload').onclick = function (e) { e.preventDefault(); closeModal(); window.deliveryNoticeInit_(ctx.role, ctx.name, ctx.center); }; }
      }).catch(function () { er.textContent = 'تعذّر الاتصال بالخادم'; bt.disabled = false; bt.textContent = 'تأكيد'; });
    };
  }
  window.deliveryNoticeInit_ = function (role, name, center) {
    center = String(center || '').trim();
    if (!center) return Promise.resolve();
    return callApi('getCenterDelivery', { center: center, role: role, _t: Date.now() }).then(function (r) {
      if (!r || !r.ok || !r.date) { ctx = null; renderCard(); closeModal(); return; }
      ctx = { center: center, role: role, name: name || '', date: r.date, acked: !!r.acked };
      ensureStyle(); renderCard();
      if (!ctx.acked) showModal();
    }).catch(function () {});
  };
  window.deliveryNoticeReset_ = function () { ctx = null; closeModal(); const c = document.getElementById('dlvHomeCard'); if (c) c.remove(); };
})();


/* ------------------- دليل معايير تقييم مسؤولة المقصف: رابط Drive داخل أيقونة التقييم ------------------- */
(function () {
  function apply() {
    const url = String(typeof EVAL_GUIDE_URL === 'string' ? EVAL_GUIDE_URL : '').trim();
    document.querySelectorAll('.ev-guide-link').forEach(function (a) {
      if (/^https?:\/\//i.test(url)) { a.href = url; a.style.display = 'block'; } else { a.style.display = 'none'; }
    });
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', apply); else apply();
})();

/* ------------------- الإشعار المنبثق (يطلع كنافذة بزر «تم الاطلاع») -------------------
   يُنشره الإدارة من تبويب الإشعارات بخيار «إشعار منبثق». يظهر للمديرة/المسؤولة بنفس أسلوب نافذة موعد التسليم،
   وبعد «تم الاطلاع» يُحفظ الإقرار بالخادم فلا يطلع مرة ثانية، ويبقى النص محفوظاً بأيقونة «إشعارات هامة». */
(function () {
  let ctx = null, queue = [];
  function esc(s) { return String(s === undefined || s === null ? '' : s).replace(/[&<>"]/g, function (m) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[m]; }); }
  function fmt(text) {
    return esc(text).replace(/(https?:\/\/[^\s<]+)/g, '<a href="$1" target="_blank" rel="noopener" style="color:#8C1A2C;font-weight:700;word-break:break-all;">$1</a>').replace(/\r?\n/g, '<br>');
  }
  function ensureStyle() {
    if (document.getElementById('popNoticeStyle')) return;
    const st = document.createElement('style'); st.id = 'popNoticeStyle';
    st.textContent = '#popNoticeOv{position:fixed;inset:0;z-index:99999;background:rgba(43,35,33,.55);display:flex;align-items:center;justify-content:center;padding:16px;direction:rtl;font-family:Tajawal,sans-serif}' +
      '#popNoticeOv .pn{background:#fff;border-radius:18px;max-width:440px;width:100%;max-height:90vh;display:flex;flex-direction:column;overflow:hidden;box-shadow:0 14px 50px rgba(0,0,0,.3)}' +
      '#popNoticeOv .pn-h{background:linear-gradient(90deg,#8C1A2C,#a8283c);color:#fff;padding:14px 18px;font-weight:800;font-size:1.05rem}' +
      '#popNoticeOv .pn-b{padding:18px;overflow:auto;line-height:2;color:#2b2321;font-size:1rem}' +
      '#popNoticeOv .pn-f{padding:0 18px 18px;text-align:center}' +
      '#popNoticeOv .pn-n{color:#8a7d76;font-size:.8rem;margin-bottom:10px}' +
      '#popNoticeOv .pn-e{color:#b3261e;font-size:.85rem;min-height:1.2em;margin-top:6px}';
    document.head.appendChild(st);
  }
  function close() { const o = document.getElementById('popNoticeOv'); if (o) o.remove(); }
  function showNext() {
    close();
    if (!ctx || !queue.length) return;
    // لا نغطي نافذة موعد التسليم: ننتظر لين تأكّد عليها ثم يطلع الإشعار
    if (document.getElementById('dlvNoticeOv')) { setTimeout(showNext, 800); return; }
    const n = queue[0];
    ensureStyle();
    const o = document.createElement('div'); o.id = 'popNoticeOv';
    o.innerHTML = '<div class="pn"><div class="pn-h">📢 إشعار هام</div><div class="pn-b">' + fmt(n.text) + '</div>' +
      '<div class="pn-f"><div class="pn-n">يبقى هذا الإشعار محفوظاً في أيقونة «إشعارات هامة» بالصفحة الرئيسية</div>' +
      '<button class="btn" id="popNoticeBtn">تم الاطلاع </button><div class="pn-e" id="popNoticeErr"></div></div></div>';
    document.body.appendChild(o);
    const bt = document.getElementById('popNoticeBtn'), er = document.getElementById('popNoticeErr');
    bt.onclick = function () {
      bt.disabled = true; bt.textContent = 'جارِ الحفظ...'; er.textContent = '';
      callApi('ackPopupAnnouncement', { id: n.id, center: ctx.center, role: ctx.role, name: ctx.name || '' }).then(function (r) {
        if (r && r.ok) { queue.shift(); showNext(); return; }
        er.textContent = (r && r.error) || 'تعذّر الحفظ، حاولي مرة أخرى';
        bt.disabled = false; bt.textContent = 'موافق';
      }).catch(function () { er.textContent = 'تعذّر الاتصال بالخادم'; bt.disabled = false; bt.textContent = 'موافق'; });
    };
  }
  window.popupNoticeInit_ = function (role, name, center) {
    center = String(center || '').trim();
    if (!center) return Promise.resolve();
    return callApi('getPopupAnnouncements', { center: center, role: role, name: name || '', _t: Date.now() }).then(function (r) {
      if (!r || !r.ok || !(r.popups || []).length) return;
      ctx = { center: center, role: role, name: name || '' };
      queue = r.popups.slice();
      showNext();
    }).catch(function () {});
  };
  window.popupNoticeReset_ = function () { ctx = null; queue = []; close(); };
})();


/* ------------------- التنبيه التلقائي لما ينتظر توقيع المركز -------------------
   يظهر عند الدخول (مديرة/مسؤولة) كنافذة واحدة تجمع كل ما ينتظر توقيعها: إشعارات أنشأتها الإدارة، وتقارير الزيارة.
   بعد «تم الاطلاع» يُحفظ الإقرار بالخادم (اسمها + الوقت) فيظهر للإدارة، ولا يتكرر التنبيه لنفس العنصر.
   ويتوقف تلقائياً بمجرد التوقيع. ينتظر انتهاء نافذة موعد التسليم والإشعارات المنبثقة حتى لا تتراكب النوافذ. */
(function () {
  let ctx = null, items = [];
  function esc(s) { return String(s === undefined || s === null ? '' : s).replace(/[&<>"]/g, function (m) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[m]; }); }
  function ensureStyle() {
    if (document.getElementById('actAlertStyle')) return;
    const st = document.createElement('style'); st.id = 'actAlertStyle';
    st.textContent = '#actAlertOv{position:fixed;inset:0;z-index:99998;background:rgba(43,35,33,.55);display:flex;align-items:center;justify-content:center;padding:16px;direction:rtl;font-family:Tajawal,sans-serif}' +
      '#actAlertOv .aa{background:#fff;border-radius:18px;max-width:460px;width:100%;max-height:90vh;display:flex;flex-direction:column;overflow:hidden;box-shadow:0 14px 50px rgba(0,0,0,.3)}' +
      '#actAlertOv .aa-h{background:linear-gradient(90deg,#8C1A2C,#a8283c);color:#fff;padding:14px 18px;font-weight:800;font-size:1.05rem}' +
      '#actAlertOv .aa-b{padding:16px 18px;overflow:auto;color:#2b2321;font-size:1rem;line-height:1.9}' +
      '#actAlertOv .aa-i{border:1.5px solid #ecd9a8;background:#fff8ec;border-radius:12px;padding:10px 14px;margin-bottom:10px}' +
      '#actAlertOv .aa-t{font-weight:800;color:#8C1A2C}' +
      '#actAlertOv .aa-m{font-size:.88rem;color:#5a4d48}' +
      '#actAlertOv .aa-f{padding:0 18px 18px;text-align:center}' +
      '#actAlertOv .aa-n{color:#8a7d76;font-size:.8rem;margin-bottom:10px}' +
      '#actAlertOv .aa-e{color:#b3261e;font-size:.85rem;min-height:1.2em;margin-top:6px}';
    document.head.appendChild(st);
  }
  function close() { const o = document.getElementById('actAlertOv'); if (o) o.remove(); }
  function show() {
    close();
    if (!ctx || !items.length) return;
    if (document.getElementById('dlvNoticeOv') || document.getElementById('popNoticeOv')) { setTimeout(show, 800); return; }
    ensureStyle();
    const o = document.createElement('div'); o.id = 'actAlertOv';
    const list = items.map(function (it) {
      return '<div class="aa-i"><div class="aa-t">' + esc(it.title) + '</div>' +
        (it.text ? '<div class="aa-m">' + esc(it.text) + '</div>' : '') + '</div>';
    }).join('');
    o.innerHTML = '<div class="aa"><div class="aa-h">🔔 تنبيه: ' + (items.length === 1 ? 'لديكِ أمر بانتظار توقيعكِ' : 'لديكِ ' + items.length + ' أمور بانتظار توقيعكِ') + '</div>' +
      '<div class="aa-b">' + list + '</div>' +
      '<div class="aa-f"><div class="aa-n">سيبقى التنبيه ظاهراً في الصفحة الرئيسية إلى حين التوقيع، وسيظهر للإدارة أنكِ اطّلعتِ عليه</div>' +
      '<button class="btn" id="actAlertBtn">تم الاطلاع</button><div class="aa-e" id="actAlertErr"></div></div></div>';
    document.body.appendChild(o);
    const bt = document.getElementById('actAlertBtn'), er = document.getElementById('actAlertErr');
    bt.onclick = function () {
      bt.disabled = true; bt.textContent = 'جارِ الحفظ...'; er.textContent = '';
      callApi('ackActionAlerts', { keys: items.map(function (it) { return it.key; }), center: ctx.center, role: ctx.role, name: ctx.name || '' }).then(function (r) {
        if (r && r.ok) { items = []; close(); return; }
        er.textContent = (r && r.error) || 'تعذّر الحفظ، حاولي مرة أخرى';
        bt.disabled = false; bt.textContent = 'تم الاطلاع';
      }).catch(function () { er.textContent = 'تعذّر الاتصال بالخادم'; bt.disabled = false; bt.textContent = 'تم الاطلاع'; });
    };
  }
  window.actionAlertInit_ = function (role, name, center) {
    center = String(center || '').trim();
    if (!center) return Promise.resolve();
    return callApi('getActionAlerts', { center: center, role: role, name: name || '', _t: Date.now() }).then(function (r) {
      if (!r || !r.ok || !(r.alerts || []).length) return;
      ctx = { center: center, role: role, name: name || '' };
      items = r.alerts.slice();
      setTimeout(show, 600);   // مهلة قصيرة ليظهر أولاً ما سبقه من نوافذ
    }).catch(function () {});
  };
  window.actionAlertReset_ = function () { ctx = null; items = []; close(); };
})();


/* ------------------- التحديث الفوري -------------------
   كل ~15 ثانية (والصفحة ظاهرة) يسأل المتصفح السيرفر سؤالاً خفيفاً: «هل تغيّر أي شيت بنيت عليه الشاشة؟».
   لو تغيّر: يمسح النسخ القديمة، يجلب الجديد دفعة وحدة، ثم يستدعي window.liveRefresh_ (تعرّفها كل صفحة) لتحدّث
   الشاشة المفتوحة. ما يحدّث وأنتِ تكتبين بحقل أو وفي نافذة مفتوحة، ويرجع يحاول بعد ثواني. يتباطأ لو ما فيه حركة. */
(function () {
  if (window.__liveSync_) return; window.__liveSync_ = true;
  const POLL_ACTIVE_MS = 25000, POLL_IDLE_MS = 90000, IDLE_AFTER_MS = 5 * 60 * 1000, RECENT_USE_MS = 3 * 60 * 1000;
  let lastAct = Date.now(), timer = null, busy = false, errs = 0, lastPoll = 0;
  let pending = {}, pendTimer = null, tries = 0;

  ['pointerdown', 'keydown', 'touchstart'].forEach(function (ev) {
    window.addEventListener(ev, function () { lastAct = Date.now(); }, { passive: true, capture: true });
  });

  function sheetsInUse() {
    const set = {}, now = Date.now();
    _apiCache_.forEach(function (e) {
      if (e && e.sheets && now - (e.used || e.time) < 20 * 60 * 1000) Object.keys(e.sheets).forEach(function (n) { set[n] = 1; });
    });
    return Object.keys(set).slice(0, 40);
  }

  function safe() {
    if (document.hidden) return false;
    const a = document.activeElement;
    if (a && /^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName) && !a.readOnly && !/^(checkbox|radio|button|submit)$/.test(a.type || '')) return false;
    if (a && a.isContentEditable) return false;
    const ids = ['ackOverlay', 'popNoticeOv', 'actAlertOv', 'dlvNoticeOv'];
    for (let i = 0; i < ids.length; i++) { const el = document.getElementById(ids[i]); if (el && !el.classList.contains('hidden')) return false; }
    return true;
  }

  function flush() {
    pendTimer = null;
    const names = Object.keys(pending);
    if (!names.length) return;
    if (!safe()) { if (++tries <= 8) pendTimer = setTimeout(flush, 3000); else { pending = {}; tries = 0; } return; }
    pending = {}; tries = 0;
    if (typeof window.liveRefresh_ === 'function') { try { window.liveRefresh_(names); } catch (e) {} }
  }
  window._liveNotify_ = function (names) {
    (names || []).forEach(function (n) { pending[n] = 1; });
    if (!Object.keys(pending).length) pending['*'] = 1;
    if (!pendTimer) pendTimer = setTimeout(flush, 300);
  };

  function applyGens(gens) {
    const now = Date.now(), changed = {}, refetch = [];
    Array.from(_apiCache_.keys()).forEach(function (key) {
      const e = _apiCache_.get(key);
      if (!e || !e.sheets) return;
      let stale = false;
      Object.keys(e.sheets).forEach(function (n) { if (gens[n] && e.sheets[n] && gens[n] !== e.sheets[n]) { stale = true; changed[n] = 1; } });
      if (!stale) return;
      _apiCache_.delete(key);
      if (now - (e.used || e.time) < RECENT_USE_MS && e.action) refetch.push(e);
    });
    const names = Object.keys(changed);
    if (!names.length) return;
    if (!refetch.length) { window._liveNotify_(names); return; }
    Promise.all(refetch.map(function (e) { return callApi(e.action, e.data).catch(function () {}); })).then(function () { window._liveNotify_(names); });
  }

  async function poll() {
    timer = null;
    if (busy) return schedule();
    const names = sheetsInUse();
    if (document.hidden || !names.length || (navigator.onLine === false)) return schedule();
    busy = true; lastPoll = Date.now();
    try {
      const res = await _fetchWithTimeout_(API_URL, { method: 'POST', body: JSON.stringify({ action: 'getSheetGens', names: names }) }, 12000);
      const r = await res.json();
      if (r && r.ok && r.gens) { errs = 0; applyGens(r.gens); } else errs++;
    } catch (e) { errs++; }
    busy = false;
    schedule();
  }
  function schedule() {
    if (timer) clearTimeout(timer);
    const base = (Date.now() - lastAct > IDLE_AFTER_MS) ? POLL_IDLE_MS : POLL_ACTIVE_MS;
    const wait = Math.min(base * Math.pow(2, Math.min(errs, 3)), 120000) * (0.85 + Math.random() * 0.3);
    timer = setTimeout(poll, wait);
  }
  function pollNow() {
    if (Date.now() - lastPoll < 3000) return;
    if (timer) clearTimeout(timer);
    timer = setTimeout(poll, 50);
  }
  document.addEventListener('visibilitychange', function () { if (!document.hidden) pollNow(); });
  window.addEventListener('online', pollNow);
  window.addEventListener('focus', pollNow);
  schedule();

  /* تسخين السيرفر وقت فتح صفحة الدخول (قبل ما تكتبين بياناتك) */
  try { if (/(^|\/)(index\.html)?$/.test(location.pathname)) setTimeout(function () { fetch(API_URL, { method: 'POST', body: JSON.stringify({ action: 'ping' }), keepalive: true }).catch(function () {}); }, 80); } catch (e) {}
})();
