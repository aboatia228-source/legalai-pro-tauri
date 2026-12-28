/**
 * تسلسل زرار الرجوع في أندرويد (زرار النظام والجستشر).
 *
 * المشكلة: أندرويد بيسلّم ضغطة الرجوع للنشاط، والنشاط كان بيقفل على طول — فالمستخدم
 * جوه «تعديل قضية» بيطلع من التطبيق بدل ما يرجع خطوة، وفي الرئيسية بيخرج من أول ضغطة.
 *
 * الحل: الشل الأصلي (MainActivity) بيسأل الواجهة الأول عن طريق `window.__legalaiBack`،
 * والواجهة بترد بواحد من تلاتة:
 *   handled — عملت حاجة: قفلت طبقة مفتوحة، أو رجعت للرئيسية، أو عرضت تنبيه الخروج
 *   exit    — مفيش حاجة ترجع ليها: التطبيق يتنزّل (moveTaskToBack) مش تقتل العملية
 *   unhandled — الواجهة مش موجودة/لسه بتفتح: نفس مصير exit
 *
 * الطبقات (مودال، شيت، قايمة، لوحة) بتسجّل نفسها وهي مفتوحة، والأعلى أولوية بيتقفل
 * الأول — نفس ترتيب الشاشة من تحت لفوق. التسجيل هنا بره React عشان الشل يقدر يسأل
 * حتى قبل ما أول رسم يخلص.
 */

export type BackResult = 'handled' | 'exit' | 'unhandled';

/** أولويات الطبقات: الرقم الأعلى = أقرب للسطح = بيتقفل الأول. */
export const BACK_ORDER = {
  /** نتايج البحث في الشريط العلوي */
  searchResults: 20,
  /** قايمة الإضافة السريعة في الشريط العلوي */
  quickActions: 22,
  /** لوحة الاتصال في الشريط العلوي */
  connectionPanel: 24,
  /** مركز الإشعارات في الشريط العلوي (وكذلك شيت إشعارات المكتب على التليفون) */
  notices: 26,
  /** قايمة إجراءات الصف (تعديل/حذف/...) */
  actionMenu: 30,
  /** قايمة النسخ/اللصق اللي بتطلع على الحقول */
  inputMenu: 32,
  /** لوحة المساعد العايمة */
  robotPanel: 40,
  /** ملف الموكل */
  dossier: 50,
  /** ملف القضية */
  caseDetails: 52,
  /** ملفات التليفون */
  phoneFiles: 54,
  /** فورمات الإضافة/التعديل (قضية، جلسة، موكل، إعلان، عهدة، ملاحظة، مالية، كشف) */
  formModal: 56,
  /** قايمة «المزيد» في الشريط السفلي */
  moreMenu: 60,
  /** توقيع المصمم */
  designer: 62,
} as const;

/** مدة اعتبار ضغطة الرجوع الأولى في الرئيسية «تأكيد» للضغطة اللي بعدها. */
export const BACK_EXIT_WINDOW_MS = 2000;

/** تنبيه الرئيسية: أول ضغطة بتقول للمستخدم إن التانية بتخرج. */
export const BACK_EXIT_HINT = 'اضغط رجوع تاني للخروج';

/**
 * قرار ضغطة الرجوع لما مفيش طبقة مفتوحة:
 *   tab  — كان في تبويب غير الرئيسية: يرجع للرئيسية
 *   hint — أول ضغطة في الرئيسية: تنبيه، والتطبيق يفضل شغال
 *   exit — تاني ضغطة جوه المدة: التطبيق يتنزّل
 * بترجع كمان قيمة armedAt الجديدة (وقت بداية التأكيد، أو صفر بعد الخروج/التنبيه الجديد).
 */
export function decideRootBack(state: { onTab: boolean; now: number; armedAt: number }): {
  action: 'tab' | 'hint' | 'exit';
  armedAt: number;
} {
  if (state.onTab) return { action: 'tab', armedAt: 0 };
  if (state.armedAt > 0 && state.now - state.armedAt <= BACK_EXIT_WINDOW_MS) return { action: 'exit', armedAt: 0 };
  return { action: 'hint', armedAt: state.now };
}

/** اسم الدالة اللي الشل الأصلي بينادي عليها. */
export const BACK_BRIDGE_NAME = '__legalaiBack';

type BackLayer = { label: string; order: number; seq: number; run: () => void };

const layers = new Map<number, BackLayer>();
let sequence = 0;
let rootHandler: (() => BackResult) | null = null;

/**
 * تسجيل طبقة مفتوحة. بيرجع دالة الفك — لازم تتنادى في cleanup عشان الطبقة
 * تخرج من الترتيب أول ما تتقفل.
 */
export function registerBackLayer(order: number, run: () => void, label = ''): () => void {
  sequence += 1;
  const entry: BackLayer = { label, order, seq: sequence, run };
  layers.set(entry.seq, entry);
  return () => {
    layers.delete(entry.seq);
  };
}

/** الطبقة اللي على السطح دلوقتي (أعلى أولوية، وبعدها الأحدث تسجيلًا). */
export function topBackLayer(): { label: string; order: number } | null {
  const top = topLayer();
  return top ? { label: top.label, order: top.order } : null;
}

/** كل الطبقات المسجّلة مرتبة من السطح للأرض — للتشخيص والاختبارات. */
export function listBackLayers(): { label: string; order: number }[] {
  return [...layers.values()]
    .sort((a, b) => (b.order - a.order) || (b.seq - a.seq))
    .map((l) => ({ label: l.label, order: l.order }));
}

/** المعالج الأخير: اللي بيشتغل لما مفيش طبقة مفتوحة (تبويب ← الرئيسية ← خروج). */
export function setRootBackHandler(handler: (() => BackResult) | null): () => void {
  rootHandler = handler;
  return () => {
    if (rootHandler === handler) rootHandler = null;
  };
}

/** ينفّذ ضغطة رجوع واحدة. */
export function runBack(): BackResult {
  const top = topLayer();
  if (top) {
    try {
      top.run();
    } catch {
      /* طبقة وقعت وهي بتتقفل: ما نخرجش من التطبيق بدالها */
    }
    return 'handled';
  }
  if (!rootHandler) return 'unhandled';
  try {
    return rootHandler();
  } catch {
    return 'unhandled';
  }
}

function topLayer(): BackLayer | null {
  let top: BackLayer | null = null;
  for (const layer of layers.values()) {
    if (!top || layer.order > top.order || (layer.order === top.order && layer.seq > top.seq)) top = layer;
  }
  return top;
}

/**
 * تركيب الدالة اللي الشل الأصلي بينادي عليها. بترجع دالة الفك.
 * على الكمبيوتر مفيش حد بينادي عليها، فوجودها مش مؤثر.
 */
export function installBackBridge(): () => void {
  if (typeof window === 'undefined') return () => {};
  const host = window as unknown as Record<string, unknown>;
  const bridge = () => runBack();
  host[BACK_BRIDGE_NAME] = bridge;
  return () => {
    if (host[BACK_BRIDGE_NAME] === bridge) delete host[BACK_BRIDGE_NAME];
  };
}

/** تصفير الحالة — للاختبارات بس. */
export function resetBackNav(): void {
  layers.clear();
  sequence = 0;
  rootHandler = null;
}
