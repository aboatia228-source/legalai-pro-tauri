/** معرّف الاستشهاد الواحد: كل نتيجة استرجاع ليها مفتاح واحد ثابت.
 *
 * قبل كده كل مصدر كان بيعرّف نفسه بطريقته: المواد بـ`code/number`، والكتب بـ
 * `bookKey/page`، ومستندات المكتبة بالعنوان (اللي مش فريد). من غير معرّف واحد،
 * `citationCheck.ts` مش قادر يتحقق من استشهاد جه من الكتب أو من المكتبة.
 *
 * الصيغة:
 *   article:<code>/<number>   مثال: article:penal/215
 *   book:<bookKey>:<page>     مثال: book:wasit:143
 *   library:<docId>           مثال: library:defence-0007
 */

import type { CitationRef, RetrievalKind } from './types';

const SEP = ':';

/** تطبيع جزء من المعرّف: مسافات مساوية وتقليم — مش تطبيع عربي (ده في `normalise.ts`). */
const keyPart = (value: string) => String(value ?? '').trim().replace(/\s+/g, ' ');

export function articleId(code: string, number: string): string {
  return `article${SEP}${keyPart(code)}/${keyPart(number)}`;
}

export function bookId(bookKey: string, page: number): string {
  return `book${SEP}${keyPart(bookKey)}${SEP}${Math.max(1, Math.round(page))}`;
}

export function libraryId(docId: string): string {
  return `library${SEP}${keyPart(docId)}`;
}

export function deadlineId(family: string): string {
  return `deadline${SEP}${keyPart(family)}`;
}

export interface ParsedCitationId {
  source: 'article' | 'book' | 'library' | 'deadline' | null;
  code?: string;
  number?: string;
  bookKey?: string;
  page?: number;
  docId?: string;
  family?: string;
}

/** قراءة المعرّف: بترجّع `source: null` لو الشكل مش معروف — المستدعي يقرر. */
export function parseCitationId(id: string): ParsedCitationId {
  const raw = keyPart(id);
  const cut = raw.indexOf(SEP);
  if (cut <= 0) return { source: null };
  const head = raw.slice(0, cut);
  const rest = raw.slice(cut + 1);
  if (head === 'article') {
    const slash = rest.indexOf('/');
    if (slash <= 0) return { source: null };
    return { source: 'article', code: rest.slice(0, slash), number: rest.slice(slash + 1) };
  }
  if (head === 'book') {
    const lastSep = rest.lastIndexOf(SEP);
    if (lastSep <= 0) return { source: null };
    const page = Number(rest.slice(lastSep + 1));
    if (!Number.isFinite(page)) return { source: null };
    return { source: 'book', bookKey: rest.slice(0, lastSep), page: Math.round(page) };
  }
  if (head === 'library') return { source: 'library', docId: rest };
  if (head === 'deadline') return { source: 'deadline', family: rest };
  return { source: null };
}

/** معرّف مادة من القاموس/المتن (`CoreArticle`). */
export function citationOfArticle(article: {
  code: string;
  number: string;
  citationAr: string;
  gazetteVerified: boolean;
  sourceUrl?: string;
  branch?: string;
  codeTitle?: string;
  documentId?: string;
}): CitationRef {
  return {
    id: articleId(article.code, article.number),
    kind: 'article',
    citationAr: article.citationAr,
    docId: article.documentId,
    code: article.code,
    number: article.number,
    verified: Boolean(article.gazetteVerified),
    source: article.sourceUrl,
    sourceTitle: article.codeTitle,
    branch: article.branch,
  };
}

/** معرّف مستند من مكتبة الدفوع/الصيغ (`CorpusDocument` في المساعد). */
export function citationOfLibraryDocument(document: {
  id: string;
  kind: RetrievalKind;
  citation: string;
  verified: boolean;
  source: string;
  branch?: string;
  lawTitle?: string;
}): CitationRef {
  return {
    id: libraryId(document.id),
    kind: document.kind,
    citationAr: document.citation,
    docId: document.id,
    verified: Boolean(document.verified),
    source: document.source,
    sourceTitle: document.lawTitle,
    branch: document.branch,
  };
}

/** معرّف صفحة كتاب. */
export function citationOfBookPage(hit: {
  id: string;
  bookKey?: string;
  title?: string;
  citation: string;
  page?: number;
  verified?: boolean;
  source?: string;
  documentId?: string;
}): CitationRef {
  const parsed = parseCitationId(hit.id);
  const key = hit.bookKey ?? parsed.bookKey ?? hit.id;
  const page = Math.max(1, Math.round(hit.page ?? parsed.page ?? 1));
  return {
    id: bookId(key, page),
    kind: 'book',
    citationAr: hit.citation,
    docId: hit.documentId,
    bookKey: key,
    page,
    verified: Boolean(hit.verified),
    source: hit.source ?? hit.title,
  };
}

/** مقارنة معرّفين بعد التطبيع — للتحقق ومنع التكرار. */
export function sameCitation(a: string, b: string): boolean {
  return keyPart(a) === keyPart(b);
}
