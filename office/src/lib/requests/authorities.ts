/** الجهات الأربع اللي بيتبعت لها الطلب.
 *
 * صاحب المكتب حدّد الصفحة الرئيسية بأربع جهات (الأسرة · النيابة · المحاكم ·
 * الشرطة) + «كتابة طلب حر». التقسيم هنا بيقول كل قالب بيروح لمين:
 *  - المخاطَب في القالب هو الأدق (مأمور شرطة / محامي عام / رئيس محكمة)،
 *    فبنقراه الأول.
 *  - بعد كده التصنيف: «أسرة» لعائلتها، و«جنائي» للنيابة، والباقي للمحاكم.
 */

import type { RequestTemplate } from './types';

export type AuthorityId = 'family' | 'prosecution' | 'courts' | 'police';

export interface Authority {
  id: AuthorityId;
  label: string;
  /** جملة قصيرة تحت العنوان: بتروح فين. */
  hint: string;
}

export const AUTHORITIES: Authority[] = [
  { id: 'family', label: 'الأسرة', hint: 'محاكم الأسرة ومكاتب تسوية المنازعات' },
  { id: 'prosecution', label: 'النيابة', hint: 'النيابة العامة ونيابات الأسرة' },
  { id: 'courts', label: 'المحاكم', hint: 'المحاكم المدنية والتجارية والإدارية والتنفيذ' },
  { id: 'police', label: 'الشرطة', hint: 'أقسام ومراكز الشرطة والمحاضر' },
];

const POLICE = /(شرطة|مأمور\s+(مركز|قسم)|قسم\s+شرطة|مركز\s+شرطة)/;
const PROSECUTION = /(النيابة|نيابة|النائب\s+العام|المحام[يى]\s+العام|رئيس\s+نيابة)/;

/** الجهة اللي القالب بيتبعت لها. */
export function authorityOf(template: Pick<RequestTemplate, 'category' | 'title' | 'addressee'>): AuthorityId {
  // أول سطر في المخاطَب هو الجهة فعلاً؛ باقي السطور عناوين وبيانات ممكن تذكر
  // قسم شرطة أو محكمة في سياق تاني (طلب نيابة أسرة عنوانه في قسم شرطة).
  const addressee = (template.addressee ?? [])[0] ?? '';
  if (POLICE.test(addressee)) return 'police';
  if (template.category === 'أسرة') return 'family';
  if (template.category === 'جنائي') {
    if (PROSECUTION.test(addressee) || PROSECUTION.test(template.title)) return 'prosecution';
    return 'courts';
  }
  return 'courts';
}

/** عدّ القوالب لكل جهة — بيتعرض على أزرار التنقّل. */
export function authorityCounts(templates: RequestTemplate[]): Record<AuthorityId, number> {
  const counts: Record<AuthorityId, number> = { family: 0, prosecution: 0, courts: 0, police: 0 };
  for (const template of templates) counts[authorityOf(template)] += 1;
  return counts;
}
