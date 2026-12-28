/** مخزن فهرس الاسترجاع على القرص (SQLite FTS5) مع بديل JS.
 *
 * الفهرس بيتحسب مرة واحدة ويتقرا منه كل بحث — بدل ما كل مسار يبني فهرسه في
 * الذاكرة كل مرة. التخزين على جهاز المكتب بس (النسخة اللي فيها الذكاء القضائي).
 *
 * `node:sqlite` لسه **تجريبي** في Node 22، فكل استخدام ليه ملفوف هنا: لو مش
 * متاح، `sqliteSupport()` بترجّع false والمنادي بيفضل على مسار الذاكرة القديم.
 * مفيش أي اعتماد أصلي (native) جديد على الحزمة.
 */

import { existsSync, mkdirSync, rmSync, statSync } from 'node:fs';
import { dirname } from 'node:path';
import { tokenise } from '../normalise';
import { snippet as buildSnippet } from '../corpus';

/** مستند واحد في الفهرس. */
export interface IndexDoc {
  /** معرّف الاستشهاد الموحّد (`article:code/number` …). */
  id: string;
  source: 'article' | 'library' | 'book';
  kind: string;
  /** نص الاستشهاد اللي بيتعرض. */
  citation: string;
  /** نص المستند الكامل (اللي بيتفهرس). */
  text: string;
  branch?: string;
  verified: boolean;
}

/** أقصى طول للنص المخزّن/المفهرس لكل مستند.
 *  النص الكامل بيرجع من مصدره الأصلي عند الحاجة؛ الفهرس محتاج المقتطف والسياق بس. */
const STORE_TEXT_CHARS = 1500;
/** المواد القصيرة بتتفهرس كلها؛ المكتبة والكتب بيتفهرس أول جزء منها بس
 *  (العنوان + المتن الأول) — الباقي مش بيفرق في الصلة وبيضخّم الفهرس. */
const INDEX_TEXT_CHARS: Record<string, number> = { article: 4000, library: 700, book: 900 };

export interface IndexQueryHit {
  id: string;
  /** نص الاستشهاد اللي بيتعرض (من الفهرس نفسه). */
  citation: string;
  /** درجة BM25 من SQLite (الأقل أفضل؛ بنقلبها لدرجة موجبة). */
  score: number;
  snippet: string;
}

interface SqliteModule {
  DatabaseSync: new (path: string) => {
    exec: (sql: string) => void;
    prepare: (sql: string) => {
      run: (...args: unknown[]) => unknown;
      all: (...args: unknown[]) => unknown[];
      get: (...args: unknown[]) => unknown;
    };
    close: () => void;
  };
}

let sqliteModule: SqliteModule | null | undefined;

/** هل SQLite/FTS5 متاح في الـruntime ده؟ */
export async function sqliteSupport(): Promise<boolean> {
  const module = await loadSqlite();
  return Boolean(module);
}

async function loadSqlite(): Promise<SqliteModule | null> {
  if (sqliteModule !== undefined) return sqliteModule;
  try {
    const imported = (await import('node:sqlite')) as unknown as SqliteModule;
    // فحص سريع: FTS5 موجود ولا لأ.
    const probe = new imported.DatabaseSync(':memory:');
    probe.exec('CREATE VIRTUAL TABLE t USING fts5(x)');
    probe.close();
    sqliteModule = imported;
  } catch {
    sqliteModule = null;
  }
  return sqliteModule;
}

/** فشل بناء الفهرس: بيطلع بالسبب، والملف الناقص بيتشال عشان ما يبقاش فهرس بايظ. */
export class IndexBuildError extends Error {
  readonly reason: string;
  constructor(reason: string) {
    super(`تعذّر بناء فهرس الاسترجاع: ${reason}`);
    this.name = 'IndexBuildError';
    this.reason = reason;
  }
}

/** بناء ملف الفهرس من المستندات. بيرجّع عدد المستندات وحجم الملف. */
export async function buildIndexFile(targetPath: string, docs: IndexDoc[]): Promise<{ docs: number; bytes: number } | null> {
  const module = await loadSqlite();
  if (!module) return null;
  try {
    mkdirSync(dirname(targetPath), { recursive: true });
  } catch (error) {
    throw new IndexBuildError(describeFsError(error, 'مش قادر أعمل مجلد الفهرس'));
  }
  let db: InstanceType<SqliteModule['DatabaseSync']> | null = null;
  try {
    db = new module.DatabaseSync(targetPath);
    db.exec('DROP TABLE IF EXISTS docs_fts');
    db.exec('DROP TABLE IF EXISTS docs');
    // جدول المحتوى: النص الأصلي مرة واحدة، وجنبه النص المطبّع اللي بيتفهرس.
    // FTS5 بمحتوى خارجي (`content='docs'`) بيخزّن الفهرس بس مش نسخة تانية من النص،
    // وده اللي بينزّل حجم الملف من 289 ميجا لحوالي النص + الفهرس.
    db.exec(
      'CREATE TABLE docs (rowid INTEGER PRIMARY KEY, id TEXT NOT NULL UNIQUE, source TEXT NOT NULL, kind TEXT NOT NULL, citation TEXT NOT NULL, text TEXT NOT NULL, text_norm TEXT NOT NULL, branch TEXT, verified INTEGER NOT NULL)'
    );
    db.exec(
      "CREATE VIRTUAL TABLE docs_fts USING fts5(text_norm, content='docs', content_rowid='rowid', tokenize='unicode61 remove_diacritics 2')"
    );
    const insertDoc = db.prepare(
      'INSERT OR REPLACE INTO docs (id, source, kind, citation, text, text_norm, branch, verified) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'
    );
    db.exec('BEGIN');
    for (const doc of docs) {
      // النص المفهرس مطبّع بنفس `normalise.ts` اللي كل المسارات بتستخدمه،
      // فـ«تطليق» و«الطلاق» و«ضرر/الضرر» بيتقابلوا في نفس الفهرس.
      insertDoc.run(
        doc.id,
        doc.source,
        doc.kind,
        doc.citation,
        doc.text.slice(0, STORE_TEXT_CHARS),
        tokenise(doc.text.slice(0, INDEX_TEXT_CHARS[doc.source] ?? 900)).join(' '),
        doc.branch ?? null,
        doc.verified ? 1 : 0
      );
    }
    db.exec('COMMIT');
    // المحتوى الخارجي لازم يتزامن مع الجدول بعد الإدخال المباشر.
    db.exec("INSERT INTO docs_fts (docs_fts) VALUES ('rebuild')");
    db.exec('CREATE INDEX IF NOT EXISTS docs_source ON docs (source)');
  } catch (error) {
    // فهرس ناقص أخطر من مفيش فهرس: بنمسح الملف عشان ما يتقراش بالغلط، وبنطلع بالسبب.
    try {
      db?.close();
    } catch {
      /* المقفول أصلًا */
    }
    db = null;
    try {
      rmSync(targetPath, { force: true });
    } catch {
      /* الملف مقفول: مش مشكلة، اللي بعده بيفشل برضه */
    }
    throw new IndexBuildError(describeFsError(error, 'القرص أو المساحة'));
  } finally {
    try {
      db?.close();
    } catch {
      /* اتقفل خلاص */
    }
  }
  return { docs: docs.length, bytes: existsSync(targetPath) ? statSync(targetPath).size : 0 };
}

