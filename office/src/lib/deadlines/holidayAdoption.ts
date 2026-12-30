/**
 * اعتماد تقويم سنة جديدة تلقائيًا — من غير ما حد يدوس موافقة.
 *
 * القاعدة اللي بتحمي المحامي: أي قراءة مش موثوقة ما بتغيّرش الجدول الشغال.
 * لو المصدر رجّع صفحة تحقق أو HTML مكسور أو أرقام مش منطقية، بنحتفظ باللي
 * شغال، وبنكتب في السجل إن المحاولة فشلت وليه. والنسخة اللي كانت شغالة
 * بتتحفظ قبل أي استبدال، فالسحب لورا ممكن في أي وقت.
 */
import type { HolidayYear } from './calendar';
import type { ParsedYear } from './holidaySource';

export interface HolidayChangeLogEntry {
  at: string;
  year: number;
  action: 'adopted' | 'updated' | 'rejected';
  source: string;
  /** عدد أيام العطلة في النسخة اللي اتعتمدت */
  count: number;
  /** اللي زاد واللي اتشال مقابل النسخة اللي كانت شغالة */
  added: string[];
  removed: string[];
  /** سبب الرفض لما الإجراء rejected */
  reason?: string;
}

export interface HolidayCalendarState {
  /** السنة → الجدول الشغال */
  active: Record<string, HolidayYear>;
  /** السنة → النسخ اللي كانت شغالة قبل كده، الأحدث الأول */
  previous: Record<string, HolidayYear[]>;
  log: HolidayChangeLogEntry[];
  lastCheckedAt?: string;
  /** آخر محاولة فشلت، بنص واضح */
  lastError?: string;
}

export const emptyHolidayCalendarState = (): HolidayCalendarState => ({
  active: {},
  previous: {},
  log: [],
});

/** العطلات اللي لازم تكون موجودة في أي سنة رسمية، كعلامة إن الصفحة هي هي. */
const ANCHORS: Array<{ date: string; must: RegExp }> = [
  { date: '01-07', must: /ميلاد/ },
  { date: '10-06', must: /قوات|أكتوبر|اكتوبر/ },
];

export interface ValidationResult {
  ok: boolean;
  reason?: string;
  year?: HolidayYear;
}

/**
 * التحقق قبل الاعتماد. أي شرط بيسقط معناها مفيش اعتماد.
 */
export function validateParsedYear(parsed: ParsedYear | null): ValidationResult {
  if (!parsed) return { ok: false, reason: 'مفيش قراءة صالحة من المصدر' };
  const year = Number(parsed.year);
  if (!Number.isFinite(year) || year < 2020 || year > 2100) {
    return { ok: false, reason: `سنة غير منطقية: ${parsed.year}` };
  }
  const days = parsed.days || [];
  if (days.length < 8) return { ok: false, reason: `أيام قليلة (${days.length}) — الصفحة مش تقويم كامل` };
  if (days.length > 40) return { ok: false, reason: `أيام كتير (${days.length}) — القراءة مش سليمة` };

  const fixed: Record<string, string> = {};
  for (const day of days) {
    if (!/^\d{2}-\d{2}$/.test(day.date)) return { ok: false, reason: `تاريخ غير صالح: ${day.date}` };
    const month = Number(day.date.slice(0, 2));
    const dayOfMonth = Number(day.date.slice(3));
    if (month < 1 || month > 12 || dayOfMonth < 1 || dayOfMonth > 31) {
      return { ok: false, reason: `تاريخ مستحيل: ${day.date}` };
    }
    const name = String(day.name || '').trim();
    if (!name) return { ok: false, reason: `عطلة من غير اسم: ${day.date}` };
    if (fixed[day.date]) return { ok: false, reason: `تاريخ مكرر: ${day.date}` };
    fixed[day.date] = name;
  }

  for (const anchor of ANCHORS) {
    if (!fixed[anchor.date]) return { ok: false, reason: `العلامة الفارقة ناقصة: ${anchor.date}` };
    if (!anchor.must.test(fixed[anchor.date])) {
      return { ok: false, reason: `العلامة الفارقة ${anchor.date} مش مطابقة: ${fixed[anchor.date]}` };
    }
  }

  // العطلات المنقولة بتمر زي ما هي بعد التحقق من صيغتها، عشان المحرك يعرف
  // اليوم اللي الدولة أخدته والتاريخ الاسمي.
  const moved: Record<string, string> = {};
  for (const [operative, nominal] of Object.entries(parsed.moved || {})) {
    if (!/^\d{2}-\d{2}$/.test(operative) || !/^\d{2}-\d{2}$/.test(nominal)) {
      return { ok: false, reason: `نقل غير صالح: ${operative} → ${nominal}` };
    }
    if (!fixed[operative]) return { ok: false, reason: `عطلة منقولة مش موجودة في الأيام: ${operative}` };
    moved[operative] = nominal;
  }
  const movedAwayFrom: Record<string, string> = {};
  for (const [nominal, name] of Object.entries(parsed.movedAwayFrom || {})) {
    if (!/^\d{2}-\d{2}$/.test(nominal)) return { ok: false, reason: `يوم اسمي غير صالح: ${nominal}` };
    movedAwayFrom[nominal] = String(name || '').trim();
  }

  return {
    ok: true,
    year: {
      fixed,
      moving: {},
      complete: true,
      ...(Object.keys(moved).length ? { moved } : {}),
      ...(Object.keys(movedAwayFrom).length ? { movedAwayFrom } : {}),
    },
  };
}

