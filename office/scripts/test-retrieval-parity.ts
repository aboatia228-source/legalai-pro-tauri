/**
 * بوابة مطابقة الاسترجاع: الواجهة الموحّدة لازم تطلّع نفس نتايج المسارات القديمة بالحرف.
 *
 * المرحلة 0 بتحوّل كل المسارات على `retrieval/search.ts` من غير تغيير سلوك،
 * والسكربت ده هو الإثبات: بيشغّل استعلامات من الاستخدام الحقيقي على الكود
 * القديم (الموسوعة + المكتبة + الكتب + القاموس) وعلى الواجهة الموحّدة،
 * وبيفشل لو أي معرّف استشهاد ظهر أو اختفى أو اتغيّرت درجته.
 *
 * التشغيل: npx tsx scripts/test-retrieval-parity.ts
 */

import { searchLegalCorpus } from '../src/lib/judicial/assistantCorpus';
import { retrieve } from '../src/lib/judicial/retriever';
import { search } from '../src/lib/judicial/retrieval/search';
import { articleId, bookId, libraryId, parseCitationId } from '../src/lib/judicial/retrieval/citationId';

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

interface Snapshot {
  ids: string[];
  scores: Record<string, number>;
}

function legacySnapshot(query: string): Snapshot {
  const ids: string[] = [];
  const scores: Record<string, number> = {};

  const corpus = searchLegalCorpus(query, { limit: 12 });
  for (const hit of corpus.articles) {
    const id = articleId(hit.law, hit.number);
    if (!(id in scores)) ids.push(id);
    scores[id] = Math.round(hit.score * 1000) / 1000;
  }
  for (const hit of corpus.library) {
    const id = libraryId(hit.id);
    if (!(id in scores)) ids.push(id);
    scores[id] = Math.round(hit.score * 1000) / 1000;
  }
  for (const hit of corpus.books) {
    const parsed = parseCitationId(hit.id);
    const id = bookId(parsed.bookKey ?? hit.id, (hit as { page?: number }).page ?? parsed.page ?? 1);
    if (!(id in scores)) ids.push(id);
    scores[id] = Math.round(hit.score * 1000) / 1000;
  }

  const lexicon = retrieve(query);
  for (const article of lexicon.articles) {
    const id = articleId(article.code, article.number);
    if (!(id in scores)) ids.push(id);
    scores[id] = Math.round(article.score * 1000) / 1000;
  }
  return { ids, scores };
}

function unifiedSnapshot(query: string): Snapshot {
  const result = search(query, { limit: 12 });
  const ids = result.hits.map((hit) => hit.citation.id);
  const scores: Record<string, number> = {};
  for (const hit of result.hits) scores[hit.citation.id] = Math.round(hit.score * 1000) / 1000;
  return { ids, scores };
}

let failures = 0;
let checked = 0;

for (const query of QUERIES) {
  const legacy = legacySnapshot(query);
  const unified = unifiedSnapshot(query);
  checked += 1;

  const missing = legacy.ids.filter((id) => !(id in unified.scores));
  const extra = unified.ids.filter((id) => !(id in legacy.scores));
  const changed = legacy.ids
    .filter((id) => id in unified.scores && unified.scores[id] !== legacy.scores[id])
    .map((id) => `${id} (${legacy.scores[id]} → ${unified.scores[id]})`);

  const ok = missing.length === 0 && extra.length === 0 && changed.length === 0;
  if (!ok) {
    failures += 1;
    console.error(`✗ ${query}`);
    if (missing.length) console.error('  ناقص من الموحّد:', missing.slice(0, 6).join(', '));
    if (extra.length) console.error('  زيادة في الموحّد:', extra.slice(0, 6).join(', '));
    if (changed.length) console.error('  درجة اتغيّرت:', changed.slice(0, 6).join(', '));
  } else {
    console.log(`✓ ${query} — ${unified.ids.length} نتيجة`);
  }
}

if (failures) {
  console.error(`\nفشل: ${failures} من ${checked} استعلام ما طابقوش.`);
  process.exit(1);
}
console.log(`\nتمام: ${checked} استعلام كلهم مطابقين للكود القديم بالحرف.`);
