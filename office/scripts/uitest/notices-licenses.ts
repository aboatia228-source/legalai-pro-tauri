/**
 * إشعارات المكتبات اللي بتتشحن جوه البرنامج: كل مكوّن خارجي ليه إشعار
 * بترخيصه. النهارده البرنامج بيشحن ZXing (كاميرا الربط) بس.
 *
 * محرّك الموديل المحلي (llama.cpp) وموديل Qwen3-4B اتشالوا بقرار 29 ديسمبر
 * 2026 — الذكاء بقى أونلاين على OpenAI، ومفيش موديل بيتشحن. الإشعار واجب على
 * اللي بيتشحن بس، فالمطلوب هنا بقى: لو حاجة محلية رجعت تتشحن، إشعارها يرجع
 * معاها؛ ولو مفيش، الإشعارات دي متبقاش معلّقة على الفاضي.
 */
import { THIRD_PARTY_NOTICES, THIRD_PARTY_LICENSE_TEXTS } from '../../src/legal/thirdPartyNotices';
import { JUDICIAL_AI_NOTICES } from '../../src/judicial-ai/notices';

const names = THIRD_PARTY_NOTICES.map((n) => n.name.toLowerCase()).join(' | ');

let failures = 0;
const check = (label: string, ok: boolean, detail = '') => {
  if (ok) console.log(`PASS  ${label}${detail ? ' — ' + detail : ''}`);
  else {
    failures += 1;
    console.log(`FAIL  ${label} — ${detail}`);
  }
};

check('١ إشعار ZXing موجود', names.includes('zxing'));
// ٢ و٣: محرّك/موديل محلي مش بيتشحن دلوقتي (قرار 29 ديسمبر 2026). الاختبار
// بيتأكد من الاتنين مع بعض: مفيش محرّك ← مفيش إشعار معلّق، ومحرّك موجود ←
// إشعاراته معاه. الحالتين مقبولتين، والناقص في كل حالة هو اللي بيفشل.
const localEngineShipped = JUDICIAL_AI_NOTICES.length > 0;
check(
  localEngineShipped ? '٢ إشعار llama.cpp موجود (محرّك محلي بيتشحن)' : '٢ مفيش إشعار llama.cpp معلّق بلا محرّك',
  localEngineShipped ? names.includes('llama.cpp') : !names.includes('llama.cpp'),
  localEngineShipped ? '' : 'الموديل المحلي اتشال بقرار 29 ديسمبر 2026'
);
check(
  localEngineShipped ? '٣ إشعار موديل Qwen موجود (موديل بيتشحن)' : '٣ مفيش إشعار Qwen معلّق بلا موديل',
  localEngineShipped ? names.includes('qwen') : !names.includes('qwen'),
  localEngineShipped ? '' : 'الذكاء أونلاين على OpenAI'
);

for (const notice of THIRD_PARTY_NOTICES) {
  check(`٤ ترخيص «${notice.name}» ليه نص معروض`, Boolean(THIRD_PARTY_LICENSE_TEXTS[notice.license]), notice.license);
  check(`٥ «${notice.name}» ليه رابط`, /^https:\/\//.test(notice.url), notice.url);
  check(`٦ «${notice.name}» ليه سطر حقوق`, String(notice.copyright || '').trim().length > 0, notice.copyright);
}

console.log(
  failures === 0
    ? `NOTICES_OK zxing=yes local_engine=${localEngineShipped ? 'yes' : 'no'}`
    : `NOTICES_FAILED ${failures}`
);
process.exit(failures === 0 ? 0 : 1);
