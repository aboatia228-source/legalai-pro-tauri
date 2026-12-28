/** تحميل قوالب «طلباتي» وتوحيدها.
 *
 * مصدرين:
 *  1) مكتبة الصيغ (471 صيغة) — متن خام بفراغات نقطية.
 *  2) قوالب بشكل المكتب (10 صيغ) — أجزاء مسمّاة وحقول {{اسم}}.
 * الاتنين بيتحوّلوا لشكل واحد (RequestTemplate) عشان الشاشة تتعامل معاهم
 * بنفس الكود. التحميل ديناميكي: الملف 4 ميجا، مش لازم يتحمّل مع أول رسمة
 * للواجهة.
 */

import type { RequestHeader, RequestTemplate } from './types';
import { extractFields } from './fields';

interface LibraryItem {
  id: string;
  title: string;
  category?: string;
  body?: string;
}

interface OfficeStyleTemplate {
  id: string;
  title: string;
  category?: string;
  header?: RequestHeader;
  client_line?: string;
  addressee?: string[];
  subject?: string;
  body_with_fields?: string;
}

interface OfficeStyleFile {
  header?: RequestHeader;
  templates: OfficeStyleTemplate[];
}

/** أسماء التصنيفات زي ما هي في المصدر (عربي) — بنحافظ عليها. */
export const OTHER_CATEGORY = 'أخرى';

function normalizeLibraryItem(item: LibraryItem, header?: RequestHeader): RequestTemplate {
  const body = (item.body ?? '').trim();
  return {
    id: item.id,
    title: item.title?.trim() || item.id,
    category: item.category?.trim() || OTHER_CATEGORY,
    header,
    body,
    fields: extractFields(body),
    origin: 'library',
  };
}

/** ترويسة ملف قوالب المكتب مكتوبة بـsnake_case (office_name)، والشاشة
 *  بتقرا camelCase — من غير التحويل ده اسم المكتب كان بيطلع فاضي والترويسة
 *  تبان متقطعة من فوق. */
function normalizeHeader(raw?: Record<string, unknown> | RequestHeader): RequestHeader | undefined {
  if (!raw) return undefined;
  const r = raw as Record<string, unknown>;
  const text = (value: unknown) => (typeof value === 'string' ? value : undefined);
  return {
    officeName: text(r.officeName) ?? text(r.office_name),
    capacity: text(r.capacity),
    address: text(r.address),
    phones: text(r.phones) ?? text(r.phone),
  };
}

/** سطر التحية اللي بيفصل الجهة المخاطبة عن كلام الطالب. */
const GREETING = 'تحية طيبة وبعد ،،،';

function normalizeOfficeStyle(item: OfficeStyleTemplate, header?: RequestHeader): RequestTemplate {
  const rawBody = item.body_with_fields ?? '';
  const parts: string[] = [];
  // ترتيب العريضة المصرية: الجهة المخاطبة ← التحية ← الطالب ← «الموضوع» ← المتن.
  // كان الطالب الأول والجهة والموضوع بعد المتن، فالورقة كانت بتطلع مقلوبة.
  // التحية بتتحط مع الجهة بس: القوالب اللي ملهاش جهة مخاطبة (إعلان المحضر)
  // بتبدأ بـ«إنه في يوم …» ومفيهاش سطر تحية أصلًا.
  const addressee = (item.addressee ?? []).map((line) => line?.trim()).filter(Boolean) as string[];
  if (addressee.length) {
    parts.push(...addressee);
    if (!rawBody.includes('تحية طيبة')) parts.push(GREETING);
  }
  // القوالب اللي client_line فيها فاضي (OFF-018، OFF-025) متطلّعش سطر زيادة.
  const clientLine = item.client_line?.trim();
  if (clientLine) parts.push(clientLine);
  const subject = item.subject?.trim();
  if (subject) parts.push(`الموضوع: ${subject}`);
  const body = [...parts, rawBody].filter(Boolean).join('\n\n').trim();
  return {
    // بادئة للتمييز: قوالب المكتب بتعيد صياغة نفس صيغ المكتبة بنفس المعرّف،
    // فبلا البادئة بيبقى في القايمة معرّفين متكررين (مفتاح React مكرر ومسودة
    // بتفتح القالب الغلط).
    id: `office-style:${item.id}`,
    title: item.title?.trim() || item.id,
    category: item.category?.trim() || OTHER_CATEGORY,
    header: normalizeHeader(item.header) ?? header,
    clientLine: item.client_line,
    addressee: item.addressee,
    subject: item.subject,
    body,
    fields: extractFields(body),
    origin: 'office-style',
  };
}

let cache: RequestTemplate[] | null = null;

/** كل القوالب: قوالب المكتب الأول (الشكل المعتمد)، وبعدها المكتبة. */
export async function loadTemplates(): Promise<RequestTemplate[]> {
  if (cache) return cache;
  const [officeMod, libraryMod] = await Promise.all([
    import('../../data/request-templates-office-style.json'),
    import('../../data/legal-formulas-library.json'),
  ]);
  const officeFile = (officeMod.default ?? officeMod) as unknown as OfficeStyleFile;
  const fileHeader = normalizeHeader(officeFile.header);
  const libraryList = (libraryMod.default ?? libraryMod) as unknown as LibraryItem[];
  const office = (officeFile.templates ?? []).map((t) => normalizeOfficeStyle(t, fileHeader));
  const library = libraryList.map((t) => normalizeLibraryItem(t, fileHeader));
  cache = [...office, ...library];
  return cache;
}

/** بحث في العنوان + المتن، وتصفية بالتصنيف. */
export function filterTemplates(
  all: RequestTemplate[],
  query: string,
  category: string | null,
): RequestTemplate[] {
  const q = query.trim();
  return all.filter((t) => {
    if (category && t.category !== category) return false;
    if (!q) return true;
    return t.title.includes(q) || t.body.includes(q);
  });
}

/** التصنيفات الموجودة فعلًا مع عدد كل واحد. */
export function categoriesOf(all: RequestTemplate[]): { name: string; count: number }[] {
  const map = new Map<string, number>();
  for (const t of all) map.set(t.category, (map.get(t.category) ?? 0) + 1);
  return [...map.entries()]
    .map(([name, count]) => ({ name, count }))
    .sort((a, b) => b.count - a.count);
}
