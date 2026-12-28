#!/usr/bin/env node
'use strict';
/**
 * يبني فهرس كتب المرجعية اللي المساعد القضائي بيبحث فيها (كتب OCR بصيغة JSONL، صفحة في كل سطر).
 *
 * المدخل: مجلد فيه ملفات <book_id>.jsonl + quality_summary_*.json (نفس حزمة OCR).
 * المخرج: مجلد data/books اللي بيشحنه البناء مع الموسوعة:
 *   manifest.json   بيانات الكتب (عنوان، فرع، عدد صفحات، أبواب) — صغير، بيتقرا مرة واحدة
 *   terms.bin       قاموس مرتب: بصمة الكلمة + مكانها في strings.bin + مكان قوائم الصفحات
 *   strings.bin     نصوص الكلمات نفسها (للفصل بين البصمات المتساوية)
 *   postings.bin    لكل كلمة: أرقام الصفحات اللي فيها (uint32)
 *   pages.bin       لكل صفحة: الكتاب، رقم الصفحة، الباب، رقم المادة، حالة الضعف، مكان النص
 *   text.bin        نص الصفحات (UTF-8) — بيتقرا صفحة صفحة بالعنوان، مش بيتحمّل كله في الرام
 *
 * ليه فهرس ثنائي مش JSON: الموسوعة كلها بتتحمّل في الرام عند أول بحث (زي الملف الحالي)،
 * والكتب بتكبر. هنا مفيش أي حاجة بتتحمّل كاملة: البحث بيعمل بحث ثنائي على terms.bin
 * (٢٤ بايت × عدد الكلمات) وبيقرا بس الصفحات اللي طلعت من postings.bin.
 *
 * التشغيل: node scripts/build-books-index.cjs <مجلد الحزمة> [مجلد الخرج]
 */
const fs = require('node:fs');
const path = require('node:path');

const HERE = __dirname;
const ROOT = path.join(HERE, '..');
const DEFAULT_OUT = path.join(ROOT, 'src', 'lib', 'judicial', 'data', 'books');

/** الكتب وترتيبها في الفهرس. المفتاح ثابت — الاستشهاد بيستخدمه. */
const BOOKS = [
  {
    key: 'civil-commentary',
    id: '1zWVZ_qaXVne-l5nSUN7_qpQWtcddzNLC',
    title: 'التقنين المدني في ضوء القضاء والفقه',
    branch: 'civil',
  },
  {
    key: 'defense-encyclopedia',
    id: '1OiWal864PJtSODgQWlQCP9b5KfxGypFS',
    title: 'موسوعة الدفاع والدفوع والمذكرات في الأحوال الشخصية',
    branch: 'personal_status',
  },
  {
    key: 'arbitration',
    id: '1w7aJ5H1A1djVVVJCUYawWdGBtdlH76P7',
    title: 'قانون التحكيم في النظرية والتطبيق',
    branch: 'companies_commercial',
  },
  {
    key: 'law-practice',
    id: '1G830DZ3Cm1VczpqrBBG_4TzYtl0aPAJe',
    title: 'أداء أعمال المحاماة',
    branch: 'practice',
  },
  {
    key: 'international-law',
    id: '1bx27Qe02MQYFiahpAgmObLyEf-jN6njO',
    title: 'الوسيط في القانون الدولي العام',
    branch: 'international',
  },
  {
    key: 'golden-book',
    id: '1qtT3bbmqiQMdhDWG3QzHYLapyL1Urwjm',
    title: 'الكتاب الذهبي',
    branch: 'contracts',
  },
];

/** حد الصفحة الضعيفة: نفس الحد اللي ملخصات الجودة استخدمته (ثقة < ٦٠ من ١٠٠). */
const WEAK_CONFIDENCE = 60;
/** كتاب أغلب صفحاته ضعيفة يتعلّم كضيف OCR، وصفحاته الضعيفة ما تدخلش كدليل. */
const WEAK_BOOK_PERCENT = 25;
/** سطر بيتكرر في النسبة دي من صفحات الكتاب يبقى ترويسة/علامة مائية مش نص. */
const BOILERPLATE_SHARE = 0.12;
const MIN_PAGE_CHARS = 80;

// نفس تجزئة normalise.ts بالحرف — الفهرس لازم يتطابق مع اللي وقت البحث.
const STOP = new Set(
  `من في على عن الي الى ان انه او ثم قد كان كانت هذا هذه ذلك التي الذي الذين ما لا لم لن
   هو هي هم كل بعض غير بين بعد قبل عند حتي مع ايضا كما لكن بل اذا لو حيث منذ خلال ضد نحو دون سوي
   عليه عليها عليهما لهم لها به بها منه منها فيه فيها و`.split(/\s+/).filter(Boolean)
);
const ARABIC_DIGITS = '٠١٢٣٤٥٦٧٨٩';

