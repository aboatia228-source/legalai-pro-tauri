/**
 * قياس جودة «مواد ومراجع ذات صلة» قبل/بعد إصلاح بناء الاستعلام.
 *
 * قبل: عنوان القالب + أول 600 حرف من المتن (الطريقة القديمة).
 * بعد: العنوان بوزن أعلى + كلمات مفتاحية مستخرجة (`relatedForTemplate`).
 *
 * المقياس: نسبة النتايج اللي فيها كلمة من العنوان (`titleRelevance`) — مقياس
 * صريح ومتواضع، مش بديل عن تقييم بشري.
 *
 * التشغيل: npx tsx scripts/test-related-quality.ts
 */

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { searchAsync } from '../src/lib/judicial/retrieval/search';
import { relatedForTemplate, titleRelevance } from '../src/lib/judicial/retrieval/related';
import { keyTerms } from '../src/lib/judicial/retriever';

const file = JSON.parse(
  readFileSync(join(process.cwd(), 'src', 'data', 'request-templates-office-style.json'), 'utf8'),
) as { templates: Array<{ id: string; title: string; body_with_fields?: string }> };

const PICKS = [
  'OFF-023', // طلب تسوية منازعات أسرية
  'OFF-011', // طلب تصالح أمام النيابة
  'OFF-018', // إعلان بالأمر الوقتي بالولاية التعليمية
  'OFF-025', // إعلان الورثة بالجلسة
  'OFF-026', // طلب حر
];

let beforeSum = 0;
let afterSum = 0;
let count = 0;

for (const id of PICKS) {
  const template = file.templates.find((item) => item.id === id);
  if (!template) continue;
  const body = template.body_with_fields ?? '';

  // الطريقة القديمة: نص واحد فيه العنوان وأول 600 حرف.
  const legacyQuery = `${template.title}\n${body.slice(0, 600)}`;
  const legacy = await searchAsync(legacyQuery, { limit: 6 });
  const legacyRelevance = titleRelevance(legacy.hits, keyTerms(template.title, 8));

  // الطريقة الجديدة.
  const fixed = await relatedForTemplate({ title: template.title, body }, 6);
  const fixedRelevance = titleRelevance(fixed.hits, fixed.titleTerms);

  beforeSum += legacyRelevance;
  afterSum += fixedRelevance;
  count += 1;

  console.log(`${template.title}`);
  console.log(`  قبل: ${legacy.hits.length} نتيجة · صلة ${(legacyRelevance * 100).toFixed(0)}% · ${legacy.hits[0]?.citation.citationAr.slice(0, 50) ?? '—'}`);
  console.log(`  بعد: ${fixed.hits.length} نتيجة · صلة ${(fixedRelevance * 100).toFixed(0)}% · ${fixed.hits[0]?.citation.citationAr.slice(0, 50) ?? '—'}`);
}

const before = (beforeSum / Math.max(1, count)) * 100;
const after = (afterSum / Math.max(1, count)) * 100;
console.log(`\nمتوسط الصلة: ${before.toFixed(0)}% → ${after.toFixed(0)}%`);
if (after < before) {
  console.error('الجودة نزلت — ممنوع.');
  process.exit(1);
}
