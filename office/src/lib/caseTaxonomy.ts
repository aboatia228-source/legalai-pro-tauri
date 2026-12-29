/**
 * تصنيف القضايا: القسم ثم النوع — مصدر واحد للشجرة والقوايم.
 *
 * القسم والنوع بيتخزنوا في سجل القضية بمفاتيح ثابتة (`caseSection` و`caseKind`)
 * مش بنص حر، وكل عرض (نموذج القضية، كارت التوزيع، تفاصيل القضية) بيقرا من هنا.
 * القضايا القديمة اللي الحقلين فيها فاضيين بتتعرض «غير محدد» — مفيش تخمين
 * للنوع من نص الموضوع أو المحكمة.
 */

export interface CaseSection {
  /** المفتاح اللي بيتخزن في السجل — ثابت ومستقل عن اللغة. */
  key: string;
  /** الاسم اللي بيتعرض للمستخدم. */
  label: string;
  /** أنواع القسم. الدستورية بدون فروع (قايمة فاضية). */
  kinds: readonly string[];
}

export const CASE_SECTIONS: readonly CaseSection[] = [
  { key: 'criminal', label: 'جنائي', kinds: ['جنح', 'إداري', 'جنح طفل', 'مرور', 'مخالفات', 'جنايات'] },
  { key: 'civil', label: 'مدني', kinds: ['كلي', 'جزئي', 'تعويضات', 'عمالية', 'مستعجل'] },
  { key: 'family', label: 'أسرة', kinds: ['نفس', 'ولاية على المال', 'وراثات', 'أمر على عريضة'] },
  { key: 'state_council', label: 'مجلس الدولة', kinds: ['قضاء إداري', 'الإدارية العليا', 'المحاكم الإدارية', 'المحاكم التأديبية'] },
  { key: 'constitutional', label: 'دستورية', kinds: [] },
  { key: 'economic', label: 'اقتصادي', kinds: ['جنح اقتصادية', 'جنايات اقتصادية'] },
] as const;

/** النص اللي بيتعرض للحقل الفاضي — قرار المستخدم: ممنوع التخمين. */
export const CASE_UNSPECIFIED = 'غير محدد';

export const sectionByKey = (key?: string | null): CaseSection | undefined =>
  CASE_SECTIONS.find((s) => s.key === key);

export const sectionLabel = (key?: string | null): string => sectionByKey(key)?.label || CASE_UNSPECIFIED;

/** أنواع القسم — قايمة فاضية للدستورية وللقسم اللي لسه ما اتحددش. */
export const kindsOfSection = (key?: string | null): readonly string[] => sectionByKey(key)?.kinds || [];

/** القسم اللي مالوش فروع: النوع بيختفي من النموذج خالص. */
export const sectionHasKinds = (key?: string | null): boolean => kindsOfSection(key).length > 0;

/** النوع بيتقبل بس لو من قايمة القسم نفسه — أي قيمة تانية بتترجع فاضية. */
export const normalizeKind = (sectionKey?: string | null, kind?: string | null): string => {
  const kinds = kindsOfSection(sectionKey);
  const value = String(kind || '').trim();
  return kinds.includes(value) ? value : '';
};

export const kindLabel = (kind?: string | null): string => String(kind || '').trim() || CASE_UNSPECIFIED;
