/**
 * كتب المرجعية (OCR) كمصدر ثالث للاسترجاع، جنب التشريعات ومكتبة الدفوع.
 *
 * الست كتب (التقنين المدني في ضوء القضاء والفقه، موسوعة الدفاع والدفوع، قانون التحكيم،
 * أداء أعمال المحاماة، الوسيط في القانون الدولي العام، الكتاب الذهبي) بتتحوّل بفهرس على القرص
 * (scripts/build-books-index.cjs)، ومفيش كتاب بيتحمّل في الرام:
 *
 *   manifest.json  بيانات الكتب والأبواب — بيتقرا مرة واحدة (بضعة كيلوبايت)
 *   terms.bin      قاموس مرتب بالبصمة؛ البحث فيه بحث ثنائي على الملف نفسه
 *   strings.bin    نصوص الكلمات (للفصل بين البصمات المتساوية)
 *   postings.bin   لكل كلمة أرقام صفحاتها
 *   pages.bin      لكل صفحة: كتابها، رقمها، بابها، رقم المادة، ضعفها، مكان نصها
 *   text.bin       نص الصفحات — بيتقرا صفحة صفحة عند الطلب
 *
 * يعني الذاكرة اللي البحث بيستخدمها ثابتة مهما كبرت الموسوعة، والاستشهاد دايمًا
 * «الكتاب + الصفحة» — وده اللي citationCheck بيعتمد عليه.
 *
 * الصفحات الضعيفة (ثقة OCR أقل من 60) مش بترجع كدليل: نصها مشوّه، ومحدش يستشهد بيه.
 * والكتاب اللي أغلب صفحاته ضعيفة (الكتاب الذهبي 69.69٪) بيتعلّم ocrWeak في الاستشهاد.
 */

