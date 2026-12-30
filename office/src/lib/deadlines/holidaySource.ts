/**
 * قراءة تقويم العطلات من مصدره: صفحة رئاسة الجمهورية (نص HTML)، أو ملف JSON
 * بنفس الشكل بنحتفظ بيه كنسخة موثّقة.
 *
 * القاعدة: أي شك في القراءة معناها «مفيش نتيجة»، مش تخمين. اللي بيقرا هنا
 * مش بيغيّر حاجة بنفسه — بيطلّع قراءة، والاعتماد بيحصل في holidayAdoption
 * بعد التحقق.
 */

/** أرقام هندية بتبني من الكود، عشان الملف ما يشيلش أرقام عربي-هندي حرفية. */
const ARABIC_INDIC_ZERO = 0x0660;
const ARABIC_INDIC_NINE = 0x0669;
const ARABIC_INDIC = Array.from({ length: 10 }, (_, i) => String.fromCharCode(ARABIC_INDIC_ZERO + i)).join('');
const ARABIC_INDIC_RANGE = new RegExp(`[${String.fromCharCode(ARABIC_INDIC_ZERO)}-${String.fromCharCode(ARABIC_INDIC_NINE)}]`, 'g');
const MONTHS: Record<string, number> = {
  'يناير': 1,
  'فبراير': 2,
  'مارس': 3,
  'أبريل': 4,
  'ابريل': 4,
  'مايو': 5,
  'يونيو': 6,
  'يوليو': 7,
  'أغسطس': 8,
  'اغسطس': 8,
  'سبتمبر': 9,
  'أكتوبر': 10,
  'اكتوبر': 10,
  'نوفمبر': 11,
  'ديسمبر': 12,
};

const WEEKDAYS = ['الأحد', 'الاثنين', 'الإثنين', 'الثلاثاء', 'الأربعاء', 'الخميس', 'الجمعة', 'السبت'];

/** الأرقام الهندية اللي بتيجي من الصفحة الرسمية بترجع أرقام غربية. */
export function arabicDigitsToAscii(value: string): string {
  return String(value || '').replace(ARABIC_INDIC_RANGE, (ch) => String(ARABIC_INDIC.indexOf(ch)));
}

export interface ParsedHolidayDay {
  /** MM-DD */
  date: string;
  name: string;
}

export interface ParsedYear {
  year: number;
  days: ParsedHolidayDay[];
  /** العطلات اللي الدولة نقلتها: اليوم اللي أخدته → التاريخ الاسمي */
  moved?: Record<string, string>;
  /** الأيام الاسمية اللي بقت يوم عمل */
  movedAwayFrom?: Record<string, string>;
  /** مصدر البيانات وتاريخ قراءتها، عشان الشاشة تقدر تقولهم */
  source?: string;
  readAt?: string;
}

import { twoDigits as pad } from '../twoDigits';

/** HTML → سطور نص، من غير وسوم ولا مسافات زيادة. */
function htmlToLines(html: string): string[] {
  const text = String(html || '')
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, '\n');
  return arabicDigitsToAscii(text)
    .split('\n')
    .map((line) => line.replace(/\u00a0/g, ' ').trim())
    .filter((line) => line.length > 0);
}

const dayMonth = (line: string): { day: number; month: number } | null => {
  const match = /^(?:يوم\s*)?(\d{1,2})\s+(\S+)$/.exec(line);
  if (!match) return null;
  const month = MONTHS[match[2]];
  const day = Number(match[1]);
  if (!month || !Number.isFinite(day) || day < 1 || day > 31) return null;
  return { day, month };
};

const isWeekdayLine = (line: string) => WEEKDAYS.some((name) => line === name || line.startsWith(`${name} `));

/**
 * بيقرا نص الصفحة الرسمية. الشكل المنشور: سطر فيه اليوم والتاريخ (وأحيانًا
 * مدى «من ... - ...»)، وبعده سطر فيه اسم المناسبة.
 */
export function parseOfficialHolidayHtml(html: string): ParsedYear | null {
  const lines = htmlToLines(html);
  const yearLine = lines.find((line) => /العطلات الرسمية لعام\s*\d{4}/.test(line));
  const yearMatch = yearLine ? /(\d{4})/.exec(yearLine) : null;
  const year = yearMatch ? Number(yearMatch[1]) : 0;
  if (!year) return null;

  const days: ParsedHolidayDay[] = [];
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    const withoutWeekday = isWeekdayLine(line) ? line.replace(/^\S+\s*/, '') : line;
    // مدى: «19 مارس - 23 مارس»
    const range = /^(\d{1,2})\s+(\S+)\s*[-–]\s*(?:(\S+)\s+)?(\d{1,2})\s+(\S+)$/.exec(withoutWeekday);
    if (range) {
      const fromMonth = MONTHS[range[2]];
      const toMonth = MONTHS[range[5]];
      const fromDay = Number(range[1]);
      const toDay = Number(range[4]);
      const name = lines.slice(i + 1).find((next) => !isWeekdayLine(next) && !dayMonth(next));
      if (!fromMonth || !toMonth || !name || fromMonth !== toMonth || toDay < fromDay) return null;
      for (let d = fromDay; d <= toDay; d += 1) {
        days.push({ date: `${pad(fromMonth)}-${pad(d)}`, name });
      }
      i += 1;
      continue;
    }
    const single = dayMonth(withoutWeekday);
    if (!single) continue;
    const name = lines[i + 1];
    if (!name || isWeekdayLine(name) || dayMonth(name)) return null;
    days.push({ date: `${pad(single.month)}-${pad(single.day)}`, name });
    i += 1;
  }

  if (!days.length) return null;
  return { year, days };
}

/**
 * نفس الشكل من ملف JSON موثّق: { year, days: [{date, name}], moved, movedAwayFrom,
 * source, readAt }. نفس التحقق بيمشي على المسارين: الملف مش استثناء.
 */
export function parseHolidayJson(raw: unknown): ParsedYear | null {
  const data = raw as { year?: unknown; days?: unknown; moved?: unknown; movedAwayFrom?: unknown; source?: unknown; readAt?: unknown };
  const year = Number(data?.year);
  if (!Number.isFinite(year) || year < 2020 || year > 2100) return null;
  if (!Array.isArray(data?.days)) return null;
  const days: ParsedHolidayDay[] = [];
  for (const item of data.days as Array<{ date?: unknown; name?: unknown }>) {
    const date = String(item?.date || '').trim();
    const name = String(item?.name || '').trim();
    if (!/^\d{2}-\d{2}$/.test(date) || !name) return null;
    days.push({ date, name });
  }
  if (!days.length) return null;

  const map = (value: unknown): Record<string, string> | undefined => {
    if (!value || typeof value !== 'object') return undefined;
    const out: Record<string, string> = {};
    for (const [key, name] of Object.entries(value as Record<string, unknown>)) {
      if (!/^\d{2}-\d{2}$/.test(key)) return undefined;
      out[key] = String(name || '').trim();
    }
    return out;
  };

  return {
    year,
    days,
    moved: map(data.moved),
    movedAwayFrom: map(data.movedAwayFrom),
    source: typeof data.source === 'string' ? data.source : undefined,
    readAt: typeof data.readAt === 'string' ? data.readAt : undefined,
  };
}