const dayKeys = (year: HolidayYear): string[] =>
  [...Object.keys(year.fixed || {}), ...Object.keys(year.moving || {})].sort();

const diff = (before: HolidayYear | undefined, after: HolidayYear) => {
  const beforeKeys = before ? dayKeys(before) : [];
  const afterKeys = dayKeys(after);
  return {
    added: afterKeys.filter((key) => !beforeKeys.includes(key)),
    removed: beforeKeys.filter((key) => !afterKeys.includes(key)),
  };
};

export interface AdoptionOutcome {
  state: HolidayCalendarState;
  changed: boolean;
  entry: HolidayChangeLogEntry;
}

/**
 * اعتماد قراءة سنة: بتتحفظ النسخة الشغالة القديمة، والجديدة بتبقى هي الشغالة،
 * وبيتكتب سطر في السجل. لو مفيش تغيير، مفيش كتابة.
 */
export function adoptParsedYear(
  state: HolidayCalendarState,
  parsed: ParsedYear | null,
  options: { source: string; at: string }
): AdoptionOutcome {
  const checked: HolidayCalendarState = { ...state, lastCheckedAt: options.at };
  const validation = validateParsedYear(parsed);

  if (!validation.ok || !validation.year || !parsed) {
    const entry: HolidayChangeLogEntry = {
      at: options.at,
      year: Number(parsed?.year) || 0,
      action: 'rejected',
      source: options.source,
      count: 0,
      added: [],
      removed: [],
      reason: validation.reason || 'قراءة غير صالحة',
    };
    return {
      state: { ...checked, log: [entry, ...(checked.log || [])].slice(0, 200), lastError: entry.reason },
      changed: false,
      entry,
    };
  }

  const yearKey = String(parsed.year);
  const incoming = validation.year;
  const current = checked.active?.[yearKey];
  const { added, removed } = diff(current, incoming);

  if (current && added.length === 0 && removed.length === 0) {
    // نفس اللي شغال: مفيش اعتماد جديد ولا سطر في السجل، بس وقت آخر فحص.
    return {
      state: { ...checked, lastError: undefined },
      changed: false,
      entry: {
        at: options.at,
        year: parsed.year,
        action: 'updated',
        source: options.source,
        count: dayKeys(incoming).length,
        added: [],
        removed: [],
      },
    };
  }

  const previous = { ...(checked.previous || {}) };
  if (current) {
    previous[yearKey] = [current, ...(previous[yearKey] || [])].slice(0, 5);
  }

  const entry: HolidayChangeLogEntry = {
    at: options.at,
    year: parsed.year,
    action: current ? 'updated' : 'adopted',
    source: options.source,
    count: dayKeys(incoming).length,
    added,
    removed,
  };

  return {
    state: {
      ...checked,
      active: { ...(checked.active || {}), [yearKey]: incoming },
      previous,
      log: [entry, ...(checked.log || [])].slice(0, 200),
      lastError: undefined,
    },
    changed: true,
    entry,
  };
}

/** سحب سنة لآخر نسخة كانت شغالة قبلها. */
export function rollbackYear(
  state: HolidayCalendarState,
  year: string,
  at: string
): { state: HolidayCalendarState; changed: boolean; reason?: string } {
  const stack = state.previous?.[year] || [];
  if (!stack.length) return { state, changed: false, reason: `مفيش نسخة سابقة لسنة ${year}` };
  const [restore, ...rest] = stack;
  const current = state.active?.[year];
  const entry: HolidayChangeLogEntry = {
    at,
    year: Number(year),
    action: 'updated',
    source: 'rollback',
    count: dayKeys(restore).length,
    added: diff(current, restore).added,
    removed: diff(current, restore).removed,
  };
  return {
    state: {
      ...state,
      active: { ...(state.active || {}), [year]: restore },
      previous: { ...(state.previous || {}), [year]: rest },
      log: [entry, ...(state.log || [])].slice(0, 200),
    },
    changed: true,
  };
}

/** جملة واحدة للسجل تصلح للعرض في تقرير المكتب. */
export function describeChange(entry: HolidayChangeLogEntry): string {
  if (entry.action === 'rejected') {
    return `محاولة قراءة تقويم ${entry.year || 'سنة'} من ${entry.source} اترفضت: ${entry.reason || 'غير معروف'} — الجدول الشغال ما اتغيّرش.`;
  }
  const parts = [`تقويم ${entry.year} اتعتمد من ${entry.source}: ${entry.count} يوم عطلة`];
  if (entry.added.length) parts.push(`زاد ${entry.added.length}`);
  if (entry.removed.length) parts.push(`اتشال ${entry.removed.length}`);
  return `${parts.join(' — ')}.`;
}
