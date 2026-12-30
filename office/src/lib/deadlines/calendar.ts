/**
 * Official holidays and working days for the deadline engine.
 *
 * The table holds the holidays whose date is fixed by law every year. The religious holidays that
 * move (Eid al-Fitr, Eid al-Adha, the Islamic new year, the Prophet's birthday) are not computed
 * here on purpose: their dates are announced, not calculated, and guessing them would put a wrong
 * last day in front of a lawyer. A year without its moving holidays is marked incomplete, and the
 * result says so.
 *
 * المصدر: صفحة العطلات الرسمية على موقع رئاسة الجمهورية. والقاعدة اللي بنمشي عليها:
 * العطلة اللي الدولة نقلتها بتتحسب في اليوم اللي الدولة أخدته فعلًا، مش في تاريخها
 * الاسمي. التاريخ الاسمي بنحتفظ بيه جنبها عشان الشاشة تقدر تقول الاتنين، واليوم
 * الاسمي نفسه بيبقى يوم عمل لأن الدولة ما قعدتش فيه.
 */

export interface HolidayYear {
  /** Fixed-date holidays, MM-DD → name. These are the operative days. */
  fixed: Record<string, string>;
  /** Moving holidays as announced, MM-DD → name. Empty means not loaded yet. */
  moving: Record<string, string>;
  /** True only when both lists are the office's approved table for that year */
  complete: boolean;
  /**
   * العطلات اللي الدولة نقلتها: اليوم اللي أخدته (المفتاح) → تاريخها الاسمي.
   * الاتنين MM-DD. مثال 2026: '01-29': '01-25'.
   */
  moved?: Record<string, string>;
  /**
   * الأيام الاسمية اللي بقت يوم عمل لأن الدولة أخدت العطلة في يوم تاني.
   * MM-DD → اسم المناسبة، عشان لو حد سأل «هو 25 يناير عطلة؟» الإجابة تبان.
   */
  movedAwayFrom?: Record<string, string>;
}

