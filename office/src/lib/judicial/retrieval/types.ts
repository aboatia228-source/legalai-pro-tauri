/** الشكل الموحّد لنتيجة الاسترجاع في كل مسارات الذكاء القضائي.
 *
 * كان كل مسار بيرجّع شكله: `retriever.ts` بيرجّع مواد القاموس، و`assistantCorpus.ts`
 * بيرجّع `AssistantSearchResult`، و`booksCorpus.ts` بيرجّع صفحات. الشكل ده هو
 * العقد الواحد اللي كل المسارات (استوديو · مساعد · طلباتي · كتب) هتتكلم بيه،
 * وكل نتيجة فيها **معرّف استشهاد واحد** (`citationId.ts`) عشان التحقق
 * (`citationCheck.ts`) يقدر يتحقق من أي مصدر بنفس الكود.
 */

/** من فين جت النتيجة. */
export type RetrievalSource = 'article' | 'library' | 'book' | 'deadline';

/** نوع المستند المسترجع. */
export type RetrievalKind = 'article' | 'defence' | 'memo' | 'pleading' | 'contract' | 'book' | 'deadline';

/** إشارة الاستشهاد: اللي بيتكتب في الهامش واللي بيتحقق منه. */
export interface CitationRef {
  /** المعرّف الموحّد: `article:<code>/<number>` · `book:<bookKey>:<page>` · `library:<docId>`. */
  id: string;
  kind: RetrievalKind;
  /** نص الاستشهاد اللي بيتعرض للمستخدم («المادة 215 من قانون العقوبات»). */
  citationAr: string;
  /** كود القانون (للمواد). */
  code?: string;
  /** رقم المادة (للمواد). */
  number?: string;
  /** مفتاح الكتاب (للكتب). */
  bookKey?: string;
  /** رقم الصفحة (للكتب). */
  page?: number;
  /** معرّف مستند المكتبة (للدفوع/المذكرات/الصيغ). */
  docId?: string;
  /** متحقّق من الجريدة الرسمية أو من نص المصدر. */
  verified: boolean;
  /** مصدر النص (رابط أو اسم ملف). */
  source?: string;
  /** عنوان المصدر (اسم القانون/الكتاب) — للعرض في الشاشات. */
  sourceTitle?: string;
  /** القسم القضائي اللي النتيجة بتخدمه. */
  branch?: string;
}

/** نتيجة واحدة بالشكل الموحّد. */
export interface RetrievalHit {
  citation: CitationRef;
  /** النص الكامل للمستند المسترجع. */
  text: string;
  /** المقتطف اللي بيتعرض. */
  snippet: string;
  /** درجة الصلة (نفس درجة المسار الأصلي — مفيش إعادة حساب في المرحلة دي). */
  score: number;
  /** عدد كلمات الاستعلام اللي اتطابقت. */
  termsMatched: number;
}

/** نتيجة استرجاع كاملة. */
export interface RetrievalResult {
  query: string;
  terms: string[];
  hits: RetrievalHit[];
  /** نفس النتايج مقسّمة بالمصدر — الشاشات بتعرض بالمجموعة. */
  bySource: Record<RetrievalSource, RetrievalHit[]>;
  found: boolean;
  tookMs: number;
}

/** خيارات البحث الموحّد. */
export interface SearchOptions {
  /** حد أقصى لكل مصدر (زي ما كل مسار كان بيعمل). */
  limit?: number;
  /** نستدعي مصادر معيّنة بس. */
  sources?: RetrievalSource[];
  /** أنواع مستندات معيّنة بس (زي `kinds` في المساعد). */
  kinds?: RetrievalKind[];
  /** القسم القضائي لو معروف من بره. */
  branch?: string | null;
}

export const EMPTY_RESULT = (query: string, terms: string[] = [], tookMs = 0): RetrievalResult => ({
  query,
  terms,
  hits: [],
  bySource: { article: [], library: [], book: [], deadline: [] },
  found: false,
  tookMs,
});
