/**
 * تحقق فعلي من كتب المرجعية بعد الدمج.
 *
 * بيسأل أسئلة حقيقية من كل كتاب، وبيتأكد إن:
 *  - النص رجع فعلًا من الفهرس (مش فاضي، وفيه كلمات السؤال).
 *  - الاستشهاد فيه اسم الكتاب ورقم صفحة داخل حدود الكتاب.
 *  - الصفحة الضعيفة (ثقة OCR أقل من ٦٠) ما دخلتش كدليل.
 *  - الاستشهاد بيرجع في نتيجة المساعد نفسها (searchLegalCorpus)، مش في وحدة الكتب بس.
 *
 * التشغيل: npx tsx scripts/test-books-index.ts
 */
import { bookCatalogue, booksStats, searchBooks, bookTerms, getBookById } from '../src/lib/judicial/booksCorpus';
import { arabicDigits } from '../src/lib/judicial/normalise';
import { searchLegalCorpus } from '../src/lib/judicial/assistantCorpus';

const QUERIES: Array<{ question: string; book: string }> = [
  { question: 'التعويض عن الضرر الأدبي في المسؤولية التقصيرية', book: 'civil-commentary' },
  { question: 'فسخ عقد البيع لعدم سداد الثمن', book: 'civil-commentary' },
  { question: 'شروط صحة اتفاق التحكيم واختيار المحكم الثالث', book: 'arbitration' },
  { question: 'تنفيذ الرؤية في مكان يشيع الطمأنينة في نفس الصغير', book: 'defense-encyclopedia' },
  { question: 'التصديق الناقص على المعاهدات', book: 'international-law' },
  { question: 'واجبات المحامي أمام المحكمة وأصول الحضور', book: 'law-practice' },
  { question: 'عقد مقاولة إنشاء مبنى إداري', book: 'golden-book' },
];

const catalogue = bookCatalogue();
if (!catalogue.length) {
  console.error('فهرس الكتب مش موجود — شغّل node scripts/build-books-index.cjs <مجلد الحزمة> أول.');
  process.exit(1);
}

console.log('الكتب:', catalogue.map((book) => `${book.title} (${book.indexedPages}/${book.pages} صفحة${book.weakOcr ? ' — ضعيف OCR' : ''})`).join(' | '));
console.log('الإجمالي:', JSON.stringify(booksStats()));

let failures = 0;
const fail = (message: string) => {
  failures += 1;
  console.error('  ✗', message);
};

for (const { question, book } of QUERIES) {
  const terms = bookTerms(question);
  const started = Date.now();
  const hits = searchBooks(terms, { limit: 3 });
  const took = Date.now() - started;
  console.log(`\n=== ${question} — ${took}ms — كلمات: ${terms.slice(0, 5).join(', ')}`);
  if (!hits.length) {
    fail('مفيش نتيجة');
    continue;
  }
  if (!hits.some((hit) => hit.law === book)) console.log(`  (ملاحظة: الكتاب المتوقع ${book} مش في التوب ٣)`);
  for (const hit of hits) {
    const meta = catalogue.find((item) => item.key === hit.law);
    if (!meta) fail(`كتاب غير معروف: ${hit.law}`);
    if (!hit.citation.includes(`ص ${arabicDigits(hit.page)}`)) {
      fail(`الاستشهاد مش فيه الصفحة: ${hit.citation}`);
    }
    if (hit.page < 1 || hit.page > (meta?.pages || 0)) fail(`رقم صفحة بره الكتاب: ${hit.page}`);
    if (hit.confidence < 60) fail(`صفحة ضعيفة دخلت كدليل: ${hit.citation} (ثقة ${hit.confidence})`);
    if (hit.text.trim().length < 80) fail(`نص قصير أو فاضي: ${hit.citation}`);
    // النص لازم يكون فيه كلمات السؤال اللي رجّحت الصفحة، وإلا يبقى الاسترجاع مش مبني على النص.
    const matched = terms.filter((term) => hit.text.includes(term));
    if (!matched.length) fail(`النص مفيهوش أي كلمة من السؤال: ${hit.citation}`);
    console.log(`  [${hit.citation}] ثقة ${hit.confidence} — ${hit.part || 'بلا باب'} — ${hit.termsMatched} كلمة — ${hit.text.trim().slice(0, 150).replace(/\s+/g, ' ')}`);
  }
}

// نفس الأسئلة من مسار المساعد: لازم صفحات الكتب ترجع جوّه result.all، ومعاها الاستشهاد.
console.log('\n=== مسار المساعد (searchLegalCorpus)');
for (const { question } of QUERIES.slice(0, 3)) {
  const started = Date.now();
  const result = searchLegalCorpus(question, { limit: 12 });
  const took = Date.now() - started;
  const bookHits = result.all.filter((hit) => hit.kind === 'book');
  console.log(`  ${question} — ${took}ms — ${result.all.length} مستند منهم ${bookHits.length} صفحة كتاب`);
  if (!bookHits.length) fail(`المساعد مرجّعش صفحات كتب: ${question}`);
  for (const hit of bookHits) console.log(`    - ${hit.citation}`);
}

// فتح الاستشهاد من المكتبة بالمعرّف.
const sample = searchBooks(bookTerms(QUERIES[0].question), { limit: 1 })[0];
if (sample) {
  const opened = getBookById(sample.id);
  console.log(`\n=== فتح الاستشهاد ${sample.id}: ${opened ? `صفحة ${opened.page} — ${opened.text.trim().slice(0, 120).replace(/\s+/g, ' ')}` : 'فشل'}`);
  if (!opened) fail('الاستشهاد مش بيتفتح بالمعرّف');
}

console.log(failures ? `\nفشل ${failures} تحقق.` : '\nكل التحققات نجحت.');
process.exit(failures ? 1 : 0);
