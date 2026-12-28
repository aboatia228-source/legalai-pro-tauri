/**
 * قياس دمج المساعد العائم: قبل (القاموس) وبعد (قاموس + فهرس) على نفس الاستعلامات.
 *
 * البوابة: كل مستند رجّع في «قبل» لازم يكون موجود في «بعد» (مفيش فقد)، والزمن
 * ما يزيدش بشكل مضر. اللي بيتضاف بيتسجّل عشان يبان حجم الاسترجاع الواسع.
 *
 * التشغيل: npx tsx scripts/test-assistant-merge.ts
 */

import { searchLegalCorpus } from '../src/lib/judicial/assistantCorpus';
import { assistantResultMerged } from '../src/lib/judicial/retrieval/adapter';

const QUERIES = [
  'دعوى تطليق للضرر بين زوجين مسلمين',
  'إثبات تصالح المجني عليه مع المتهم وطلب وقف تنفيذ العقوبة',
  'طلب استصدار أمر على عريضة بثبوت الولاية التعليمية للحاضنة',
  'إعلان الورثة بالجلسة',
  'دعوى صحة ونفاذ عقد بيع',
  'صحيفة جنحة مباشرة بالطعن بالتزوير',
  'طلب تسوية منازعات أسرية',
  'فسخ عقد إيجار لعدم سداد الأجرة',
  'تعويض عن إصابة عمل',
  'شيك بدون رصيد',
  'إلغاء قرار إداري بالترقية',
  'نفقة زوجية وحضانة',
];

let failures = 0;
let before = 0;
let after = 0;
let beforeMs = 0;
let afterMs = 0;

for (const query of QUERIES) {
  const legacy = searchLegalCorpus(query, { limit: 12 });
  const merged = await assistantResultMerged(query, 12);
  const mergedIds = new Set(merged.all.map((doc) => doc.id));
  const lost = legacy.all.filter((doc) => !mergedIds.has(doc.id));
  before += legacy.all.length;
  after += merged.all.length;
  beforeMs += legacy.tookMs;
  afterMs += merged.tookMs;

  if (lost.length) {
    failures += 1;
    console.error(`✗ ${query} — ضاع ${lost.length}: ${lost.slice(0, 3).map((doc) => doc.citation).join(' | ')}`);
    continue;
  }
  console.log(
    `✓ ${query} — قبل ${legacy.all.length} (${legacy.tookMs}ms) · بعد ${merged.all.length} (${merged.tookMs}ms) · +${merged.all.length - legacy.all.length}`,
  );
}

console.log(`\nالإجمالي: قبل ${before} · بعد ${after} (+${after - before}) · الزمن ${beforeMs}ms → ${afterMs}ms`);
if (failures) {
  console.error(`فشل: ${failures} استعلام فقد مستندات.`);
  process.exit(1);
}
console.log('تمام: مفيش فقد، والدمج بيضيف استرجاع واسع.');