export const HOLIDAY_YEARS: Record<string, HolidayYear> = {
  // 2026: التقويم الرسمي المنشور على صفحة رئاسة الجمهورية، يوم بيوم. الثلاث
  // اللي الدولة نقلتهم (25 يناير و1 مايو و30 يونيو) متسجلين في يومهم اللي
  // الدولة أخدته، والاسمي متسجل جنبهم.
  '2026': {
    fixed: {
      '01-07': 'عيد الميلاد المجيد',
      '01-29': 'ثورة 25 يناير وعيد الشرطة',
      '04-25': 'عيد تحرير سيناء',
      '05-07': 'عيد العمال',
      '07-02': 'ثورة 30 يونيو',
      '07-23': 'ثورة 23 يوليو',
      '10-06': 'عيد القوات المسلحة',
    },
    moving: {
      // عيد الفطر: الخميس 19 مارس إلى الإثنين 23 مارس
      '03-19': 'عيد الفطر المبارك',
      '03-20': 'عيد الفطر المبارك',
      '03-21': 'عيد الفطر المبارك',
      '03-22': 'عيد الفطر المبارك',
      '03-23': 'عيد الفطر المبارك',
      '04-13': 'عيد شم النسيم',
      // وقفة عيد الأضحى الثلاثاء 26 مايو، والعيد من الأربعاء 27 إلى الأحد 31 مايو
      '05-26': 'وقفة عيد الأضحى المبارك',
      '05-27': 'عيد الأضحى المبارك',
      '05-28': 'عيد الأضحى المبارك',
      '05-29': 'عيد الأضحى المبارك',
      '05-30': 'عيد الأضحى المبارك',
      '05-31': 'عيد الأضحى المبارك',
      '06-18': 'رأس السنة الهجرية',
      '08-27': 'المولد النبوي الشريف',
    },
    complete: true,
    moved: {
      '01-29': '01-25',
      '05-07': '05-01',
      '07-02': '06-30',
    },
    movedAwayFrom: {
      '01-25': 'ثورة 25 يناير وعيد الشرطة',
      '05-01': 'عيد العمال',
      '06-30': 'ثورة 30 يونيو',
    },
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

/**
 * السنوات اللي اتعمدت من المصدر الرسمي بعد ما البرنامج نزل. المكتب هو اللي
 * بيقرا ويعتمد، والأجهزة بتقرا نفس الجدول من السحب. الجدول اللي في الكود
 * بيفضل هو الأصل، وأي سنة معتمدة بتغلب نسختها المدمجة.
 */
let ADOPTED_YEARS: Record<string, HolidayYear> = {};

export function setAdoptedHolidayYears(years: Record<string, HolidayYear> | null | undefined): void {
  ADOPTED_YEARS = years && typeof years === 'object' ? years : {};
}

export function adoptedHolidayYears(): Record<string, HolidayYear> {
  return ADOPTED_YEARS;
}

/** السنة الشغالة: المعتمدة لو موجودة، وإلا المدمجة. */
export function holidayYearFor(year: number | string): HolidayYear | undefined {
  return ADOPTED_YEARS[String(year)] || HOLIDAY_YEARS[String(year)];
}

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

function monthDayKey(date: Date): string {
  return `${String(date.getUTCMonth() + 1).padStart(2, '0')}-${String(date.getUTCDate()).padStart(2, '0')}`;
}

export function holidayName(date: Date): string | null {
  const year = holidayYearFor(date.getUTCFullYear());
  if (!year) return null;
  const key = monthDayKey(date);
  return year.moving[key] || year.fixed[key] || null;
}

export interface HolidayDetail {
  name: string;
  /** التاريخ الاسمي للمناسبة لما الدولة تكون نقلتها، وإلا مش موجود. */
  nominal?: string;
  /** جملة جاهزة للشاشة: العطلة اللي الدولة أخدتها والتاريخ الاسمي بتاعها. */
  movedNote?: string;
}

/**
 * تفصيل العطلة في اليوم ده. لما الدولة تكون نقلت العطلة، بيرجع اليوم اللي
 * أخدته والتاريخ الاسمي مع بعض، عشان الشاشة ما تعرضش تاريخ والمحامي فاكر
 * تاريخ تاني.
 */
export function holidayDetailFor(date: Date): HolidayDetail | null {
  const name = holidayName(date);
  if (!name) return null;
  const year = holidayYearFor(date.getUTCFullYear());
  const nominal = year?.moved?.[monthDayKey(date)];
  if (!nominal) return { name };
  return {
    name,
    nominal,
    movedNote: `${name} — الدولة أخذتها في ${monthDayKey(date)} بدل ${nominal}.`,
  };
}

/**
 * اليوم الاسمي لمناسبة نقلتها الدولة ليوم تاني: هو يوم عمل، والاسم بيرجع
 * عشان اللي بيسأل «هو 25 يناير عطلة؟» يلاقي إجابة، مش سكوت.
 */
export function movedAwayHolidayName(date: Date): string | null {
  const year = holidayYearFor(date.getUTCFullYear());
  return year?.movedAwayFrom?.[monthDayKey(date)] || null;
}

export function isWorkingDay(date: Date): boolean {
  return !isWeekend(date) && !holidayName(date);
}

export function isHolidayTableComplete(date: Date): boolean {
  const year = holidayYearFor(date.getUTCFullYear());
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

/**
 * The judicial recess, per year, as a window rather than a fixed month.
 * A last day that falls inside the window moves to the first working day after it.
 */
export interface RecessWindow {
  from: string;
  to: string;
}

export const JUDICIAL_RECESS: Record<string, RecessWindow> = {
  '2026': { from: '2026-07-01', to: '2026-09-30' },
  '2027': { from: '2027-07-01', to: '2027-09-30' },
};

export function recessWindowFor(date: Date): RecessWindow | null {
  return JUDICIAL_RECESS[String(date.getUTCFullYear())] || null;
}

export function isInsideRecess(date: Date): boolean {
  const window = recessWindowFor(date);
  if (!window) return false;
  const iso = toIso(date);
  return iso >= window.from && iso <= window.to;
}

/** First working day strictly after the recess end of the year the date falls in. */
export function firstWorkingDayAfterRecess(date: Date): Date | null {
  const window = recessWindowFor(date);
  if (!window) return null;
  let next = addDays(parseIso(window.to) as Date, 1);
  let guard = 0;
  while (!isWorkingDay(next) && guard < 30) {
    next = addDays(next, 1);
    guard += 1;
  }
  return next;
}

/**
 * The holiday table is approved by the office, one year at a time. The screen reads this status
 * and says which year is loaded and whether it is approved.
 */
export interface HolidayTableStatus {
  year: string;
  loaded: boolean;
  approved: boolean;
  approvedOn?: string;
  /**
   * حالة السنة في التقويم الرسمي:
   * official = صدرت قايمة رسمية للسنة، tentative = تقديرات صحفية بس (الأعياد
   * الهجرية متغيرة)، absent = التقويم الرسمي لسه ما صدرش خالص.
   */
  state?: 'official' | 'tentative' | 'absent';
}

export const HOLIDAY_TABLE_STATUS: Record<string, HolidayTableStatus> = {
  // 2026: التقويم الرسمي صدر كامل — الأعياد المتحركة والمنقولة كلها محمّلة
  // من صفحة رئاسة الجمهورية، فالسنة مكتملة ومفيش تحذير بخصوصها.
  '2026': { year: '2026', loaded: true, approved: false, state: 'official' },
  // 2027: رئاسة الجمهورية ما نشرتش تقويم رسمي لسه. اللي موجود تقديرات صحفية
  // متضاربة على عيد الفطر، فالسنة مش «محمّلة بتستنى اعتماد» — هي مش صادرة.
  '2027': { year: '2027', loaded: false, approved: false, state: 'absent' },
};

export function holidayTableStatusFor(date: Date): HolidayTableStatus | null {
  const key = String(date.getUTCFullYear());
  const adopted = ADOPTED_YEARS[key];
  if (adopted) {
    return {
      year: key,
      loaded: true,
      approved: Boolean(adopted.complete),
      state: 'official',
    };
  }
  return HOLIDAY_TABLE_STATUS[key] || null;
}

export function loadedHolidayYears(): HolidayTableStatus[] {
  const years = new Set<string>([...Object.keys(HOLIDAY_TABLE_STATUS), ...Object.keys(ADOPTED_YEARS)]);
  return Array.from(years)
    .sort()
    .map((year) => {
      const adopted = ADOPTED_YEARS[year];
      if (adopted) {
        return { year, loaded: true, approved: Boolean(adopted.complete), state: 'official' as const };
      }
      return HOLIDAY_TABLE_STATUS[year];
    })
    .filter(Boolean);
}
