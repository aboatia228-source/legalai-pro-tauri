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
import { ensureRetrievalIndex, defaultIndexPath } from './build';
import { queryIndexFile } from './store';
import { retrieve } from '../retriever';
import { citationOfArticle, citationOfBookPage, citationOfLibraryDocument, deadlineId, parseCitationId } from './citationId';
import { tokenise } from '../normalise';
import type { CitationRef, RetrievalHit, RetrievalKind, RetrievalResult, RetrievalSource, SearchOptions } from './types';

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
          codeTitle: hit.lawTitle,
          documentId: hit.id,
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
          documentId: hit.id,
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

/** أوزان المصادر للاسترجاع الواسع: المادة القانونية أولى من صفحة كتاب،
 *  وصفحة الكتاب أولى من مستند مكتبة عام. الأوزان بتتطبّق على نتايج الفهرس بس —
 *  نتايج القاموس بتحتفظ بدرجاتها زي ما هي عشان مطابقتها ما تتغيّرش. */
const SOURCE_WEIGHT: Record<RetrievalSource, number> = {
  article: 1,
  deadline: 1,
  book: 0.6,
  library: 0.5,
};

/** أقصى عدد نتايج بيرجّعها الفهرس قبل الدمج — الاسترجاع الواسع محتاج أفق أوسع. */
const RECALL_LIMIT = 40;

/** بحث موحّد بيدمج طبقتين:
 *
 *  1) **الدقة**: `search()` — قاموس المسائل + الموسوعة + المكتبة (زي ما هي بالحرف).
 *  2) **الاسترجاع الواسع**: فهرس FTS5 — صفحات الكتب ومستندات المكتبة، وأي حاجة
 *     القاموس ما وصلهاش (زي القوالب اللي بيرجّع فيها صفر).
 *
 *  النتايج الدقيقة بتفضل زي ما هي وبنفس ترتيبها، والفهرس بيضيف اللي مش موجود
 *  بمعرّف الاستشهاد (منع تكرار واحد)، وبوزن لكل مصدر. كده السرعة والتغطية
 *  بتزيد من غير ما دقة القاموس تقل.
 */
export async function searchAsync(
  query: string,
  options: SearchOptions & { indexPath?: string } = {},
): Promise<RetrievalResult> {
  const started = Date.now();
  const text = String(query ?? '').trim();
  if (!text) return { query: '', terms: [], hits: [], bySource: emptyBySource(), found: false, tookMs: 0 };

  const precision = search(text, options);
  const indexPath = options.indexPath ?? defaultIndexPath();
  const ready = await ensureRetrievalIndex(indexPath);
  if (!ready) return precision;

  const rows = (await queryIndexFile(ready, text, RECALL_LIMIT)) ?? [];
  if (!rows.length) return { ...precision, tookMs: Date.now() - started };

  const bySource = emptyBySource();
  const known = new Set<string>();
  const push = (source: RetrievalSource, hit: RetrievalHit) => {
    if (known.has(hit.citation.id)) return;
    known.add(hit.citation.id);
    bySource[source].push(hit);
  };

  // الدقة الأول: بتحدد الترتيب والدرجات.
  for (const source of ['article', 'library', 'book', 'deadline'] as RetrievalSource[]) {
    for (const hit of precision.bySource[source]) push(source, hit);
  }

  // بعدها الاسترجاع الواسع: اللي مش موجود بس.
  const wanted = options.sources ? new Set(options.sources) : null;
  for (const row of rows) {
    const parsed = parseCitationId(row.id);
    const source: RetrievalSource = parsed.source === 'book' ? 'book' : parsed.source === 'library' ? 'library' : 'article';
    if (wanted && !wanted.has(source)) continue;
    if (known.has(row.id)) continue;
    const citation: CitationRef = {
      id: row.id,
      kind: (source === 'book' ? 'book' : source === 'library' ? 'library' : 'article') as RetrievalKind,
      citationAr: row.citation || row.id,
      code: parsed.code,
      number: parsed.number,
      bookKey: parsed.bookKey,
      page: parsed.page,
      docId: parsed.docId,
      verified: false,
    };
    push(source, {
      citation,
      text: row.snippet,
      snippet: row.snippet,
      score: Math.round(row.score * SOURCE_WEIGHT[source] * 1000) / 1000,
      termsMatched: 0,
    });
  }

  const limit = options.limit ?? DEFAULT_LIMIT;
  for (const source of Object.keys(bySource) as RetrievalSource[]) {
    bySource[source] = bySource[source]
      .slice(0, Math.max(limit, source === 'article' ? bySource[source].length : limit))
      .sort((a, b) => b.score - a.score);
  }
  const hits = [...bySource.article, ...bySource.library, ...bySource.book, ...bySource.deadline];
  return {
    query: text,
    terms: precision.terms.length ? precision.terms : tokenise(text),
    hits,
    bySource,
    found: hits.length > 0,
    tookMs: Date.now() - started,
  };
}
