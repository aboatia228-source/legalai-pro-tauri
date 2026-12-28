/**
 * ينسخ ملف الموسوعة (19.4 ميجا) لمجلد dist/data عشان نسخة الديسكتوب تلاقيه وقت التشغيل.
 * الملف مش كود ومش بيتحزم في server.cjs — بيتقرأ من القرص أول بحث.
 */
const fs = require('node:fs');
const path = require('node:path');

const source = path.join(__dirname, '..', 'src', 'lib', 'judicial', 'data', 'assistant-corpus.json.gz');
const targetDir = path.join(__dirname, '..', 'dist', 'data');
const target = path.join(targetDir, 'assistant-corpus.json.gz');

if (!fs.existsSync(source)) {
  console.error('ملف الموسوعة مش موجود:', source);
  process.exit(1);
}
fs.mkdirSync(targetDir, { recursive: true });
fs.copyFileSync(source, target);
console.log('assistant corpus ->', target, fs.statSync(target).size, 'bytes');

// كتب المرجعية: فهرس على القرص بيتقرا وقت البحث، لازم يمشي مع الموسوعة في dist/data/books.
const booksSource = path.join(__dirname, '..', 'src', 'lib', 'judicial', 'data', 'books');
const booksTarget = path.join(targetDir, 'books');
if (!fs.existsSync(booksSource)) {
  // تحذير مش خطأ: النسخة تشتغل من غير الكتب، والبحث في الموسوعة زي ما هو.
  console.warn(
    '[books] فهرس الكتب مش موجود:',
    booksSource,
    '— شغّل node scripts/build-books-index.cjs <مجلد الحزمة> لو عايز الكتب في البحث.'
  );
} else {
  fs.rmSync(booksTarget, { recursive: true, force: true });
  fs.cpSync(booksSource, booksTarget, { recursive: true });
  const booksBytes = fs
    .readdirSync(booksTarget)
    .reduce((total, name) => total + fs.statSync(path.join(booksTarget, name)).size, 0);
  console.log('books index ->', booksTarget, booksBytes, 'bytes');
}
