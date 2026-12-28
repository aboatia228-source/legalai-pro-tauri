/**
 * بوابة تغطية الاسترجاع: الدمج ما بيضيّعش ولا نتيجة من طبقة الدقة، وبيضيف استرجاع واسع.
 *
 * الفرق بين البوابة دي وبوابة المطابقة (`test-retrieval-parity.ts`):
 *  - المطابقة: `search()` لازم تطلّع نفس نتايج الكود القديم بالحرف (طبقة الدقة).
 *  - التغطية: `searchAsync()` لازم تحتوي **كل** نتايج طبقة الدقة (مفيش فقد)
 *    وتضيف عليها من الفهرس (استرجاع واسع) — خصوصًا للاستعلامات اللي القاموس
 *    بيرجّع فيها صفر.
 *
 * التشغيل: npx tsx scripts/test-retrieval-coverage.ts
 */

import { search, searchAsync } from '../src/lib/judicial/retrieval/search';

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
let added = 0;

for (const query of QUERIES) {
  const precision = search(query, { limit: 12 });
  const merged = await searchAsync(query, { limit: 12 });
  const mergedIds = new Set(merged.hits.map((hit) => hit.citation.id));
  const lost = precision.hits.filter((hit) => !mergedIds.has(hit.citation.id));
  const extra = merged.hits.length - precision.hits.length;
  added += Math.max(0, extra);

  if (lost.length) {
    failures += 1;
    console.error(`✗ ${query} — ضاع ${lost.length} من طبقة الدقة: ${lost.slice(0, 4).map((hit) => hit.citation.id).join(', ')}`);
    continue;
  }
  const books = merged.bySource.book.length;
  const library = merged.bySource.library.length;
  console.log(`✓ ${query} — دقة ${precision.hits.length} · بعد الدمج ${merged.hits.length} (كتب ${books} · مكتبة ${library})`);
}

if (failures) {
  console.error(`\nفشل: ${failures} استعلام فقد نتايج من طبقة الدقة.`);
  process.exit(1);
}
console.log(`\nتمام: مفيش فقد من طبقة الدقة، والفهرس ضاف ${added} نتيجة استرجاع واسع.`);
