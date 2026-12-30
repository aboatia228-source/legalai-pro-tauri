/**
 * Official holidays and working days for the deadline engine.
 *
 * The table holds the holidays whose date is fixed by law every year. The religious holidays that
 * move (Eid al-Fitr, Eid al-Adha, the Islamic new year, the Prophet's birthday) are not computed
 * here on purpose: their dates are announced, not calculated, and guessing them would put a wrong
 * last day in front of a lawyer. A year without its moving holidays is marked incomplete, and the
 * result says so.
 */

export interface HolidayYear {
  /** Fixed-date holidays, MM-DD → name */
  fixed: Record<string, string>;
  /** Moving holidays as announced, MM-DD → name. Empty means not loaded yet. */
  moving: Record<string, string>;
  /** True only when both lists are the office's approved table for that year */
  complete: boolean;
}

export const HOLIDAY_YEARS: Record<string, HolidayYear> = {
  '2026': {
    fixed: {
      '01-07': 'عيد الميلاد المجيد',
      '01-25': 'عيد الشرطة وثورة 25 يناير',
      '04-25': 'عيد تحرير سيناء',
      '05-01': 'عيد العمال',
      '06-30': 'ثورة 30 يونيو',
      '07-23': 'ثورة 23 يوليو',
      '10-06': 'عيد القوات المسلحة',
    },
    moving: {},
    complete: false,
  },
  '2027': {
    fixed: {
      '01-07': 'عيد الميلاد المجيد',
      '01-25': 'عيد الشرطة وثورة 25 يناير',
      '04-25': 'عيد تحرير سيناء',
      '05-01': 'عيد العمال',
      '06-30': 'ثورة 30 يونيو',
      '07-23': 'ثورة 23 يوليو',
      '10-06': 'عيد القوات المسلحة',
    },
    moving: {},
    complete: false,
  },
};

const WEEKEND_DAYS = [5, 6]; // الجمعة والسبت

export function toIso(date: Date): string {
  const y = date.getUTCFullYear();
  const m = String(date.getUTCMonth() + 1).padStart(2, '0');
  const d = String(date.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

/** Parses YYYY-MM-DD into a UTC noon date, so no timezone can shift the day. */
export function parseIso(value: string | null | undefined): Date | null {
  if (!value) return null;
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value.trim());
  if (!match) return null;
  const date = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]), 12, 0, 0));
  if (Number.isNaN(date.getTime())) return null;
  return date;
}

export function isWeekend(date: Date): boolean {
  return WEEKEND_DAYS.includes(date.getUTCDay());
}

export function holidayName(date: Date): string | null {
  const year = HOLIDAY_YEARS[String(date.getUTCFullYear())];
  if (!year) return null;
  const key = `${String(date.getUTCMonth() + 1).padStart(2, '0')}-${String(date.getUTCDate()).padStart(2, '0')}`;
  return year.moving[key] || year.fixed[key] || null;
}

export function isWorkingDay(date: Date): boolean {
  return !isWeekend(date) && !holidayName(date);
}

export function isHolidayTableComplete(date: Date): boolean {
  const year = HOLIDAY_YEARS[String(date.getUTCFullYear())];
  return Boolean(year && year.complete);
}

export function addDays(date: Date, days: number): Date {
  const next = new Date(date.getTime());
  next.setUTCDate(next.getUTCDate() + days);
  return next;
}

/** Corresponding day in the target month; the last day of the month when it is shorter. */
export function addMonths(date: Date, months: number): Date {
  const day = date.getUTCDate();
  const target = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + months, 1, 12, 0, 0));
  const lastDay = new Date(Date.UTC(target.getUTCFullYear(), target.getUTCMonth() + 1, 0, 12, 0, 0)).getUTCDate();
  target.setUTCDate(Math.min(day, lastDay));
  return target;
}

export function addYears(date: Date, years: number): Date {
  return addMonths(date, years * 12);
}

/**
 * Article 16 of the civil procedure code: one day per 50 km, the fraction above 30 km adds a day,
 * and the whole distance period never exceeds four days.
 */
export function distanceDays(km: number | null | undefined): number {
  if (km === null || km === undefined || !Number.isFinite(km) || km <= 0) return 0;
  const whole = Math.floor(km / 50);
  const rest = km - whole * 50;
  return Math.min(4, whole + (rest > 30 ? 1 : 0));
}

const ARABIC_WEEKDAYS = ['الأحد', 'الاثنين', 'الثلاثاء', 'الأربعاء', 'الخميس', 'الجمعة', 'السبت'];

export function formatArabic(date: Date): string {
  const d = String(date.getUTCDate()).padStart(2, '0');
  const m = String(date.getUTCMonth() + 1).padStart(2, '0');
  const y = date.getUTCFullYear();
  return `${d}/${m}/${y}`;
}

export function weekdayArabic(date: Date): string {
  return ARABIC_WEEKDAYS[date.getUTCDay()] || '';
}

export function todayIso(): string {
  return toIso(new Date());
}
