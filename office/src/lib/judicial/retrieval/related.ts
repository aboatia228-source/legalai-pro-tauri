/** مواد ومراجع ذات صلة بقالب من «طلباتي».
 *
 * المشكلة اللي الملف ده بيحلها: أول تجربة كانت بتبعت عنوان القالب + أول 600 حرف
 * من متنه، فكلمات المتن العامة («السيد / المحكمة / بتاريخ / الدعوى») كانت بتغلب
 * كلمات الموضوع — وطلعت نتيجة «قانون نقابة المهن التعليمية» جوه دعوى تطليق للضرر.
 *
 * الحل: استعلامين منفصلين — **العنوان** (بوزن أعلى) و**الكلمات المفتاحية**
 * المستخرجة من المتن (`keyTerms`) — وبعدين دمج: نتايج العنوان الأول، ونتايج
 * المتن اللي مش موجودة، مع درجة مضاعفة لنتايج العنوان.
 */

import { keyTerms } from '../retriever';
import { cleanSnippetText } from './store';
import { searchAsync } from './search';
import type { RetrievalHit, RetrievalResult } from './types';

export interface RelatedTemplateInput {
  title: string;
  body?: string;
}

export interface RelatedResult extends RetrievalResult {
  /** كلمات العنوان اللي اتسأل بيها. */
  titleTerms: string[];
  /** كلمات المتن اللي اتسأل بيها. */
  bodyTerms: string[];
}

/** وزن نتايج العنوان مقابل نتايج المتن. */
const TITLE_WEIGHT = 2;

export async function relatedForTemplate(input: RelatedTemplateInput, limit = 6): Promise<RelatedResult> {
  const started = Date.now();
  const title = String(input.title ?? '').trim();
  const body = String(input.body ?? '').trim();
  const titleTerms = keyTerms(title, 8);
  const bodyTerms = keyTerms(body, 12).filter((term) => !titleTerms.includes(term));

  const empty = (): RelatedResult => ({
    query: title,
    terms: titleTerms,
    hits: [],
    bySource: { article: [], library: [], book: [], deadline: [] },
    found: false,
    tookMs: 0,
    titleTerms,
    bodyTerms,
  });
  if (!titleTerms.length && !bodyTerms.length) return empty();

  // 1) العنوان أولًا — هو اللي بيقول نوع المستند.
  const titleResult = titleTerms.length ? await searchAsync(titleTerms.join(' '), { limit }) : null;
  // 2) بعدين كلمات المتن — عشان نلقط مواد ليها علاقة بالموضوع مش بالعنوان.
  const bodyResult = bodyTerms.length ? await searchAsync(bodyTerms.join(' '), { limit }) : null;

  const seen = new Set<string>();
  const merged: RetrievalHit[] = [];
  const push = (hit: RetrievalHit, weight: number) => {
    if (seen.has(hit.citation.id)) return;
    seen.add(hit.citation.id);
    // المقتطف بيتنضف من زخرفة الجداول قبل ما يظهر للمحامي.
    merged.push({
      ...hit,
      snippet: cleanSnippetText(hit.snippet || hit.text).slice(0, 220),
      score: Math.round(hit.score * weight * 1000) / 1000,
    });
  };
  for (const hit of titleResult?.hits ?? []) push(hit, TITLE_WEIGHT);
  for (const hit of bodyResult?.hits ?? []) push(hit, 1);

  // الترتيب: عدد كلمات العنوان المطابقة أولًا (نتيجة فيها كلمتين من العنوان
  // أقرب للموضوع من نتيجة فيها كلمة واحدة ودرجة عالية)، وبعدها الدرجة.
  const matches = (hit: RetrievalHit) => {
    const text = `${hit.citation.citationAr} ${hit.text} ${hit.snippet}`;
    return titleTerms.filter((term) => text.includes(term)).length;
  };
  merged.sort((a, b) => matches(b) - matches(a) || b.score - a.score);
  const hits = merged.slice(0, limit);
  const bySource: RelatedResult['bySource'] = { article: [], library: [], book: [], deadline: [] };
  for (const hit of hits) {
    const source: RelatedResult['hits'][number] extends never ? never : 'article' | 'library' | 'book' =
      hit.citation.kind === 'book' ? 'book' : hit.citation.docId ? 'library' : 'article';
    bySource[source].push(hit);
  }

  return {
    query: [titleTerms.join(' '), bodyTerms.join(' ')].filter(Boolean).join(' | '),
    terms: [...titleTerms, ...bodyTerms],
    hits,
    bySource,
    found: hits.length > 0,
    tookMs: Date.now() - started,
    titleTerms,
    bodyTerms,
  };
}

/** مقياس صلة بسيط وصريح: نسبة النتايج اللي فيها كلمة من كلمات العنوان.
 *  مش بديل عن تقييم بشري، بس بيمنع إن الجودة تنزل من غير ما حد ياخد باله. */
export function titleRelevance(hits: RetrievalHit[], titleTerms: string[]): number {
  if (!hits.length) return 0;
  // شرط صارم: لازم **كلمتين** من العنوان على الأقل (أو الكلمة الوحيدة لو العنوان
  // كلمة واحدة) — كلمة واحدة بتتحقق من «الموسوعة العلمية» وبتخدع الرقم.
  const need = Math.min(2, titleTerms.length || 1);
  const matched = hits.filter((hit) => {
    const text = `${hit.citation.citationAr} ${hit.text} ${hit.snippet}`;
    return titleTerms.filter((term) => text.includes(term)).length >= need;
  }).length;
  return Math.round((matched / hits.length) * 100) / 100;
}
