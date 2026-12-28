/** بناء فهرس الاسترجاع من كل المصادر.
 *
 * المصادر: مواد الموسوعة (الـ6130 مادة في `core-articles.json` + مستندات
 * المكتبة اللي جوّا `assistant-corpus.json.gz`) وصفحات الكتب الستة (4011 صفحة
 * OCR). البناء بيحصل مرة واحدة وقت التجهيز (أو أول تشغيل)، والبحث بعد كده
 * بيقرا من الفهرس على القرص.
 *
 * كل مستند بياخد **معرّف استشهاد واحد** (`citationId.ts`) — نفس المعرّف اللي
 * الشاشات والتحقق بيستخدموه، فمفيش ترجمة بين الأنظمة.
 */

import { existsSync, readFileSync, statSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { join } from 'node:path';
import { articleId, bookId } from './citationId';
import { IndexBuildError, buildIndexFile, describeFsError, sqliteSupport } from './store';
import type { IndexDoc } from './store';

const DATA_DIR = join(process.cwd(), 'src', 'lib', 'judicial', 'data');

interface RawCoreArticle {
  i: number;
  c: string;
  n: string;
  p: string;
  b: string;
  t: string;
  v: number;
  u: string;
}

interface RawCorpusDocument {
  id: string;
  kind: string;
  law: string;
  lawTitle: string;
  number: string;
  citation: string;
  verified: boolean;
  source: string;
  text: string;
  branch?: string;
}

function readGzipJson<T>(path: string): T | null {
  try {
    if (!existsSync(path)) return null;
    return JSON.parse(gunzipSync(readFileSync(path)).toString('utf8')) as T;
  } catch {
    return null;
  }
}

function readDataJson<T>(path: string): T | null {
  try {
    if (!existsSync(path)) return null;
    return JSON.parse(readFileSync(path, 'utf8')) as T;
  } catch {
    return null;
  }
}

/** مواد القوانين من `core-articles.json`. */
export function articleDocuments(dataDir = DATA_DIR): IndexDoc[] {
  const file = readDataJson<{ codes: Array<{ key: string; title: string }>; articles: RawCoreArticle[] }>(
    join(dataDir, 'core-articles.json'),
  );
  if (!file) return [];
  const titles = new Map(file.codes.map((code) => [code.key, code.title]));
  return file.articles
    .filter((row) => (row.t || '').trim().length > 40)
    .map((row) => ({
      id: articleId(row.c, row.n),
      source: 'article' as const,
      kind: 'article',
      citation: `المادة ${row.n} من ${titles.get(row.c) ?? row.c}`,
      text: row.t,
      branch: row.b,
      verified: Boolean(row.v),
    }));
}

/** مستندات المكتبة (دفوع/مذكرات/صيغ/عقود) من حزمة المساعد. */
export function libraryDocuments(dataDir = DATA_DIR): IndexDoc[] {
  const packed = readGzipJson<{ documents?: RawCorpusDocument[] }>(join(dataDir, 'assistant-corpus.json.gz'));
  const documents = packed?.documents ?? [];
  return documents
    .filter((doc) => doc.kind !== 'book' && (doc.text || '').trim().length > 40)
    .map((doc) => ({
      id: `library:${doc.id}`,
      source: 'library' as const,
      kind: doc.kind,
      citation: doc.citation,
      text: doc.text,
      branch: doc.branch,
      verified: Boolean(doc.verified),
    }));
}

/** صفحات الكتب الستة — بتتقرا من نفس فهرس الكتب اللي البحث بيستخدمه. */
export async function bookDocuments(dataDir = DATA_DIR): Promise<IndexDoc[]> {
  const { bookCatalogue, getBookPage } = await import('../booksCorpus');
  const books = bookCatalogue();
  const out: IndexDoc[] = [];
  for (const book of books) {
    for (let page = 1; page <= book.pages; page += 1) {
      const hit = getBookPage(book.key, page);
      const text = (hit?.text ?? '').trim();
      if (text.length < 40) continue;
      out.push({
        id: bookId(book.key, page),
        source: 'book',
        kind: 'book',
        citation: hit?.citation ?? `${book.title} — ص ${page}`,
        text,
        branch: book.branch,
        verified: false,
      });
    }
  }
  return out;
}

export interface BuildSummary {
  available: boolean;
  docs: number;
  bytes: number;
  bySource: Record<string, number>;
  indexPath: string;
}

/** بناء الفهرس كامل. بيرجّع `available: false` لو SQLite مش متاح (المسار القديم بيفضل شغال). */
export async function buildRetrievalIndex(indexPath: string, options: { includeBooks?: boolean } = {}): Promise<BuildSummary> {
  if (!(await sqliteSupport())) {
    return { available: false, docs: 0, bytes: 0, bySource: {}, indexPath };
  }
  const docs: IndexDoc[] = [...articleDocuments(), ...libraryDocuments()];
  if (options.includeBooks !== false) docs.push(...(await bookDocuments()));

  // منع التكرار بنفس المعرّف (المكتبة ممكن تيجي من أكتر من حزمة).
  const unique = new Map<string, IndexDoc>();
  for (const doc of docs) if (!unique.has(doc.id)) unique.set(doc.id, doc);
  const list = [...unique.values()];

  const result = await buildIndexFile(indexPath, list);
  const bySource: Record<string, number> = {};
  for (const doc of list) bySource[doc.source] = (bySource[doc.source] ?? 0) + 1;
  return {
    available: Boolean(result),
    docs: result?.docs ?? 0,
    bytes: result?.bytes ?? 0,
    bySource,
    indexPath,
  };
}

/** يبني الفهرس لو مش موجود (مرة واحدة على جهاز المكتب)، وبيرجّع مساره.
 *  البناء بياخد ثواني، والفهرس مش بيتحزم مع النسخة — فحجم التوزيع ما بيتأثرش. */
export async function ensureRetrievalIndex(indexPath = defaultIndexPath()): Promise<string | null> {
  const state = await ensureRetrievalIndexStatus(indexPath);
  return state.ready ? indexPath : null;
}

export interface IndexStatus {
  /** الفهرس جاهز ومقروء. */
  ready: boolean;
  /** مسار الملف. */
  path: string;
  /** اتبنى في النداء ده (أول تشغيل). */
  builtNow: boolean;
  /** سبب الفشل لو مش جاهز — بيتقال للمستخدم بدل ما النظام يفضل نصّه بايظ. */
  error?: string;
}

let lastStatus: IndexStatus | null = null;

/** حالة الفهرس + بناء آمن: أي فشل (مساحة/صلاحيات/قرص مقفول) بيترجع بسبب
 *  مفهوم، والبحث بيفضل على القاموس (طبقة الدقة) بدل ما يقع. */
export async function ensureRetrievalIndexStatus(indexPath = defaultIndexPath()): Promise<IndexStatus> {
  try {
    if (existsSync(indexPath) && statSync(indexPath).size > 1024) {
      lastStatus = { ready: true, path: indexPath, builtNow: false };
      return lastStatus;
    }
  } catch (error) {
    lastStatus = { ready: false, path: indexPath, builtNow: false, error: describeFsError(error, 'مش قادر أقرا ملف الفهرس') };
    return lastStatus;
  }

  try {
    const summary = await buildRetrievalIndex(indexPath);
    lastStatus = summary.available
      ? { ready: true, path: indexPath, builtNow: true }
      : { ready: false, path: indexPath, builtNow: false, error: 'SQLite/FTS5 مش متاح في النسخة دي' };
  } catch (error) {
    lastStatus = {
      ready: false,
      path: indexPath,
      builtNow: false,
      error: error instanceof IndexBuildError ? error.message : describeFsError(error, 'تعذّر بناء الفهرس'),
    };
  }
  if (lastStatus.error) console.error(`[retrieval] ${lastStatus.error} — البحث شغال على القاموس بس.`);
  return lastStatus;
}

/** آخر حالة معروفة للفهرس (للشاشات و`/api/assistant/search`). */
export function retrievalIndexStatus(): IndexStatus | null {
  return lastStatus;
}

/** مكان ملف الفهرس الافتراضي (مع `dist/data` زي الموسوعة والكتب). */
export function defaultIndexPath(): string {
  return join(process.cwd(), 'dist', 'data', 'retrieval-index.db');
}