function normalise(value) {
  let out = String(value || '').normalize('NFKC');
  out = out.replace(/[٠-٩]/g, (d) => String(ARABIC_DIGITS.indexOf(d)));
  out = out
    .replace(/[أإآٱ]/g, 'ا')
    .replace(/ى/g, 'ي')
    .replace(/ة/g, 'ه')
    .replace(/ؤ/g, 'و')
    .replace(/ئ/g, 'ي')
    .replace(/ـ/g, '');
  out = out.replace(/[\u064B-\u0652\u0670]/g, '');
  return out.replace(/\s+/g, ' ').trim();
}

function stripAl(token) {
  return token.startsWith('ال') && token.length > 4 ? token.slice(2) : token;
}

function tokenise(value) {
  return normalise(value)
    .split(/[^\u0621-\u064A0-9]+/)
    .filter(Boolean)
    .map(stripAl);
}

/** FNV-1a ٦٤ بت على بايتات الكلمة. */
function hashTerm(term) {
  let hash = 0xcbf29ce484222325n;
  const bytes = Buffer.from(term, 'utf8');
  for (const byte of bytes) {
    hash ^= BigInt(byte);
    hash = BigInt.asUintN(64, hash * 0x100000001b3n);
  }
  return hash;
}

function arabicLetterCount(line) {
  return (line.match(/[\u0621-\u064A]/g) || []).length;
}

/** سطر مش نص: أرقام ورموز أكتر من الحروف، أو حروف عربية أقل من ٣. */
function junkLine(line) {
  if (!line) return true;
  const letters = arabicLetterCount(line);
  if (letters < 3) return true;
  if ((line.length - letters) / line.length > 0.5) return true;
  // سطر OCR مشوّه: كلمات قصيرة مكررة — مش جملة.
  const words = line.split(/\s+/).filter(Boolean);
  if (words.length >= 5) {
    const unique = new Set(words.map((word) => normalise(word)));
    if (unique.size / words.length < 0.4) return true;
  }
  return false;
}

