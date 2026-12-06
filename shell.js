/* القائمة الجانبية + صفحة «بانتظار اطلاعك»: تُبنى تلقائياً من أيقونات كل صفحة ولا تغيّر أي منطق قائم */
(function () {
  var MQ = window.matchMedia('(min-width:900px)'), sig = '', active = 'home', timer = null, lastLoad = 0, q = '';
  var visitN = 0, collapsed = false; try { collapsed = localStorage.getItem('shellCollapsed') === '1'; } catch (e) {}
  function setCollapsed(v) { collapsed = v; try { localStorage.setItem('shellCollapsed', v ? '1' : '0'); } catch (e) {} build(); }
  var CHEV_SVG = '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M9 6l6 6-6 6"/></svg>';
  var HIDE_SVG = '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="4" width="18" height="16" rx="2"/><path d="M15 4v16"/><path d="M8 9l3 3-3 3"/></svg>';
  var MENU_SVG = '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M4 7h16M4 12h16M4 17h16"/></svg>';
  var REFRESH_SVG = '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M20 11a8 8 0 1 0-2.3 5.7"/><path d="M20 4v7h-7"/></svg>';
  /* تحديث الصفحة: يُفرغ الكاش المؤقت لملفات الصفحة (السكربتات والأنماط) ثم يعيد التحميل، فتظهر آخر نسخة دون الحاجة لإجراء يدوي */
  function hardRefresh(btn) {
    if (btn.dataset.busy) return; btn.dataset.busy = '1';
    var lb = btn.querySelector('span'); if (lb) lb.textContent = 'جارٍ التحديث...';
    var urls = [location.href.split('#')[0]];
    [].forEach.call(document.querySelectorAll('script[src], link[rel="stylesheet"][href]'), function (n) { var u = n.src || n.href; if (u && u.indexOf(location.origin) === 0) urls.push(u); });
    var jobs = urls.map(function (u) { return fetch(u, { cache: 'reload' }).catch(function () {}); });
    try { if (window.caches && caches.keys) jobs.push(caches.keys().then(function (ks) { return Promise.all(ks.map(function (k) { return caches.delete(k); })); }).catch(function () {})); } catch (e) {}
    var done = false, go = function () { if (done) return; done = true; location.reload(); };
    Promise.all(jobs).then(go, go); setTimeout(go, 6000);
  }
  var PREF = ['المبيعات والمالية', 'الإشعارات', 'بطاقات التحفيز', 'المهام والوثائق', 'البيانات والإرشادات'];
  function centerGroup(k) {
    if (/^إشعار/.test(k)) return 'الإشعارات';
    if (/بطاقات التحفيز/.test(k)) return 'بطاقات التحفيز';
    if (/الأسعار|البيع|الفواتير|المرتجعة|طلبات/.test(k)) return 'المبيعات والمالية';
    if (/بياناتي|الأسئلة/.test(k)) return 'البيانات والإرشادات';
    return 'المهام والوثائق';
  }
  var HOME_SVG = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M3 11.5 12 4l9 7.5"/><path d="M5.5 10v10h13V10"/></svg>';
  function $(id) { return document.getElementById(id); }
  function norm(s) { return String(s || '').replace(/[\u064B-\u0652\u0640]/g, '').replace(/[أإآ]/g, 'ا').replace(/ة/g, 'ه').replace(/ى/g, 'ي').trim(); }
  function hid(el, stop) { for (; el && el !== stop; el = el.parentElement) if (el.classList.contains('hidden') || el.style.display === 'none') return true; return false; }
  function homeEl() { return $('adminHomeView') || $('homeView'); }
  function isHome() { var h = homeEl(); return !!h && !h.classList.contains('hidden'); }
  function goHome() {
    if (typeof showView === 'function' && $('homeView')) showView('homeView');
    else if (typeof showAdminTab === 'function') showAdminTab();
  }
  function el(tag, cls, txt) { var e = document.createElement(tag); if (cls) e.className = cls; if (txt !== undefined) e.textContent = txt; return e; }
  function mark() {
    [].forEach.call(document.querySelectorAll('#shellSide .sh-i'), function (n) { n.classList.toggle('on', isHome() ? n.dataset.k === 'home' : n.dataset.k === active); });
  }
  function filter() {
    var nq = norm(q), g = null, any = false;
    [].forEach.call(document.querySelectorAll('#shellSide nav > *'), function (n) {
      if (n.classList.contains('sh-g')) { if (g) g.style.display = any || !nq ? '' : 'none'; g = n; any = false; return; }
      var show = !nq || (n.dataset.k !== 'home' && norm(n.dataset.k).indexOf(nq) > -1);
      n.style.display = show ? '' : 'none'; if (show) any = true;
    });
    if (g) g.style.display = any || !nq ? '' : 'none';
  }
  function frame(dash) {
    var side = $('shellSide'); if (side) return side;
    side = el('aside'); side.id = 'shellSide';
    var br = el('div', 'sh-brand'), logo = $('brandLogo');
    if (logo && logo.src) { var im = el('img'); im.src = logo.src; im.alt = ''; br.appendChild(im); }
    br.appendChild(el('span', '', ((dash.querySelector('.topbar .brand') || {}).textContent || '').trim())); side.appendChild(br);
    var sb = el('div', 'sh-q'), inp = el('input'); inp.type = 'search'; inp.placeholder = 'ابحثي عن قسم...'; inp.autocomplete = 'off';
    inp.oninput = function () { q = inp.value; filter(); }; sb.appendChild(inp); side.appendChild(sb);
    side.appendChild(el('nav'));
    var ft = el('div', 'sh-foot'), hl = el('button', 'sh-hidelink');
    hl.type = 'button'; hl.innerHTML = HIDE_SVG; hl.appendChild(el('span', '', 'إخفاء القائمة')); hl.onclick = function () { setCollapsed(true); };
    var rf = el('button', 'sh-hidelink sh-refresh');
    rf.type = 'button'; rf.title = 'تحديث الصفحة لآخر نسخة'; rf.innerHTML = REFRESH_SVG; rf.appendChild(el('span', '', 'تحديث الصفحة'));
    rf.onclick = function () { hardRefresh(rf); };
    ft.appendChild(rf); ft.appendChild(hl);
    side.appendChild(ft); document.body.appendChild(side);
    var ov = el('div'); ov.id = 'shellOv'; ov.onclick = closeDrawer; document.body.appendChild(ov); return side;
  }
  function closeDrawer() { document.body.classList.remove('shell-open'); }
  function burger(dash) {
    var br = dash.querySelector('.topbar .brand'); if (!br || $('shellBurger')) return;
    var b = el('button'); b.id = 'shellBurger'; b.type = 'button'; b.setAttribute('aria-label', 'القائمة'); b.innerHTML = MENU_SVG;
    b.onclick = function (e) { e.preventDefault(); e.stopPropagation(); document.body.classList.toggle('shell-open'); };
    br.insertBefore(b, br.firstChild);
  }
  function showBtn() {
    var b = $('shellShow'); if (b) return b;
    b = el('button', 'sh-show'); b.id = 'shellShow'; b.type = 'button'; b.title = 'إظهار القائمة الجانبية';
    b.innerHTML = MENU_SVG; b.appendChild(el('span', '', 'القائمة')); b.onclick = function () { setCollapsed(false); };
    document.body.appendChild(b); return b;
  }
  function homeBox() {
    var b = $('shellHome'); if (b) return b;
    var host = $('adminHomeView') ? document.querySelector('#adminHomeView .wrap') : $('homeView');
    if (!host) return null;
    b = el('div'); b.id = 'shellHome'; b.appendChild(el('h3', '', 'بانتظار اطلاعك'));
    b.appendChild(el('div', 'sh-m')); b.appendChild(el('div', 'sh-at')); b.appendChild(el('div', 'sh-em'));
    var ref = $('announceBanner') || host.querySelector('h2');
    if (ref && ref.parentNode === host) host.insertBefore(b, ref.nextSibling); else host.insertBefore(b, host.firstChild);
    return b;
  }
  function renderHome(items) {
    var b = homeBox(); if (!b) return;
    var m = b.querySelector('.sh-m'); m.innerHTML = '';
    items.filter(function (i) { return i.n; }).forEach(function (i) {
      var c = el('div', 'sh-mc'), s = el('small', '', i.k), n = el('b', '', i.n); c.appendChild(s); c.appendChild(n);
      c.onclick = function () { active = i.k; i.b.click(); mark(); }; m.appendChild(c);
    });
    addVisitCard(m);
    updEmpty();
  }
  function addVisitCard(m) {
    var old = m.querySelector('.sh-mc.new'); if (old) old.remove();
    if (!visitN) return;
    var c = el('div', 'sh-mc new'), s = el('small', '', 'تقارير بانتظار التوقيع'), n = el('b', '', visitN);
    c.appendChild(s); c.appendChild(n);
    c.onclick = function () {
      var btn = [].slice.call(document.querySelectorAll('#dashScreen .icon-btn')).filter(function (b) { var l = b.querySelector('.label'); return l && /تقرير الزيارة|تقارير الزيارة/.test(l.textContent); })[0];
      if (btn) { active = 'تقرير الزيارة'; btn.click(); mark(); }
      else { var at = document.querySelector('#shellHome .sh-at'); if (at) at.scrollIntoView({ behavior: 'smooth' }); }
    };
    m.appendChild(c);
  }
  function updEmpty() {
    var b = $('shellHome'); if (!b) return;
    var has = b.querySelector('.sh-mc') || b.querySelector('.sh-ac') || b.querySelector('.sh-grp') ||  ($('toSignBanner') && $('toSignBanner').children.length);
    var em = b.querySelector('.sh-em'); em.innerHTML = '';
    if (!has) em.appendChild(el('div', 'sh-empty', 'لا يوجد.'));
  }
  var REM_KEY = 'shellRemindedAt';
  function remMap() { try { return JSON.parse(localStorage.getItem(REM_KEY) || '{}') || {}; } catch (e) { return {}; } }
  function remMark(k) { var m = remMap(); m[k] = Date.now(); try { localStorage.setItem(REM_KEY, JSON.stringify(m)); } catch (e) {} }
  function remLabel(btn, done, many) { btn.className = 'sh-rem' + (done ? ' done' : ''); btn.textContent = done ? '✔ أُرسل' : (many ? '📲 تذكير بالكل' : '📲 تذكير'); }
  function remText(it, name) {
    var pl = it.n > 1;
    var what = it.kind === 'visit' ? (pl ? 'تقارير الزيارة' : 'تقرير الزيارة') : (it.kind === 'mixed' ? 'إشعارات وتقارير زيارة' : (pl ? 'الإشعارات' : 'الإشعار'));
    return 'السلام عليكم ورحمة الله وبركاته\n\n' +
      'نفيدكم بأن ' + what + ' بانتظار توقيعكم في نظام وحدة المقاصف، ونأمل التكرم بالدخول إلى النظام وتوقيعه في أقرب وقت ممكن.\n\nشاكرين لكم تعاونكم.';
  }
  function remindBtn(it) {
    var btn = el('button'), k = it.key || (it.kind + ':' + it.center + ':' + (it.date || ''));
    btn.type = 'button'; remLabel(btn, !!remMap()[k], it.n > 1);
    btn.onclick = function () {
      var win = window.open('', '_blank');
      btn.disabled = true;
      Promise.resolve(rsLoadDirectors_()).then(function (list) {
        var dirs = rsMatchDirectors_(it.center, list || []), d = dirs[0] || null;
        var phone = vrWaPhone_(d && d.phone ? d.phone : '');
        if (!phone) {
          var typed = prompt('لم يُعثر على رقم مديرة ' + it.center + '، اكتبي رقم جوالها (05xxxxxxxx):') || '';
          phone = vrWaPhone_(typed);
        }
        if (!phone) { if (win) win.close(); alert('لم يُرسل التذكير: رقم الجوال غير صحيح.'); return; }
        var url = 'https://wa.me/' + phone + '?text=' + encodeURIComponent(remText(it, d && d.name));
        if (win) win.location.href = url; else window.open(url, '_blank');
        remMark(k); remLabel(btn, true, it.n > 1);
      }).catch(function () { if (win) win.close(); alert('تعذّر تجهيز التذكير، حاولي مرة أخرى.'); })
        .then(function () { btn.disabled = false; });
    };
    return btn;
  }
  var attItems = [], attTab = 'all';
  function ad(n) { return typeof toArabicDigits === 'function' ? toArabicDigits(String(n)) : String(n); }
  function centerBase(n) {
    return String(n || '')
      .replace(/\s*[(（]\s*(الفترة|فترة)?\s*(ال)?(صباحي|مسائي|عصري)[ةه]?[^)）]*[)）]\s*$/, '')
      .replace(/\s*[-–—]\s*(الفترة|فترة)\s*.*$/, '')
      .replace(/\s*[-–—]\s*(ال)?(صباحي|مسائي|عصري)[ةه]?.*$/, '')
      .replace(/\s+/g, ' ').trim();
  }
  function centerPeriod(n) {
    n = String(n || ''); var m = /صباح/.test(n), e = /مسائ|عصر/.test(n);
    return m && e ? 'صباحية ومسائية' : (e ? 'مسائية' : (m ? 'صباحية' : ''));
  }
  function hashKey(a) { var h = 5381, t = a.join('|'); for (var i = 0; i < t.length; i++) h = ((h << 5) + h + t.charCodeAt(i)) | 0; return String(h); }
  function renderAttention() {
    var b = $('shellHome'); if (!b) return;
    var at = b.querySelector('.sh-at'); at.innerHTML = '';
    var unseenOf = function (i) { return !(i.seen || []).length; };
    var nUn = attItems.filter(unseenOf).length, nSeen = attItems.length - nUn;
    if (attItems.length) {
      var tabs = el('div', 'sh-tabs');
      [['all', 'الكل', attItems.length], ['unseen', 'لم يتم الاطلاع', nUn], ['seen', 'اطُّلع ولم يوقّع', nSeen]].forEach(function (t) {
        var tb = el('button', 'sh-tab' + (attTab === t[0] ? ' on' : ''), t[1] + ' ' + ad(t[2])); tb.type = 'button';
        tb.onclick = function () { attTab = t[0]; renderAttention(); }; tabs.appendChild(tb);
      });
      at.appendChild(tabs);
    }
    var shown = attItems.filter(function (i) { return attTab === 'all' || (attTab === 'unseen' ? unseenOf(i) : !unseenOf(i)); });
    var by = {}, order = [];
    shown.forEach(function (i) { var k = i.center || '—'; if (!by[k]) { by[k] = []; order.push(k); } by[k].push(i); });
    order.sort(function (x, y) {
      var ux = by[x].some(unseenOf) ? 0 : 1, uy = by[y].some(unseenOf) ? 0 : 1;
      return ux - uy || by[y].length - by[x].length || centerBase(x).localeCompare(centerBase(y), 'ar');
    });
    var canRemind = typeof rsLoadDirectors_ === 'function' && typeof rsMatchDirectors_ === 'function' && typeof vrWaPhone_ === 'function';
    order.forEach(function (center) {
      var list = by[center].slice().sort(function (x, y) { return (unseenOf(y) ? 1 : 0) - (unseenOf(x) ? 1 : 0); });
      var g = el('div', 'sh-grp'), h = el('div', 'sh-gh');
      h.appendChild(el('span', 'sh-gn', centerBase(center) || center));
      var per = centerPeriod(center); if (per) h.appendChild(el('span', 'sh-bd sh-bp', per));
      h.appendChild(el('span', 'sh-cnt', ad(list.length) + ' معلّقة'));
      if (center !== '—' && canRemind) {
        var kinds = {}; list.forEach(function (i) { kinds[i.kind] = 1; });
        var kk = Object.keys(kinds);
        h.appendChild(remindBtn({ center: center, kind: kk.length > 1 ? 'mixed' : kk[0], n: list.length, key: 'grp:' + center + ':' + hashKey(list.map(function (i) { return i.key; }).sort()) }));
      }
      g.appendChild(h);
      list.forEach(function (it) {
        var row = el('div', 'sh-it');
        var type = String(it.title || '').replace(/\s*بانتظار توقيع.*$/, '');
        row.appendChild(el('span', 'sh-bd ' + (it.kind === 'visit' ? 'sh-bv' : 'sh-bn'), type));
        var sn = it.seen || [];
        if (!sn.length) row.appendChild(el('span', 'sh-st sh-no', '👁 لم يتم الاطلاع بعد'));
        else {
          var x = sn[0], p = String(x.at || '').split(' '), d = p[0] && typeof toHijriStr === 'function' ? toHijriStr(p[0]) + (p[1] ? ' ' + p[1] : '') : '';
          row.appendChild(el('span', 'sh-st sh-ok', '👁 ' + x.who + (d ? ' · ' + d : '')));
        }
        g.appendChild(row);
      });
      at.appendChild(g);
    });
    if (attItems.length && !shown.length) at.appendChild(el('div', 'sh-empty', 'لا يوجد في هذا التبويب.'));
    updEmpty();
  }
  function loadAttention() {
    if (!$('adminHomeView') || typeof callApi !== 'function' || Date.now() - lastLoad < 30000) return;
    lastLoad = Date.now();
    callApi('getAdminAttention', { _t: Date.now() }).then(function (r) {
      var b = $('shellHome'); if (!b || !r || !r.ok) return;
      visitN = Number(r.visitTotal) || 0; addVisitCard(b.querySelector('.sh-m'));
      attItems = r.items || []; renderAttention();
      updEmpty();
    }).catch(function () {});
  }
  function build() {
    timer = null;
    var dash = $('dashScreen'), vis = !!dash && !dash.classList.contains('hidden'), desk = MQ.matches;
    var on = vis && desk && !collapsed, mob = vis && !desk;
    document.body.classList.toggle('shell-on', on);
    document.body.classList.toggle('shell-off', vis && desk && collapsed);
    document.body.classList.toggle('shell-mob', mob);
    if (!mob) closeDrawer();
    if (vis && desk && collapsed) showBtn();
    if (mob) burger(dash);
    if (!on && !mob) return;
    var home = homeEl(); if (!home) return;
    var items = [].slice.call(dash.querySelectorAll('.icon-btn')).filter(function (b) { return !hid(b, home) && !b.closest('#shellHome'); }).map(function (b) {
      var bd = b.querySelector('.badge'), ic = b.querySelector('.ic'), lb = b.querySelector('.label'), k = lb ? lb.textContent.trim() : '';
      var sec = b.closest('.ah-sec'), gh = sec && sec.querySelector('h3');
      return { b: b, k: k, svg: ic ? ic.innerHTML : '', n: bd && !bd.classList.contains('hidden') ? bd.textContent.trim() : '', g: gh ? gh.textContent.trim() : centerGroup(k) };
    });
    var s = items.map(function (i) { return i.k + ':' + i.n + ':' + i.g; }).join(',');
    var side = frame(dash);
    if (s !== sig) {
      sig = s;
      var nav = side.querySelector('nav'); nav.innerHTML = '';
      var add = function (k, svg, n, fn) {
        var d = el('div', 'sh-i'); d.dataset.k = k;
        var c = el('span', 'sh-c'); c.innerHTML = svg; d.appendChild(c); d.appendChild(el('span', '', k === 'home' ? 'الرئيسية' : k));
        if (n) d.appendChild(el('em', 'sh-b', n));
        d.onclick = function () { active = k; closeDrawer(); fn(); mark(); window.scrollTo(0, 0); }; nav.appendChild(d);
      };
      add('home', HOME_SVG, '', goHome);
      var order = [], by = {};
      items.forEach(function (i) { if (!by[i.g]) { by[i.g] = []; order.push(i.g); } by[i.g].push(i); });
      if (!$('adminHomeView')) order.sort(function (a, b) { return PREF.indexOf(a) - PREF.indexOf(b); });
      order.forEach(function (g) { nav.appendChild(el('div', 'sh-g', g)); by[g].forEach(function (i) { add(i.k, i.svg, i.n, function () { i.b.click(); }); }); });
      filter(); renderHome(items);
    }
    mark(); if (on && isHome()) loadAttention();
  }
  function later() { if (!timer) timer = setTimeout(build, 200); }
  document.addEventListener('DOMContentLoaded', function () {
    var dash = $('dashScreen'); if (!dash) return;
    new MutationObserver(later).observe(dash, { childList: true, subtree: true, attributes: true, attributeFilter: ['class', 'style'], characterData: true });
    dash.addEventListener('click', function (e) {
      var b = e.target.closest && e.target.closest('.icon-btn');
      if (b && !b.closest('#shellHome')) { var l = b.querySelector('.label'); if (l) active = l.textContent.trim(); later(); }
    });
    if (MQ.addEventListener) MQ.addEventListener('change', later);
    later();
  });
})();
