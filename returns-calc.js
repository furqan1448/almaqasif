/* =====================================================================
   returns-calc.js — حاسبة احتساب المرتجعات (ملف مشترك)
   يستخدمه: marakez.html، masoulat.html، edara.html

   طريقة الحساب لكل صنف:
     عدد الحبات في وحدة الشراء = (كرتون: الأكياس × الحبات في الكيس) أو (كيس/علبة: الحبات)
     تكلفة الحبة  = سعر شراء الوحدة ÷ عدد الحبات
     ربح الحبة    = سعر بيع الحبة − تكلفة الحبة
     رأس مال المرتجع = تكلفة الحبة × الحبات المرتجعة
     ربح المرتجع     = ربح الحبة × الحبات المرتجعة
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

  function num(v) {
    var s = String(v == null ? '' : v).replace(/[٠-٩]/g, function (d) { return '٠١٢٣٤٥٦٧٨٩'.indexOf(d); }).replace(/[٫,]/g, '.');
    var n = parseFloat(s);
    return isFinite(n) ? n : 0;
  }
  function r2(n) { return Math.round((n + 1e-9) * 100) / 100; }
  function fm(n) { return r2(n).toFixed(2); }
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; }); }

  /* ---------- الحساب (دالة نقية قابلة للاختبار) ---------- */
  function compute(it) {
    var bags = num(it.bags), perBag = num(it.perBag), price = num(it.price);
    var buyCarton = it.buy === UNIT_CARTON;
    var piecesPerUnit = buyCarton ? bags * perBag : perBag;
    var costPiece = piecesPerUnit > 0 ? price / piecesPerUnit : 0;
    var sellFor = num(it.sellFor) > 0 ? num(it.sellFor) : 1;
    var sellPiece = num(it.sell) / sellFor;
    var profitPiece = sellPiece - costPiece;
    var qty = num(it.qty), retPieces = 0;
    if (it.retUnit === UNIT_CARTON) retPieces = qty * bags * perBag;
    else if (it.retUnit === UNIT_BAG) retPieces = qty * perBag;
    else retPieces = qty;
    var negative = profitPiece < 0;
    var cap = costPiece * retPieces;
    var prf = (negative ? 0 : profitPiece) * retPieces;
    return {
      piecesPerUnit: piecesPerUnit, costPiece: costPiece, sellPiece: sellPiece, profitPiece: profitPiece,
      retPieces: retPieces, cap: r2(cap), profit: r2(prf), total: r2(r2(cap) + r2(prf)),
      negativeProfit: negative && num(it.sell) > 0, ready: piecesPerUnit > 0 && price > 0 && retPieces > 0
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
          '<div class="rc-full"><label>الصنف اشتريتيه بـ</label>' +
            '<select class="rc-buy"><option value="carton">كرتون</option><option value="bag">كيس / علبة (بدون كرتون)</option></select></div>' +
          '<div><label class="rc-price-label">سعر شراء الكرتون (ريال)</label>' +
            '<input type="number" class="rc-price no-spin" inputmode="decimal" onwheel="this.blur()" placeholder="0.00" step="0.01"></div>' +
          '<div class="rc-bags-wrap"><label>كم كيس / علبة في الكرتون؟</label>' +
            '<input type="number" class="rc-bags no-spin" inputmode="decimal" onwheel="this.blur()" placeholder="0" step="1"></div>' +
          '<div><label>كم حبة في الكيس / العلبة؟</label>' +
            '<input type="number" class="rc-perbag no-spin" inputmode="decimal" onwheel="this.blur()" placeholder="0" step="1"></div>' +
          '<div><label>سعر بيع الحبة (ريال)</label>' +
            '<input type="number" class="rc-sell no-spin" inputmode="decimal" onwheel="this.blur()" placeholder="0.00" step="0.01"></div>' +
          '<div><label>السعر المكتوب لكم حبة؟</label>' +
            '<input type="number" class="rc-sellfor no-spin" inputmode="decimal" onwheel="this.blur()" value="1" step="1">' +
            '<div class="rc-hint">مثال: «حبتين بريال» اكتبي سعر البيع 1 ولكم حبة 2</div></div>' +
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

  /* يضبط الحقول ووحدات المرتجع حسب طريقة الشراء */
  Calc.prototype.syncUnits = function (box) {
    var carton = box.querySelector('.rc-buy').value === UNIT_CARTON;
    box.querySelector('.rc-price-label').textContent = carton ? 'سعر شراء الكرتون (ريال)' : 'سعر شراء الكيس / العلبة (ريال)';
    box.querySelector('.rc-bags-wrap').style.display = carton ? '' : 'none';
    var sel = box.querySelector('.rc-retunit'), prev = sel.value;
    var opts = carton ? [UNIT_CARTON, UNIT_BAG, UNIT_PIECE] : [UNIT_BAG, UNIT_PIECE];
    sel.innerHTML = opts.map(function (u) { return '<option value="' + u + '">' + UNIT_LABEL[u] + '</option>'; }).join('');
    sel.value = opts.indexOf(prev) >= 0 ? prev : opts[0];
  };

  Calc.prototype.read = function (box) {
    var q = function (c) { return box.querySelector(c).value; };
    return {
      name: q('.rc-name').trim(), buy: q('.rc-buy'), price: q('.rc-price'), bags: q('.rc-bags'),
      perBag: q('.rc-perbag'), sell: q('.rc-sell'), sellFor: q('.rc-sellfor'), qty: q('.rc-qty'), retUnit: q('.rc-retunit')
    };
  };

  function row(label, val, cls) { return '<div class="rc-row' + (cls ? ' ' + cls : '') + '"><span>' + label + '</span><b>' + val + '</b></div>'; }

  Calc.prototype.recalc = function () {
    var self = this, tc = 0, tp = 0, any = false;
    this.list.querySelectorAll('[data-rc-item]').forEach(function (box) {
      var it = self.read(box), c = compute(it), res = box.querySelector('.rc-res');
      if (!c.ready) {
        res.innerHTML = '<span style="color:#8a7d76;">أكملي سعر الشراء والتعبئة والكمية المرتجعة ليظهر الحساب.</span>';
        return;
      }
      any = true; tc += c.cap; tp += c.profit;
      res.innerHTML =
        row('عدد الحبات في ' + (it.buy === UNIT_CARTON ? 'الكرتون' : 'الكيس / العلبة'), r2(c.piecesPerUnit)) +
        row('تكلفة الحبة', fm(c.costPiece) + ' ريال') +
        row('ربح الحبة', fm(c.negativeProfit ? c.profitPiece : Math.max(0, c.profitPiece)) + ' ريال') +
        row('عدد الحبات المرتجعة', r2(c.retPieces)) +
        row('رأس مال المرتجع', fm(c.cap) + ' ريال') +
        row('ربح المرتجع', fm(c.profit) + ' ريال') +
        row('قيمة المرتجع', fm(c.total) + ' ريال', 'rc-sum') +
        (c.negativeProfit ? '<div class="rc-warn">⚠️ سعر البيع أقل من التكلفة، فلم يُحسب ربح لهذا الصنف. تأكدي من الأرقام.</div>' : '');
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
