/**
 * قياس الفهرس مقابل المسار القديم (مش بوابة فشل — قياس).
 *
 * بيسأل نفس الاستعلامات على الاتنين ويقيس: التغطية (نسبة نتايج القديم اللي
 * الفهرس لقيها)، والسرعة، وعدد النتايج. الأرقام دي هي اللي بتحدد إذا كان
 * الفهرس جاهز يبقى المسار الأساسي.
 *
 * التشغيل: npx tsx scripts/test-retrieval-index.ts
 */

import { search, searchAsync } from '../src/lib/judicial/retrieval/search';

const QUERIES = [
  'دعوى تطليق للضرر بين زوجين مسلمين',
  'إثبات تصالح المجني عليه مع المتهم وطلب وقف تنفيذ العقوبة',
  'طلب استصدار أمر على عريضة بثبوت الولاية التعليمية للحاضنة',
  'إعلان الورثة بالجلسة',
  'دعوى صحة ونفاذ عقد بيع',
  'فسخ عقد إيجار لعدم سداد الأجرة',
  'تعويض عن إصابة عمل',
  'شيك بدون رصيد',
  'إلغاء قرار إداري بالترقية',
  'نفقة زوجية وحضانة',
];

let covered = 0;
let total = 0;
let legacyMs = 0;
let indexMs = 0;

for (const query of QUERIES) {
  const before = search(query, { limit: 12 });
  const after = await searchAsync(query, { limit: 12 });
  const afterIds = new Set(after.hits.map((hit) => hit.citation.id));
  const overlap = before.hits.filter((hit) => afterIds.has(hit.citation.id)).length;
  const ratio = before.hits.length ? overlap / before.hits.length : 1;
  covered += overlap;
  total += before.hits.length;
  legacyMs += before.tookMs;
  indexMs += after.tookMs;
  console.log(
    `${ratio === 1 ? '=' : ratio >= 0.5 ? '~' : '!'} ${query} — القديم ${before.hits.length} (${before.tookMs}ms) · الفهرس ${after.hits.length} (${after.tookMs}ms) · مشترك ${overlap}`,
  );
}

console.log(`\nالتغطية: ${covered}/${total} (${((covered / Math.max(1, total)) * 100).toFixed(0)}%) · القديم ${legacyMs}ms · الفهرس ${indexMs}ms`);
