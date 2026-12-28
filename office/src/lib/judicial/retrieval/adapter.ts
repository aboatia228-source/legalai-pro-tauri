/** تحويل بين الشكل الموحّد والأشكال القديمة.
 *
 * المرحلة 0 بتحوّل المسارات على الواجهة الموحّدة **من غير تغيير سلوك**، يعني
 * الشاشات اللي لسه بتقرا `AssistantSearchResult` أو `RetrievalResult` لازم
 * تلاقي نفس اللي كانت بتلاقيه. الملف ده هو الجسر: بيرجّع الشكل القديم بالحرف
 * من نتيجة موحّدة، فمفيش مسار بيتغيّر شكله قبل مرحلته.
 */

import type { AssistantSearchResult, CitedHit } from '../assistantCorpus';
import type { RetrievalResult } from './types';

/** نتيجة موحّدة → `AssistantSearchResult` (شكل المساعد القديم). */
export function toAssistantResult(result: RetrievalResult, base: {
  question: string;
  deadlineQuestion?: boolean;
  deadlines?: AssistantSearchResult['deadlines'];
  notes?: string[];
}): AssistantSearchResult {
  const toCited = (hit: RetrievalResult['hits'][number]): CitedHit => ({
    id: hit.citation.docId ?? hit.citation.id,
    kind: (hit.citation.kind === 'article' ? 'article' : hit.citation.kind) as CitedHit['kind'],
    law: hit.citation.code ?? '',
    lawTitle: '',
    number: hit.citation.number ?? '',
    branch: hit.citation.branch ?? '',
    citation: hit.citation.citationAr,
    verified: hit.citation.verified,
    source: hit.citation.source ?? '',
    text: hit.text,
    score: hit.score,
    termsMatched: hit.termsMatched,
    snippet: hit.snippet,
  });

  const articles = result.bySource.article.map(toCited);
  const library = result.bySource.library.map(toCited);
  const books = result.bySource.book.map(toCited);
  const all = [...articles, ...library, ...books];

  return {
    found: all.length > 0 || Boolean(base.deadlines?.length),
    deadlineQuestion: Boolean(base.deadlineQuestion),
    deadlines: base.deadlines ?? [],
    notes: base.notes ?? [],
    question: base.question,
    terms: result.terms,
    articles,
    library,
    books,
    all,
    tookMs: result.tookMs,
  };
}

/** نتيجة موحّدة → أزواج (معرّف، درجة) — للمقارنة في بوابة المطابقة. */
export function citationSnapshot(result: RetrievalResult): Array<{ id: string; score: number }> {
  return result.hits.map((hit) => ({ id: hit.citation.id, score: Math.round(hit.score * 1000) / 1000 }));
}
