/** استخراج الحقول من متن القالب وملؤها.
 *
 * المصدرين اللي عندنا بيستخدموا صيغتين للفراغ:
 *  - قوالب المكتب: {{اسم الحقل}} — اسم صريح.
 *  - مكتبة الصيغ (471): فراغات نقطية «........» وتواريخ «..-..-....».
 * فبنوحّدهم هنا: كل فراغ ليه مفتاح ثابت وترتيب، والاسم بيتاخد من السياق
 * اللي حواليه عشان المستخدم يعرف بيكتب إيه.
 */

import type { RequestField } from './types';

/** فراغات مكتبة الصيغ: نقاط كتير، أو قالب تاريخ نقطي. */
const DOTTED = /\.{4,}|\.\.-\.\.-\.{4}/g;
/** حقول قوالب المكتب: {{اسم الحقل}}. */
const NAMED = /\{\{([^}]+)\}\}/g;

const cleanLabel = (raw: string) => raw.replace(/[«»"'.:،؛]/g, ' ').replace(/\s+/g, ' ').trim();

/** اسم الحقل بعد التنضيف — نفسه اللي بيتحوّل لمفتاح الخانة في الشاشة. */
export const fieldKeyOf = (raw: string): string => cleanLabel(raw);

/** بياخد 40 حرف قبل الفراغ كتلميح، وبيقص عند أول علامة ترقيم طويلة. */
function hintBefore(body: string, index: number): string {
  const from = Math.max(0, index - 48);
  return cleanLabel(body.slice(from, index)).split(' ').slice(-4).join(' ');
}

function hintAfter(body: string, index: number, token: string): string {
  return cleanLabel(body.slice(index + token.length, index + token.length + 24)).split(' ').slice(0, 3).join(' ');
}

/** بيستخرج الحقول بالترتيب. القوالب اللي فيها {{}} بتتعامل بالأسماء،
 *  واللي فيها نقط بتتاخد بالترتيب مع تلميح من السياق. */
export function extractFields(body: string): RequestField[] {
  const named: RequestField[] = [];
  const seen = new Set<string>();
  for (const match of body.matchAll(NAMED)) {
    const label = cleanLabel(match[1] ?? '');
    if (!label || seen.has(label)) continue;
    seen.add(label);
    named.push({ key: label, label });
  }
  if (named.length > 0) return named;

  const dotted: RequestField[] = [];
  let n = 0;
  for (const match of body.matchAll(DOTTED)) {
    n += 1;
    const token = match[0];
    const at = match.index ?? 0;
    const isDate = token.includes('-');
    const before = hintBefore(body, at);
    const after = hintAfter(body, at, token);
    const label = isDate
      ? `التاريخ ${n}`
      : before
        ? `${before}`
        : after
          ? `${after}`
          : `الفراغ ${n}`;
    dotted.push({ key: `f${n}`, label: label.slice(0, 40), hint: `${before} … ${after}`.trim() });
  }
  return dotted;
}

/** بيملا المتن: {{اسم}} بالاسم، والفراغات النقطية بترتيبها. */
export function fillBody(body: string, fields: RequestField[], values: Record<string, string>): string {
  const namedUsed = fields.some((f) => !f.key.startsWith('f'));
  if (namedUsed) {
    return body.replace(NAMED, (whole, rawName: string) => {
      const label = cleanLabel(rawName);
      const value = values[label];
      return value && value.trim() ? value : whole;
    });
  }
  let n = 0;
  return body.replace(DOTTED, (whole) => {
    n += 1;
    const value = values[`f${n}`];
    return value && value.trim() ? value : whole;
  });
}

/** الحقول اللي لسه فاضية — عشان المعاينة تقول للمستخدم ناقص إيه. */
export function missingFields(fields: RequestField[], values: Record<string, string>): RequestField[] {
  return fields.filter((f) => !(values[f.key] ?? '').trim());
}
