/* جسر ترحيل التخزين بين الأصل القديم (http://localhost:PORT) والأصل الجديد
   (http://app.localhost). الصفحة بتتحمّل جوه iframe مخفي من الأصل الجديد:
   - من غير باراميتر: بتقرا localStorage بتاع الأصل القديم وتبعته للأب.
   - ?seed=1: بتكتب مفتاح تجربة في الأصل القديم (اختبار الترحيل بس). */
(function () {
  var post = function (payload) {
    try {
      if (window.parent && window.parent !== window) window.parent.postMessage(payload, '*');
    } catch (e) {}
  };
  var params = null;
  try { params = new URLSearchParams(location.search); } catch (e) {}
  if (params && params.get('seed') === '1') {
    try { localStorage.setItem('legalai_test_draft', 'draft-123'); } catch (e) {}
    post({ type: 'legalai-origin-seeded' });
    document.title = 'ORIGIN_SEEDED';
    return;
  }
  var data = {};
  try {
    for (var i = 0; i < localStorage.length; i++) {
      var key = localStorage.key(i);
      if (key === null) continue;
      data[key] = localStorage.getItem(key);
    }
  } catch (e) {}
  post({ type: 'legalai-origin-dump', data: data });
  document.title = 'ORIGIN_DUMP keys=' + Object.keys(data).length;
})();
