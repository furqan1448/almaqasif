/* يُبقي تسجيل الدخول محفوظًا على الجهاز (مثل صِلة): لا تُطلب كلمة المرور في كل مرة يُفتح فيها التطبيق.
   الصفحات تقرأ حالة الدخول من sessionStorage، فنستعيدها هنا قبل تشغيل أي كود بالصفحة، وننسخ كل تغيير عليها إلى localStorage.
   تسجيل الخروج (يحذف المفاتيح) يمسحها من الجهاز أيضًا. */
(function () {
  var KEYS = { maqasif_center: 1, maqasif_center_readonly: 1, maqasif_center_pw: 1,
               maqasif_masoula: 1, maqasif_masoula_email: 1, maqasif_masoula_center: 1,
               maqasif_admin: 1, maqasif_admin_pw: 1 };
  var P = '|mq:';
  try {
    var SS = window.sessionStorage, LS = window.localStorage;
    Object.keys(KEYS).forEach(function (k) {
      if (SS.getItem(k) === null) { var v = LS.getItem(P + k); if (v !== null) SS.setItem(k, v); }
    });
    var oSet = Storage.prototype.setItem, oRem = Storage.prototype.removeItem;
    Storage.prototype.setItem = function (k, v) {
      oSet.call(this, k, v);
      if (this === SS && KEYS[k]) { try { oSet.call(LS, P + k, String(v)); } catch (e) {} }
    };
    Storage.prototype.removeItem = function (k) {
      oRem.call(this, k);
      if (this === SS && KEYS[k]) { try { oRem.call(LS, P + k); } catch (e) {} }
    };
  } catch (e) {}
})();