const HEADING = /^(?:ال)?(?:باب|فصل|فرع|مبحث|مطلب|قسم|كتاب|تمهيد|مقدمه)(?![\u0621-\u064A0-9])/;
const ARTICLE_LINE = /^(?:ال)?ماده\s*[(\[:\-–]?\s*([0-9]{1,4})(?![0-9])/;
const ORDINAL = /(الاول|الثاني|الثانى|الثالث|الرابع|الخامس|السادس|السابع|الثامن|التاسع|العاشر|الحادي|اول|ثاني|ثالث|رابع|خامس|سادس)/;

/**
 * عنوان باب/فصل: لازم يبقى سطر قصير (٨ كلمات أو أقل) فيه كلمة الباب + ترتيب أو رقم،
 * أو عنوان قصير خالص. من غير الشرطين دول أي سطر في المتن بيبدأ بـ«فصل» كان بيتحسب عنوان.
 */
function headingOf(line) {
  if (!line || line.length > 60) return null;
  const words = line.split(/\s+/).filter(Boolean);
  if (words.length > 8) return null;
  const norm = normalise(line);
  if (!HEADING.test(norm)) return null;
  if (!ORDINAL.test(norm) && !/[0-9]/.test(norm) && words.length > 4) return null;
  return line.slice(0, 60);
}

function cleanLine(line) {
  return line.replace(/[ \t\u00a0]+/g, ' ').trim();
}

/** يقرا صفحات كتاب واحد ويرجّع صفحات نظيفة + الأبواب + أرقام المواد. */
function readBook(bundleDir, book) {
  const file = path.join(bundleDir, `${book.id}.jsonl`);
  if (!fs.existsSync(file)) throw new Error(`مفيش ملف الكتاب: ${file}`);
  const pages = [];
  let filename = '';
  for (const line of fs.readFileSync(file, 'utf8').split('\n')) {
    if (!line.trim()) continue;
    const page = JSON.parse(line);
    if (page.status !== 'body') continue;
    filename = page.filename || filename;
    pages.push(page);
  }
  if (!pages.length) throw new Error(`الكتاب ${book.key} مفيش فيه صفحات نص`);

  // ١) السطور المتكررة: ترويسات وعلامات مائية. بتتحسب على كل صفحات الكتاب قبل التنظيف.
  const counts = new Map();
  for (const page of pages) {
    const seen = new Set();
    for (const raw of String(page.text || '').split('\n')) {
      const line = cleanLine(raw);
      if (line.length < 3 || line.length > 90) continue;
      if (seen.has(line)) continue;
      seen.add(line);
      counts.set(line, (counts.get(line) || 0) + 1);
    }
  }
  const boilerplate = new Set();
  for (const [line, count] of counts) {
    if (count / pages.length >= BOILERPLATE_SHARE) boilerplate.add(line);
  }

  // ٢) التنظيف + الأبواب + المواد.
  const kept = [];
  const parts = [];
  const partIndex = new Map();
  let currentPart = -1;
  for (const page of pages) {
    const lines = [];
    for (const raw of String(page.text || '').split('\n')) {
      const line = cleanLine(raw);
      if (!line) continue;
      if (boilerplate.has(line) || junkLine(line)) continue;
      lines.push(line);
    }
    const text = lines.join('\n').replace(/\n{3,}/g, '\n\n').trim();
    const heading = lines.map(headingOf).find(Boolean);
    if (heading) {
      // عنوان الباب للاستشهاد: «الباب الرابع» أو «الفصل الثاني» — أول كلمتين بس.
      // ترويسة الصفحة في كتب OCR بتتكرر بأشكال مشوّهة وبرقم الصفحة، فالتفصيل
      // بعد كلمة الباب بيولّد عشرات الأبواب الوهمية.
      const label = heading
        .split(/\s+/)
        .slice(0, 2)
        .join(' ')
        .replace(/[\s:.\-–|]+$/, '');
      const key = normalise(label);
      if (key && !partIndex.has(key)) {
        partIndex.set(key, parts.length);
        parts.push(label);
      }
      if (key) currentPart = partIndex.get(key);
    }
    let article = '';
    for (const line of lines) {
      const match = normalise(line).match(ARTICLE_LINE);
      if (match) {
        article = String(Number(match[1]));
        break;
      }
    }
    const confidence = Number(page.confidence || 0);
    kept.push({
      page: Number(page.page_number),
      part: currentPart,
      article,
      confidence,
      weak: confidence < WEAK_CONFIDENCE,
      text,
    });
  }

  const usable = kept.filter((page) => page.text.length >= MIN_PAGE_CHARS);
  // «pages» = آخر رقم صفحة في الملف (اللي بيتكتب في الاستشهاد)، مش عدد الصفحات المفهرسة.
  const lastPage = pages.reduce((max, page) => Math.max(max, Number(page.page_number) || 0), 0);
  return { filename, pages: usable, parts, totalPages: pages.length, lastPage, allPages: kept };
}

function main() {
  const bundleDir = process.argv[2];
  const outDir = process.argv[3] || DEFAULT_OUT;
  if (!bundleDir) {
    console.error('الاستخدام: node scripts/build-books-index.cjs <مجلد الحزمة> [مجلد الخرج]');
    process.exit(1);
  }
  const started = Date.now();
  fs.mkdirSync(outDir, { recursive: true });

  const books = [];
  const pageRecords = []; // { bookIdx, page, part, article, weak, conf, text }
  const postings = new Map(); // term -> [pageOrdinal]

  BOOKS.forEach((book, bookIdx) => {
    const read = readBook(bundleDir, book);
    const weakPages = read.allPages.filter((page) => page.weak).length;
    const weakPercent = read.totalPages ? (100 * weakPages) / read.totalPages : 0;
    const info = {
      key: book.key,
      title: book.title,
      branch: book.branch,
      sourceFile: read.filename,
      pages: read.lastPage || read.totalPages,
      bodyPages: read.totalPages,
      indexedPages: 0,
      weakPages,
      weakPercent: Math.round(weakPercent * 100) / 100,
      weakOcr: weakPercent >= WEAK_BOOK_PERCENT,
      articles: 0,
      firstOrdinal: pageRecords.length,
      parts: read.parts,
    };
    for (const page of read.pages) {
      const ordinal = pageRecords.length;
      pageRecords.push({
        bookIdx,
        page: page.page,
        part: page.part,
        article: page.article,
        weak: page.weak,
        conf: Math.max(0, Math.min(100, Math.round(page.confidence))),
        text: page.text,
      });
      if (page.article) info.articles += 1;
      const terms = new Set();
      for (const token of tokenise(page.text)) {
        if (token.length < 3 || STOP.has(token)) continue;
        if (/^[0-9]+$/.test(token)) continue;
        terms.add(token);
      }
      for (const term of terms) {
        const bucket = postings.get(term);
        if (bucket) bucket.push(ordinal);
        else postings.set(term, [ordinal]);
      }
    }
    info.indexedPages = read.pages.length;
    books.push(info);
    console.log(
      `[books] ${book.key}: آخر صفحة ${info.pages} — صفحات نص ${info.bodyPages} — مفهرسة ${info.indexedPages} — ضعيفة ${weakPages} (${info.weakPercent}%)` +
        `${info.weakOcr ? ' [كتاب ضعيف OCR]' : ''} — أبواب ${info.parts.length}`
    );
  });

  // text.bin + pages.bin
  const textChunks = [];
  const pageBuf = Buffer.alloc(pageRecords.length * 20);
  let textOffset = 0;
  pageRecords.forEach((record, ordinal) => {
    const bytes = Buffer.from(record.text, 'utf8');
    textChunks.push(bytes);
    const at = ordinal * 20;
    pageBuf.writeUInt16LE(record.bookIdx, at);
    pageBuf.writeUInt32LE(record.page, at + 2);
    pageBuf.writeUInt16LE(record.part < 0 ? 0xffff : record.part, at + 6);
    pageBuf.writeUInt16LE(record.article ? Number(record.article) : 0, at + 8);
    pageBuf.writeUInt8(record.weak ? 1 : 0, at + 10);
    pageBuf.writeUInt8(record.conf, at + 11);
    pageBuf.writeUInt32LE(textOffset, at + 12);
    pageBuf.writeUInt32LE(bytes.length, at + 16);
    textOffset += bytes.length;
  });

  // postings.bin + strings.bin + terms.bin
  const terms = Array.from(postings.keys()).map((term) => ({ term, hash: hashTerm(term), pages: postings.get(term) }));
  terms.sort((a, b) => (a.hash < b.hash ? -1 : a.hash > b.hash ? 1 : a.term < b.term ? -1 : a.term > b.term ? 1 : 0));

  const postingChunks = [];
  let postingOffset = 0;
  const stringChunks = [];
  let stringOffset = 0;
  const termBuf = Buffer.alloc(terms.length * 24);
  terms.forEach((entry, index) => {
    const pagesBuf = Buffer.alloc(entry.pages.length * 4);
    entry.pages.forEach((page, i) => pagesBuf.writeUInt32LE(page, i * 4));
    postingChunks.push(pagesBuf);
    const termBytes = Buffer.from(entry.term, 'utf8');
    stringChunks.push(termBytes);
    const at = index * 24;
    termBuf.writeBigUInt64LE(entry.hash, at);
    termBuf.writeUInt32LE(stringOffset, at + 8);
    termBuf.writeUInt16LE(termBytes.length, at + 12);
    termBuf.writeUInt32LE(postingOffset, at + 14);
    termBuf.writeUInt32LE(entry.pages.length, at + 18);
    stringOffset += termBytes.length;
    postingOffset += pagesBuf.length;
  });

  const manifest = {
    v: 1,
    builtAt: new Date().toISOString(),
    weakConfidence: WEAK_CONFIDENCE,
    totals: {
      books: books.length,
      pages: pageRecords.length,
      terms: terms.length,
      postings: postingOffset / 4,
      textBytes: textOffset,
      weakPages: pageRecords.filter((record) => record.weak).length,
    },
    books,
  };

  fs.writeFileSync(path.join(outDir, 'manifest.json'), `${JSON.stringify(manifest, null, 1)}\n`);
  fs.writeFileSync(path.join(outDir, 'terms.bin'), termBuf);
  fs.writeFileSync(path.join(outDir, 'strings.bin'), Buffer.concat(stringChunks));
  fs.writeFileSync(path.join(outDir, 'postings.bin'), Buffer.concat(postingChunks));
  fs.writeFileSync(path.join(outDir, 'pages.bin'), pageBuf);
  fs.writeFileSync(path.join(outDir, 'text.bin'), Buffer.concat(textChunks));

  const sizes = ['manifest.json', 'terms.bin', 'strings.bin', 'postings.bin', 'pages.bin', 'text.bin'].map((name) => {
    const bytes = fs.statSync(path.join(outDir, name)).size;
    return `${name} ${(bytes / 1048576).toFixed(2)}M`;
  });
  console.log(
    `[books] ${manifest.totals.books} كتب — ${manifest.totals.pages} صفحة — ${manifest.totals.terms} كلمة — ` +
      `${manifest.totals.postings} إشارة — ${((Date.now() - started) / 1000).toFixed(1)}ث`
  );
  console.log(`[books] ${outDir} → ${sizes.join(' | ')}`);
}

main();
