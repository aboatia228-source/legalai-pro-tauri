'use strict';
/**
 * قياسات الذاكرة في مكان واحد.
 *
 * الحراس (محرك الذكاء، بناء فهرس الموسوعة) كلهم بيسألوا نفس السؤال: فيه ذاكرة
 * كفاية قبل ما نبدأ شغل تقيل؟ نسخة مكررة في كل ملف كانت بتخلي الأرقام تختلف
 * من مكان لمكان.
 */
const os = require('node:os');

const MIB = 1024 * 1024;

/** الذاكرة الحرة فعليًا على الجهاز بالبايت (0 لو القراءة فشلت). */
function freeMemBytes() {
  try {
    return Number(os.freemem()) || 0;
  } catch {
    return 0;
  }
}

/** بايت ← ميجا مقرّبة، للعرض في السجل والتقارير. */
function toMb(bytes) {
  return Math.round(Number(bytes) / MIB);
}

module.exports = { MIB, freeMemBytes, toMb };
