/* =====================================================================
   returns-calc.js — حاسبة احتساب المرتجعات (ملف مشترك)
   يستخدمه: marakez.html، masoulat.html، edara.html

   تُدخَل أرقام الفاتورة كما هي (إجمالي الصنف) دون سعر الوحدة:
     إجمالي الحبات المشتراة = العدد المشترى × حبات الوحدة
        (كرتون: أكياس × حبات الكيس | كيس/علبة: حبات الكيس | حبة: 1)
     رأس مال المرتجع = إجمالي رأس مال الصنف × (الحبات المرتجعة ÷ إجمالي الحبات)
     ربح المرتجع     = إجمالي ربح الصنف × (الحبات المرتجعة ÷ إجمالي الحبات)
     قيمة المرتجع    = رأس المال + الربح

   الاستخدام:
     ReturnsCalc.open(hostElement, { prefill: true|false, onGo: function (items) {...} })
       - يبني الحاسبة أول مرة، ويعيد الحساب في كل مرة تُفتح الصفحة.
       - items = [{ desc, qty, cap, profit }] بنفس صيغة أصناف الرجيع في بيان الفواتير.
   ===================================================================== */
(function () {
  'use strict';

  var UNIT_CARTON = 'carton', UNIT_BAG = 'bag', UNIT_PIECE = 'piece';
  var UNIT_LABEL = { carton: 'كرتون', bag: 'كيس / علبة', piece: 'حبة' };
  var BUY_COUNT_LABEL = { carton: 'كم كرتون اشتريتي؟', bag: 'كم كيس / علبة اشتريتي؟', piece: 'كم حبة اشتريتي؟' };

  function num(v) {
    var s = String(v == null ? '' : v).replace(/[٠-٩]/g, function (d) { return '٠١٢٣٤٥٦٧٨٩'.indexOf(d); }).replace(/[٫,]/g, '.');
    var n = parseFloat(s);
    return isFinite(n) ? n : 0;
  }
  function r2(n) { return Math.round((n + 1e-9) * 100) / 100; }
  function fm(n) { return r2(n).toFixed(2); }
  function fm3(n) { return (Math.round((n + 1e-9) * 1000) / 1000).toFixed(3); }
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; }); }

  /* ---------- الحساب (دالة نقية قابلة للاختبار) ---------- */
  function compute(it) {
    var bags = num(it.bags), perBag = num(it.perBag), buyQty = num(it.buyQty);
    var perUnit = it.buy === UNIT_CARTON ? bags * perBag : (it.buy === UNIT_BAG ? perBag : 1);
    var totalPieces = buyQty * perUnit;
    var capTotal = num(it.capital), prfTotal = num(it.profitTotal);
    var costPiece = totalPieces > 0 ? capTotal / totalPieces : 0;
    var profitPiece = totalPieces > 0 ? prfTotal / totalPieces : 0;
    var qty = num(it.qty), retPieces;
    if (it.retUnit === UNIT_CARTON) retPieces = qty * bags * perBag;
    else if (it.retUnit === UNIT_BAG) retPieces = qty * perBag;
    else retPieces = qty;
    var over = totalPieces > 0 && retPieces > totalPieces + 1e-9;
    var cap = r2(costPiece * retPieces), prf = r2(profitPiece * retPieces);
    return {
      totalPieces: totalPieces, costPiece: costPiece, profitPiece: profitPiece,
      retPieces: retPieces, cap: cap, profit: prf, total: r2(cap + prf), over: over,
      ready: totalPieces > 0 && capTotal > 0 && retPieces > 0 && !over
    };
  }

  /* ---------- الواجهة ---------- */
  var STYLE_ID = 'rc-style';
  function ensureStyle() {
    if (document.getElementById(STYLE_ID)) return;
    var st = document.createElement('style');
    st.id = STYLE_ID;
    st.textContent =
      '.rc-item{border:1px dashed var(--gold,#C2AA85);border-radius:12px;padding:12px;margin-top:12px;background:#fff;}' +
      '.rc-item .rc-grid{display:grid;grid-template-columns:1fr 1fr;gap:0 10px;}' +
      '.rc-item .rc-grid .rc-full{grid-column:1/-1;}' +
      '.rc-res{margin-top:10px;padding:10px 12px;border-radius:10px;background:var(--gold-light,#f7f1e6);font-size:0.9rem;line-height:2;}' +
      '.rc-res .rc-row{display:flex;justify-content:space-between;gap:8px;}' +
      '.rc-res .rc-row b{color:var(--maroon,#8C1A2C);}' +
      '.rc-res .rc-sum{border-top:1px solid var(--gold,#C2AA85);margin-top:4px;padding-top:4px;font-weight:bold;}' +
      '.rc-warn{color:#b45309;font-size:0.82rem;margin-top:6px;}' +
      '.rc-total{margin-top:14px;padding:14px;border-radius:12px;background:var(--maroon,#8C1A2C);color:#fff;line-height:2;}' +
      '.rc-total .rc-big{font-size:1.25rem;font-weight:bold;}' +
      '.rc-hint{font-size:0.8rem;color:#8a7d76;margin-top:4px;}';
    document.head.appendChild(st);
  }

  function itemHtml(n) {
    return '' +
      '<div class="rc-item" data-rc-item>' +
        '<div style="display:flex;justify-content:space-between;align-items:center;">' +
          '<b style="color:var(--maroon,#8C1A2C);">الصنف ' + n + '</b>' +
          '<a href="#" class="rc-remove" style="display:none;">حذف الصنف</a>' +
        '</div>' +
        '<label>اسم الصنف</label>' +
        '<input type="text" class="rc-name" placeholder="مثال: بطاطس ليز">' +
        '<div class="rc-grid">' +
          '<div class="rc-full"><label>الصنف في الفاتورة بـ</label>' +
            '<select class="rc-buy"><option value="carton">كرتون</option><option value="bag">كيس / علبة</option><option value="piece">حبات</option></select></div>' +
          '<div><label class="rc-buyqty-label">كم كرتون اشتريتي؟</label>' +
            '<input type="number" class="rc-buyqty no-spin" inputmode="decimal" onwheel="this.blur()" placeholder="0" step="1"></div>' +
          '<div class="rc-bags-wrap"><label>كم كيس / علبة في الكرتون؟</label>' +
            '<input type="number" class="rc-bags no-spin" inputmode="decimal" onwheel="this.blur()" placeholder="0" step="1"></div>' +
          '<div class="rc-perbag-wrap"><label>كم حبة في الكيس / العلبة؟</label>' +
            '<input type="number" class="rc-perbag no-spin" inputmode="decimal" onwheel="this.blur()" placeholder="0" step="1"></div>' +
          '<div><label>رأس مال هذا الصنف في الفاتورة (ريال)</label>' +
            '<input type="number" class="rc-capital no-spin" inputmode="decimal" onwheel="this.blur()" placeholder="0.00" step="0.01"></div>' +
          '<div><label>ربح هذا الصنف في الفاتورة (ريال)</label>' +
            '<input type="number" class="rc-profittotal no-spin" inputmode="decimal" onwheel="this.blur()" placeholder="0.00" step="0.01">' +
            '<div class="rc-hint">اختياري، وإن تركتيه فارغاً يكون ربح المرتجع صفر</div></div>' +
          '<div class="rc-full" style="border-top:1px solid #e8dfd3;margin-top:10px;"></div>' +
          '<div><label>الكمية المرتجعة</label>' +
            '<input type="number" class="rc-qty no-spin" inputmode="decimal" onwheel="this.blur()" placeholder="0" step="1"></div>' +
          '<div><label>وحدة المرتجع</label><select class="rc-retunit"></select></div>' +
        '</div>' +
        '<div class="rc-res"></div>' +
      '</div>';
  }

  function Calc(host, opts) {
    this.host = host; this.opts = opts || {}; this.count = 0;
    host.innerHTML =
      '<div class="card">' +
        '<h3 style="margin-top:0;color:var(--maroon,#8C1A2C);">🧮 احتساب المرتجعات</h3>' +
        '<p style="margin:0;color:#8a7d76;font-size:0.88rem;line-height:1.9;">أدخلي بيانات الصنف، وتنحسب تكلفة الحبة وربحها وقيمة المرتجع (رأس المال + الربح) تلقائياً.</p>' +
        '<div class="rc-list"></div>' +
        '<button type="button" class="btn secondary rc-add" style="margin-top:10px;">+ إضافة صنف آخر</button>' +
        '<div class="rc-total"></div>' +
        '<button type="button" class="btn rc-go" style="margin-top:14px;">الانتقال إلى بيان الفواتير</button>' +
        '<div class="rc-hint rc-go-hint"></div>' +
      '</div>';
    this.list = host.querySelector('.rc-list');
    this.totalBox = host.querySelector('.rc-total');
    var self = this;
    host.querySelector('.rc-add').addEventListener('click', function () { self.addItem(); });
    host.querySelector('.rc-go').addEventListener('click', function () { self.go(); });
    host.querySelector('.rc-go-hint').textContent = this.opts.prefill
      ? 'عند الانتقال تُنقل الأصناف المحسوبة وقيمها إلى خانة «يوجد رجيع» في نموذج الفاتورة، وتقدرين تعدّلينها هناك.' : '';
    this.list.addEventListener('input', function () { self.recalc(); });
    this.list.addEventListener('change', function (e) {
      var box = e.target.closest('[data-rc-item]');
      if (box && e.target.classList.contains('rc-buy')) self.syncUnits(box);
      self.recalc();
    });
    this.list.addEventListener('click', function (e) {
      var a = e.target.closest('.rc-remove');
      if (!a) return;
      e.preventDefault();
      var box = a.closest('[data-rc-item]');
      box.parentNode.removeChild(box);
      self.renumber(); self.recalc();
    });
    this.addItem();
  }

  Calc.prototype.addItem = function () {
    this.count++;
    var wrap = document.createElement('div');
    wrap.innerHTML = itemHtml(this.count);
    var box = wrap.firstChild;
    this.list.appendChild(box);
    this.syncUnits(box);
    this.renumber();
    this.recalc();
  };

  Calc.prototype.renumber = function () {
    var boxes = this.list.querySelectorAll('[data-rc-item]');
    boxes.forEach(function (b, i) {
      b.querySelector('b').textContent = 'الصنف ' + (i + 1);
      b.querySelector('.rc-remove').style.display = boxes.length > 1 ? 'inline' : 'none';
    });
  };

  /* يضبط الحقول ووحدات المرتجع حسب وحدة الصنف في الفاتورة */
  Calc.prototype.syncUnits = function (box) {
    var buy = box.querySelector('.rc-buy').value;
    box.querySelector('.rc-buyqty-label').textContent = BUY_COUNT_LABEL[buy];
    box.querySelector('.rc-bags-wrap').style.display = buy === UNIT_CARTON ? '' : 'none';
    box.querySelector('.rc-perbag-wrap').style.display = buy === UNIT_PIECE ? 'none' : '';
    var sel = box.querySelector('.rc-retunit'), prev = sel.value;
    var opts = buy === UNIT_CARTON ? [UNIT_CARTON, UNIT_BAG, UNIT_PIECE] : (buy === UNIT_BAG ? [UNIT_BAG, UNIT_PIECE] : [UNIT_PIECE]);
    sel.innerHTML = opts.map(function (u) { return '<option value="' + u + '">' + UNIT_LABEL[u] + '</option>'; }).join('');
    sel.value = opts.indexOf(prev) >= 0 ? prev : opts[0];
  };

  Calc.prototype.read = function (box) {
    var q = function (c) { return box.querySelector(c).value; };
    return {
      name: q('.rc-name').trim(), buy: q('.rc-buy'), buyQty: q('.rc-buyqty'), bags: q('.rc-bags'), perBag: q('.rc-perbag'),
      capital: q('.rc-capital'), profitTotal: q('.rc-profittotal'), qty: q('.rc-qty'), retUnit: q('.rc-retunit')
    };
  };

  function row(label, val, cls) { return '<div class="rc-row' + (cls ? ' ' + cls : '') + '"><span>' + label + '</span><b>' + val + '</b></div>'; }

  Calc.prototype.recalc = function () {
    var self = this, tc = 0, tp = 0, any = false;
    this.list.querySelectorAll('[data-rc-item]').forEach(function (box) {
      var it = self.read(box), c = compute(it), res = box.querySelector('.rc-res');
      if (c.over) {
        res.innerHTML = '<div class="rc-warn">⚠️ الكمية المرتجعة (' + r2(c.retPieces) + ' حبة) أكبر من إجمالي الحبات في الفاتورة (' + r2(c.totalPieces) + ' حبة). راجعي الأرقام.</div>';
        return;
      }
      if (!c.ready) {
        res.innerHTML = '<span style="color:#8a7d76;">أكملي بيانات الصنف ورأس ماله والكمية المرتجعة ليظهر الحساب.</span>';
        return;
      }
      any = true; tc += c.cap; tp += c.profit;
      res.innerHTML =
        row('إجمالي الحبات في الفاتورة', r2(c.totalPieces)) +
        row('تكلفة الحبة', fm3(c.costPiece) + ' ريال') +
        row('ربح الحبة', fm3(c.profitPiece) + ' ريال') +
        row('عدد الحبات المرتجعة', r2(c.retPieces)) +
        row('رأس مال المرتجع', fm(c.cap) + ' ريال') +
        row('ربح المرتجع', fm(c.profit) + ' ريال') +
        row('قيمة المرتجع', fm(c.total) + ' ريال', 'rc-sum');
    });
    this.totalBox.style.display = any ? '' : 'none';
    this.totalBox.innerHTML =
      '<div>مجموع رأس المال: <b>' + fm(tc) + '</b> ريال</div>' +
      '<div>مجموع الربح: <b>' + fm(tp) + '</b> ريال</div>' +
      '<div class="rc-big">قيمة المرتجع الإجمالية: ' + fm(r2(tc) + r2(tp)) + ' ريال</div>';
  };

  /* أصناف جاهزة للنقل إلى نموذج الرجيع في بيان الفواتير */
  Calc.prototype.items = function () {
    var self = this, out = [];
    this.list.querySelectorAll('[data-rc-item]').forEach(function (box) {
      var it = self.read(box), c = compute(it);
      if (!c.ready) return;
      out.push({
        desc: (it.name || 'صنف') + ' - ' + UNIT_LABEL[it.retUnit],
        qty: num(it.qty), cap: c.cap, profit: c.profit
      });
    });
    return out;
  };

  Calc.prototype.go = function () {
    var items = this.opts.prefill ? this.items() : [];
    if (typeof this.opts.onGo === 'function') this.opts.onGo(items);
  };

  window.ReturnsCalc = {
    compute: compute,
    /* يبني الحاسبة أول مرة ويعيد الحساب عند كل فتح للصفحة */
    open: function (host, opts) {
      if (!host) return null;
      ensureStyle();
      if (!host._rc) host._rc = new Calc(host, opts);
      else { host._rc.opts = opts || host._rc.opts; host._rc.recalc(); }
      return host._rc;
    }
  };
})();