import { closeSync, existsSync, openSync, readFileSync, readSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { arabicDigits, normalise, STOP, stripAl, tokenise } from './normalise';
import { snippet } from './corpus';

export interface BookInfo {
  key: string;
  title: string;
  branch: string;
  sourceFile: string;
  /** آخر رقم صفحة في ملف الكتاب — الحد اللي الاستشهاد بيتحرك فيه. */
  pages: number;
  /** صفحات النص الفعلية (بعد استبعاد المقدمات). */
  bodyPages: number;
  indexedPages: number;
  weakPages: number;
  weakPercent: number;
  weakOcr: boolean;
  articles: number;
  /** ترتيب أول صفحة للكتاب في pages.bin — بيفتح الصفحة على طول من غير مسح. */
  firstOrdinal: number;
  parts: string[];
}

export interface BookHit {
  id: string;
  kind: 'book';
  law: string;
  lawTitle: string;
  number: string;
  branch: string;
  citation: string;
  verified: boolean;
  source: string;
  text: string;
  score: number;
  termsMatched: number;
  snippet: string;
  /** رقم الصفحة في ملف الكتاب. */
  page: number;
  /** الباب/الفصل اللي الصفحة جواه، لو اتحدد. */
  part: string;
  /** الكتاب نفسه ضعيف OCR — الاستشهاد لازم ينبّه صاحبه يراجع الأصل. */
  ocrWeak: boolean;
  /** ثقة OCR للصفحة (0–100). أقل من 60 = صفحة ضعيفة، ومابتطلعش كدليل. */
  confidence: number;
}

interface BookManifest {
  v: number;
  builtAt: string;
  weakConfidence: number;
  totals: { books: number; pages: number; terms: number; postings: number; textBytes: number; weakPages: number };
  books: BookInfo[];
}

interface BooksState {
  dir: string;
  manifest: BookManifest;
  terms: number;
  strings: number;
  postings: number;
  pages: number;
  text: number;
}

/** سجل الكلمة في terms.bin: 8 بصمة + 4 مكان النص + 2 طول + 4 مكان القائمة + 4 العدد + 2 حشو. */
const TERM_RECORD = 24;
/** سجل الصفحة في pages.bin: كتاب 2 + صفحة 4 + باب 2 + مادة 2 + أعلام 1 + ثقة 1 + مكان 4 + طول 4. */
const PAGE_RECORD = 20;

let state: BooksState | null | undefined;

function candidates(): string[] {
  const list: string[] = [];
  if (process.env.LEGALAI_BOOKS_DIR) list.push(process.env.LEGALAI_BOOKS_DIR);
  // جنب ملف الموسوعة نفسه: نسخة الديسكتوب بتحط الاتنين في resources/data،
  // والهب بيوصله مسار الموسوعة في LEGALAI_ASSISTANT_CORPUS.
  if (process.env.LEGALAI_ASSISTANT_CORPUS) list.push(join(dirname(process.env.LEGALAI_ASSISTANT_CORPUS), 'books'));
  list.push(join(process.cwd(), 'data', 'books'));
  list.push(join(process.cwd(), 'dist', 'data', 'books'));
  try {
    list.push(fileURLToPath(new URL('./data/books/', import.meta.url)));
  } catch {
    /* حزمة مضغوطة ملهاش مسار ملف */
  }
  return list;
}

export function booksDirIfPresent(): string | null {
  for (const candidate of candidates()) {
    try {
      if (existsSync(join(candidate, 'manifest.json'))) return candidate;
    } catch {
      /* مسار مش مقروء: نكمّل */
    }
  }
  return null;
}

export function booksAvailable(): boolean {
  return openBooksIndex() !== null;
}

function openBooksIndex(): BooksState | null {
  if (state !== undefined) return state;
  const dir = booksDirIfPresent();
  if (!dir) {
    state = null;
    return state;
  }
  try {
    const manifest = JSON.parse(readFileSync(join(dir, 'manifest.json'), 'utf8')) as BookManifest;
    state = {
      dir,
      manifest,
      terms: openSync(join(dir, 'terms.bin'), 'r'),
      strings: openSync(join(dir, 'strings.bin'), 'r'),
      postings: openSync(join(dir, 'postings.bin'), 'r'),
      pages: openSync(join(dir, 'pages.bin'), 'r'),
      text: openSync(join(dir, 'text.bin'), 'r'),
    };
  } catch {
    state = null;
  }
  return state;
}

/** إغلاق المقابض — للاختبارات ولإعادة بناء الفهرس في نفس العملية. */
export function closeBooks(): void {
  if (!state) {
    state = undefined;
    return;
  }
  for (const fd of [state.terms, state.strings, state.postings, state.pages, state.text]) {
    try {
      closeSync(fd);
    } catch {
      /* مقبض مقفول */
    }
  }
  state = undefined;
}

export function bookCatalogue(): BookInfo[] {
  const current = openBooksIndex();
  return current ? current.manifest.books : [];
}

export function booksStats(): BookManifest['totals'] | null {
  const current = openBooksIndex();
  return current ? current.manifest.totals : null;
}

/** FNV-1a 64 بت — نفس اللي الفهرس اتبنى بيه. */
function hashTerm(term: string): bigint {
  let hash = 0xcbf29ce484222325n;
  const bytes = Buffer.from(term, 'utf8');
  for (const byte of bytes) {
    hash ^= BigInt(byte);
    hash = BigInt.asUintN(64, hash * 0x100000001b3n);
  }
  return hash;
}

interface TermRecord {
  hash: bigint;
  strOff: number;
  strLen: number;
  postOff: number;
  postCount: number;
}

function readTermRecord(current: BooksState, index: number): TermRecord {
  const buffer = Buffer.allocUnsafe(TERM_RECORD);
  readSync(current.terms, buffer, 0, TERM_RECORD, index * TERM_RECORD);
  return {
    hash: buffer.readBigUInt64LE(0),
    strOff: buffer.readUInt32LE(8),
    strLen: buffer.readUInt16LE(12),
    postOff: buffer.readUInt32LE(14),
    postCount: buffer.readUInt32LE(18),
  };
}

function readTermString(current: BooksState, record: TermRecord): string {
  const buffer = Buffer.allocUnsafe(record.strLen);
  readSync(current.strings, buffer, 0, record.strLen, record.strOff);
  return buffer.toString('utf8');
}

/** بحث ثنائي في القاموس على الملف: 24 بايت × عدد الكلمات، مفيش تحميل كامل. */
function lookupTerm(current: BooksState, term: string): TermRecord | null {
  const total = current.manifest.totals.terms;
  if (!total) return null;
  const target = hashTerm(term);
  let low = 0;
  let high = total - 1;
  let found = -1;
  while (low <= high) {
    const mid = (low + high) >> 1;
    const record = readTermRecord(current, mid);
    if (record.hash === target) {
      found = mid;
      break;
    }
    if (record.hash < target) low = mid + 1;
    else high = mid - 1;
  }
  if (found < 0) return null;
  // بصمة واحدة ممكن تشيل أكتر من كلمة: نتوسّع حوالين مكانها ونقارن النص.
  let at = found;
  while (at >= 0 && readTermRecord(current, at).hash === target) {
    const record = readTermRecord(current, at);
    if (readTermString(current, record) === term) return record;
    at -= 1;
  }
  at = found + 1;
  while (at < total && readTermRecord(current, at).hash === target) {
    const record = readTermRecord(current, at);
    if (readTermString(current, record) === term) return record;
    at += 1;
  }
  return null;
}

function postingsFor(current: BooksState, record: TermRecord): number[] {
  const buffer = Buffer.allocUnsafe(record.postCount * 4);
  readSync(current.postings, buffer, 0, buffer.length, record.postOff);
  const pages = new Array<number>(record.postCount);
  for (let index = 0; index < record.postCount; index += 1) pages[index] = buffer.readUInt32LE(index * 4);
  return pages;
}

interface PageRecord {
  bookIdx: number;
  page: number;
  partIdx: number;
  article: number;
  weak: boolean;
  confidence: number;
  off: number;
  len: number;
}

function readPageRecord(current: BooksState, ordinal: number): PageRecord {
  const buffer = Buffer.allocUnsafe(PAGE_RECORD);
  readSync(current.pages, buffer, 0, PAGE_RECORD, ordinal * PAGE_RECORD);
  return {
    bookIdx: buffer.readUInt16LE(0),
    page: buffer.readUInt32LE(2),
    partIdx: buffer.readUInt16LE(6),
    article: buffer.readUInt16LE(8),
    weak: (buffer.readUInt8(10) & 1) === 1,
    confidence: buffer.readUInt8(11),
    off: buffer.readUInt32LE(12),
    len: buffer.readUInt32LE(16),
  };
}

function readPageText(current: BooksState, record: PageRecord): string {
  const buffer = Buffer.allocUnsafe(record.len);
  readSync(current.text, buffer, 0, record.len, record.off);
  return buffer.toString('utf8');
}

function citationFor(book: BookInfo, record: PageRecord): string {
  const page = `ص ${arabicDigits(record.page)}`;
  if (record.article) return `المادة ${arabicDigits(record.article)} من «${book.title}» — ${page}`;
  return `«${book.title}» — ${page}`;
}

/**
 * بحث في الكتب بالكلمات اللي جهّزها المستدعي (نفس questionTerms بتاعة المساعد).
 * بيرجع صفحات حقيقية من الفهرس، مش نصوص مولّدة. أي خطأ في الفهرس = صفر نتايج، مش استثناء
 * بيكسر المسار الشغال.
 */
export function searchBooks(terms: string[], options: { limit?: number; minTerms?: number } = {}): BookHit[] {
  try {
    const current = openBooksIndex();
    if (!current) return [];
    const limit = Math.max(1, Math.min(8, options.limit ?? 3));
    const totalPages = current.manifest.totals.pages;
    if (!totalPages) return [];

    const usable: Array<{ term: string; record: TermRecord; pages: number[] }> = [];
    const seen = new Set<string>();
    for (const raw of terms) {
      const term = stripAl(normalise(String(raw || '')));
      if (term.length < 3 || STOP.has(term) || seen.has(term)) continue;
      seen.add(term);
      const record = lookupTerm(current, term);
      if (!record || !record.postCount) continue;
      // كلمة في أغلب الصفحات مش بتميّز حاجة — نفس منطق البحث في الموسوعة.
      if (record.postCount > totalPages * 0.4) continue;
      usable.push({ term, record, pages: postingsFor(current, record) });
    }
    if (!usable.length) return [];

    const scores = new Map<number, { score: number; matched: string[] }>();
    for (const entry of usable) {
      const weight = Math.log(1 + totalPages / entry.pages.length);
      for (const page of entry.pages) {
        const row = scores.get(page);
        if (row) {
          row.score += weight;
          row.matched.push(entry.term);
        } else {
          scores.set(page, { score: weight, matched: [entry.term] });
        }
      }
    }

    const minTerms = options.minTerms ?? (terms.length >= 3 ? 2 : 1);
    const ranked = Array.from(scores.entries())
      .filter(([, row]) => row.matched.length >= minTerms)
      .sort((a, b) => b[1].matched.length - a[1].matched.length || b[1].score - a[1].score)
      .slice(0, 60);

    const hits: BookHit[] = [];
    for (const [ordinal, row] of ranked) {
      if (hits.length >= limit) break;
      const record = readPageRecord(current, ordinal);
      // صفحة ضعيفة OCR = نص مشوّه، مش دليل. بتتفهرس للاكتشاف وخلاص.
      if (record.weak) continue;
      const book = current.manifest.books[record.bookIdx];
      if (!book) continue;
      const text = readPageText(current, record);
      if (text.trim().length < 80) continue;
      const part = record.partIdx === 0xffff ? '' : book.parts[record.partIdx] || '';
      hits.push({
        id: `bk:${book.key}:${record.page}`,
        kind: 'book',
        law: book.key,
        lawTitle: book.title,
        number: record.article ? String(record.article) : '',
        branch: book.branch,
        citation: citationFor(book, record),
        verified: false,
        source: `${book.sourceFile}#page=${record.page}`,
        text,
        score: Math.round(row.score * 1000) / 1000,
        termsMatched: row.matched.length,
        snippet: snippet(text, row.matched),
        page: record.page,
        part,
        ocrWeak: Boolean(book.weakOcr),
        confidence: record.confidence,
      });
    }
    return hits;
  } catch {
    return [];
  }
}

/** أول صفحة مفهرسة في الكتاب — الشاشة بتفتح الكتاب عليها بدل ما تخمّن. */
export function bookFirstPage(bookKey: string): number {
  try {
    const current = openBooksIndex();
    if (!current) return 0;
    const book = current.manifest.books.find((item) => item.key === bookKey);
    if (!book || !book.indexedPages) return 0;
    const start = book.firstOrdinal || 0;
    // أول صفحة قوية، مش أول صفحة في الملف: صفحة العنوان نفسها غالبًا ضعيفة OCR
    // ومش من حق القارئ يفتح الكتاب على نص مشوّه.
    for (let ordinal = start; ordinal < start + Math.min(30, book.indexedPages); ordinal += 1) {
      const record = readPageRecord(current, ordinal);
      if (!record.weak) return record.page;
    }
    return readPageRecord(current, start).page;
  } catch {
    return 0;
  }
}

/** صفحة كتاب بعينها، لفتح الاستشهاد من المكتبة. */
export function getBookPage(bookKey: string, page: number): BookHit | null {
  try {
    const current = openBooksIndex();
    if (!current) return null;
    const bookIdx = current.manifest.books.findIndex((book) => book.key === bookKey);
    if (bookIdx < 0) return null;
    const start = current.manifest.books[bookIdx].firstOrdinal || 0;
    const end = start + current.manifest.books[bookIdx].indexedPages;
    for (let ordinal = start; ordinal < end; ordinal += 1) {
      const record = readPageRecord(current, ordinal);
      if (record.bookIdx !== bookIdx || record.page !== page) continue;
      const book = current.manifest.books[bookIdx];
      const text = readPageText(current, record);
      const part = record.partIdx === 0xffff ? '' : book.parts[record.partIdx] || '';
      return {
        id: `bk:${book.key}:${record.page}`,
        kind: 'book',
        law: book.key,
        lawTitle: book.title,
        number: record.article ? String(record.article) : '',
        branch: book.branch,
        citation: citationFor(book, record),
        verified: false,
        source: `${book.sourceFile}#page=${record.page}`,
        text,
        score: 0,
        termsMatched: 0,
        snippet: text.slice(0, 220),
        page: record.page,
        part,
        ocrWeak: Boolean(book.weakOcr),
        confidence: record.confidence,
      };
    }
    return null;
  } catch {
    return null;
  }
}

/** معرّف الاستشهاد اللي بيرجع في النتايج: bk:<مفتاح الكتاب>:<الصفحة>. */
export function parseBookId(id: string): { bookKey: string; page: number } | null {
  const match = /^bk:([a-z0-9-]+):([0-9]+)$/.exec(String(id || ''));
  if (!match) return null;
  return { bookKey: match[1], page: Number(match[2]) };
}

/** صفحة كتاب من معرّف الاستشهاد، عشان الاستشهاد يتفتح من المكتبة. */
export function getBookById(id: string): BookHit | null {
  const parsed = parseBookId(id);
  if (!parsed) return null;
  return getBookPage(parsed.bookKey, parsed.page);
}

/** استشهاد الكتاب من المعرّف بس (من غير قراءة صفحة) — لسجل الاستخدام وقائمة التحقق. */
export function bookCitationFromId(id: string): { citation: string; law: string; source: string; verified: boolean } | null {
  const parsed = parseBookId(id);
  if (!parsed) return null;
  const book = bookCatalogue().find((item) => item.key === parsed.bookKey);
  if (!book) return null;
  return {
    citation: `«${book.title}» — ص ${arabicDigits(parsed.page)}`,
    law: book.key,
    source: `${book.sourceFile}#page=${parsed.page}`,
    verified: false,
  };
}

/** كلمات السؤال بنفس تجزئة المساعد — للاستخدام في مسار الصياغة اللي مش بيعدّي على assistantCorpus. */
export function bookTerms(question: string, limit = 12): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const token of tokenise(question)) {
    if (token.length < 3 || STOP.has(token)) continue;
    const variants = [token];
    if (token.length > 4 && 'وفبلك'.includes(token[0])) variants.push(token.slice(1));
    for (const variant of variants) {
      const clean = stripAl(variant);
      if (clean.length < 3 || seen.has(clean)) continue;
      seen.add(clean);
      out.push(clean);
    }
  }
  return out.sort((a, b) => b.length - a.length).slice(0, limit);
}
