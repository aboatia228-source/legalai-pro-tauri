/**
 * بناء فهرس الاسترجاع على القرص (FTS5).
 *
 * التشغيل: npx tsx scripts/build-retrieval-index.ts [--no-books]
 * بيتشغّل في `npm run build` بعد نسخ الموسوعة، فالفهرس بيمشي مع نسخة المكتب.
 */

import { buildRetrievalIndex, defaultIndexPath } from '../src/lib/judicial/retrieval/build';

const includeBooks = !process.argv.includes('--no-books');

const summary = await buildRetrievalIndex(defaultIndexPath(), { includeBooks });
if (!summary.available) {
  console.error('SQLite/FTS5 مش متاح في الـruntime ده — البحث هيفضل على مسار الذاكرة.');
  process.exit(1);
}
console.log(
  `فهرس الاسترجاع: ${summary.docs} مستند — ${(summary.bytes / 1024 / 1024).toFixed(1)} ميجا — ${summary.indexPath}`,
);
console.log('بالمصدر:', JSON.stringify(summary.bySource));
