/** البحث الموحّد: نقطة واحدة كل مسارات الذكاء القضائي بتسأل منها.
 *
 * المرحلة 0 (دي): الواجهة والشكل والمعرّف. **مفيش تغيير سلوك** — الدالة دي
 * بتنادي نفس الدوال القديمة بالحرف (`searchLegalCorpus` للموسوعة والمكتبة
 * والكتب، و`retrieve` لمواد القاموس) وبس بتوحّد الشكل وتدّي كل نتيجة معرّف
 * استشهاد واحد. أي اختلاف في النتايج يبقى عيب، وسكربت المطابقة
 * (`scripts/verify-retrieval-parity.mjs`) بيمسكه.
 *
 * المرحلة 1 (بعد كده): نفس الدالة هتخدم فهرس FTS5 من `store.ts` بدل الحساب
 * في الذاكرة — والعقد (`RetrievalResult`) ما بيتغيّرش.
 *
 * ملاحظة تشغيل: الموسوعة والكتب بتتقرا من القرص (`node:fs`)، فالوحدة دي
 * للسيرفر بس — مش للواجهة.
 */

import { searchLegalCorpus } from '../assistantCorpus';
import { retrieve } from '../retriever';
import { citationOfArticle, citationOfBookPage, citationOfLibraryDocument, deadlineId } from './citationId';
import type { CitationRef, RetrievalHit, RetrievalResult, RetrievalSource, SearchOptions } from './types';

const DEFAULT_LIMIT = 12;

function emptyBySource(): Record<RetrievalSource, RetrievalHit[]> {
  return { article: [], library: [], book: [], deadline: [] };
}

/** بحث واحد بيرجّع كل حاجة بالشكل الموحّد. */
export function search(query: string, options: SearchOptions = {}): RetrievalResult {
  const started = Date.now();
  const text = String(query ?? '').trim();
  const bySource = emptyBySource();
  if (!text) {
    return { query: '', terms: [], hits: [], bySource, found: false, tookMs: 0 };
  }

  const wanted = options.sources ? new Set(options.sources) : null;
  let terms: string[] = [];
  const allow = (source: RetrievalSource) => !wanted || wanted.has(source);
  const limit = options.limit ?? DEFAULT_LIMIT;

  // 1) الموسوعة + المكتبة + الكتب: نفس النداء اللي المساعد بيستخدمه.
  if (allow('article') || allow('library') || allow('book')) {
    const kinds = options.kinds
      ? (options.kinds.filter((kind) => kind !== 'deadline') as Array<'article' | 'defence' | 'memo' | 'pleading' | 'contract' | 'book'>)
      : undefined;
    const corpus = searchLegalCorpus(text, { limit, kinds });
    terms = corpus.terms;
    for (const hit of corpus.articles) {
      if (!allow('article')) continue;
      bySource.article.push({
        citation: citationOfArticle({
          code: hit.law,
          number: hit.number,
          citationAr: hit.citation,
          gazetteVerified: hit.verified,
          sourceUrl: hit.source,
          branch: hit.branch,
        }),
        text: hit.text,
        snippet: hit.snippet,
        score: hit.score,
        termsMatched: hit.termsMatched,
      });
    }
    for (const hit of corpus.library) {
      if (!allow('library')) continue;
      bySource.library.push({
        citation: citationOfLibraryDocument(hit),
        text: hit.text,
        snippet: hit.snippet,
        score: hit.score,
        termsMatched: hit.termsMatched,
      });
    }
    for (const hit of corpus.books) {
      if (!allow('book')) continue;
      bySource.book.push({
        citation: citationOfBookPage({
          id: hit.id,
          citation: hit.citation,
          page: (hit as { page?: number }).page,
          verified: hit.verified,
          source: hit.source,
          title: hit.lawTitle,
        }),
        text: hit.text,
        snippet: hit.snippet,
        score: hit.score,
        termsMatched: hit.termsMatched,
      });
    }
    for (const deadline of corpus.deadlines) {
      if (!allow('deadline')) continue;
      const citation: CitationRef = {
        id: deadlineId(deadline.id),
        kind: 'deadline',
        citationAr: deadline.citation,
        verified: Boolean(deadline.verified),
        branch: deadline.branch,
      };
      bySource.deadline.push({
        citation,
        text: deadline.articleText,
        snippet: deadline.articleText.slice(0, 240),
        score: 1,
        termsMatched: 0,
      });
    }
  }

  // 2) مواد القاموس: اللي `retrieve` بيرجّعه للاستوديو. بتتضاف لو مش موجودة
  //    بنفس معرّف الاستشهاد — مش بديل عن نتيجة الموسوعة، وزيادة عليها.
  if (allow('article')) {
    const lexicon = retrieve(text, { branch: (options.branch as never) ?? undefined });
    const known = new Set(bySource.article.map((hit) => hit.citation.id));
    for (const article of lexicon.articles) {
      const citation = citationOfArticle(article);
      if (known.has(citation.id)) continue;
      known.add(citation.id);
      bySource.article.push({
        citation,
        text: article.text,
        snippet: article.snippet,
        score: article.score,
        termsMatched: article.termsMatched,
      });
    }
  }

  const hits = [...bySource.article, ...bySource.library, ...bySource.book, ...bySource.deadline];
  return {
    query: text,
    terms,
    hits,
    bySource,
    found: hits.length > 0,
    tookMs: Date.now() - started,
  };
}