/** بحث في الفهرس. بيرجّع null لو SQLite مش متاح أو الملف مش موجود. */
export async function queryIndexFile(
  indexPath: string,
  query: string,
  limit = 12
): Promise<IndexQueryHit[] | null> {
  const module = await loadSqlite();
  if (!module) return null;
  if (!existsSync(indexPath)) return null;
  const text = String(query ?? '').trim();
  if (!text) return [];

  const db = new module.DatabaseSync(indexPath);
  try {
    const statement = db.prepare(
      `SELECT docs.id AS id, docs.citation AS citation, bm25(docs_fts) AS rank, docs.text AS body
         FROM docs_fts JOIN docs ON docs.rowid = docs_fts.rowid
        WHERE docs_fts MATCH ?
        ORDER BY rank
        LIMIT ?`
    );
    const rows = statement.all(ftsQuery(tokenise(text).join(' ')), limit) as Array<{
      id: string;
      citation: string;
      rank: number;
      snip: string;
      body: string;
    }>;
    return rows.map((row) => ({
      id: row.id,
      citation: row.citation ?? row.id,
      // bm25 بيرجّع قيمة سالبة أصغر = أحسن؛ بنقلبها لدرجة موجبة للمقارنة والعرض.
      score: Math.round(-row.rank * 1000) / 1000,
      // المقتطف من النص الأصلي (مش المطبّع) عشان يبان مقروء للمستخدم.
      snippet: row.body ? buildSnippet(cleanSnippetText(row.body), tokenise(text)) : row.snip ?? '',
    }));
  } catch {
    return null;
  } finally {
    db.close();
  }
}

/** تحويل استعلام المستخدم لصيغة FTS5 آمنة (كلمات مربوطة بـOR، من غير رموز خاصة). */
export function ftsQuery(query: string): string {
  const words = String(query ?? '')
    .replace(/["'()*:^~-]/g, ' ')
    .split(/\s+/)
    .map((word) => word.trim())
    .filter((word) => word.length > 1);
  if (!words.length) return '""';
  return words.map((word) => `"${word}"`).join(' OR ');
}

/** سبب مفهوم بالعربي لفشل الملفات (مساحة/صلاحيات/قرص مقفول). */
export function describeFsError(error: unknown, prefix: string): string {
  const code = (error as { code?: string } | null)?.code ?? '';
  if (code === 'ENOSPC') return `${prefix}: المساحة على القرص مش كفاية`;
  if (code === 'EACCES' || code === 'EPERM') return `${prefix}: مفيش صلاحية كتابة في المكان ده`;
  if (code === 'EROFS') return `${prefix}: القرص للقراءة فقط`;
  if (code === 'EBUSY') return `${prefix}: الملف مقفول من برنامج تاني`;
  const message = (error as { message?: string } | null)?.message ?? String(error ?? '');
  return `${prefix}: ${message.slice(0, 160)}`;
}

/** تنضيف نص المقتطف من زخرفة الجداول والفواصل اللي بتيجي من مستندات المكتبة
 *  المنسوخة من ملفات Word: خطوط `+-----+` و`=====` و`|` المتكررة، وسطور الفراغ.
 *  من غير التنضيف ده المقتطف بيطلع «+------------------------------+» بدل كلام. */
export function cleanSnippetText(text: string): string {
  return String(text ?? '')
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => {
      if (!line) return false;
      // سطر كله رموز جدول/فواصل: مش كلام.
      if (/^[+\-=_|*~#\s]+$/.test(line)) return false;
      // سطر أغلبه رموز (أقل من 3 حروف/أرقام عربية أو لاتينية): مش كلام.
      const letters = (line.match(/[\u0621-\u064Aa-zA-Z0-9]/g) ?? []).length;
      return letters >= 3;
    })
    .map((line) => line.replace(/\|/g, ' ').replace(/\s{2,}/g, ' ').trim())
    .filter(Boolean)
    .join(' ');
}
