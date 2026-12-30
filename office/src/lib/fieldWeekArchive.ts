/**
 * أسابيع المصروف الميداني القديمة: عرض للقراءة، وحذف بإرادة المكتب.
 *
 * قرار محمد 30 ديسمبر: الأسبوع اللي فات يتفتح على المكتب للقراءة، ويتشال
 * لو حب — الأسبوع كله بضغطة واحدة على صف الأسبوع، مش صف صف. والحذف بيقلّل
 * خزنة المكتب ومصروفاته بالظبط بمقدار اللي اتشال، وبيتكتب في سجل المكتب
 * (مين، أنهي أسبوع، كام صف، كام فلوس، والخزنة قبل وبعد).
 *
 * ممنوع: أي حذف تلقائي. الأسبوع اللي محدش حذفه بيفضل.
 */
import type { FinanceTransaction } from '../types';
import { computeFinanceTotals } from './financeTotals';
import { isFieldExpense } from './fieldExpenseRetention';
import { localIsoDate, weekStartOf } from './fieldWeek';

export interface FieldWeekGroup {
  /** YYYY-MM-DD — السبت اللي الأسبوع بيبدأ بيه */
  weekStart: string;
  /** آخر يوم في الأسبوع (الجمعة) */
  weekEnd: string;
  rows: FinanceTransaction[];
  count: number;
  total: number;
}

const isoOf = (date: Date) => localIsoDate(date);

/** آخر يوم في الأسبوع = بداية الأسبوع + 6 أيام. */
export function weekEndOf(weekStart: string): string {
  const parts = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(weekStart || '').trim());
  if (!parts) return '';
  const start = new Date(Number(parts[1]), Number(parts[2]) - 1, Number(parts[3]), 12, 0, 0);
  if (Number.isNaN(start.getTime())) return '';
  start.setDate(start.getDate() + 6);
  return isoOf(start);
}

/** الأسبوع اللي الصف بيقع فيه، من تاريخ الصف نفسه. */
export function weekOfRow(row: any): string {
  const raw = String(row?.date || '').trim();
  const parts = /^(\d{4})-(\d{2})-(\d{2})$/.exec(raw);
  if (!parts) return '';
  const date = new Date(Number(parts[1]), Number(parts[2]) - 1, Number(parts[3]), 12, 0, 0);
  if (Number.isNaN(date.getTime())) return '';
  return weekStartOf(date);
}

/**
 * تجميع المصروف الميداني بالأسبوع، الأحدث الأول.
 * `currentWeek` بيطلع بره القايمة: الأسبوع الحالي ليه شاشته، مش في الأرشيف.
 */
export function groupFieldExpensesByWeek(
  rows: FinanceTransaction[],
  currentWeek: string
): FieldWeekGroup[] {
  const groups = new Map<string, FieldWeekGroup>();
  for (const row of Array.isArray(rows) ? rows : []) {
    if (!isFieldExpense(row)) continue;
    const week = weekOfRow(row);
    if (!week) continue;
    if (currentWeek && week >= currentWeek) continue;
    const existing = groups.get(week);
    if (existing) {
      existing.rows.push(row);
      existing.count += 1;
      existing.total += Number((row as any)?.amount || 0);
    } else {
      groups.set(week, {
        weekStart: week,
        weekEnd: weekEndOf(week),
        rows: [row],
        count: 1,
        total: Number((row as any)?.amount || 0),
      });
    }
  }
  return Array.from(groups.values()).sort((a, b) => b.weekStart.localeCompare(a.weekStart));
}

export interface TreasurySnapshot {
  /** الخزنة = الدخل ناقص المصروف على كل الصفوف الشغالة */
  treasury: number;
  income: number;
  expense: number;
}

export function treasuryOf(rows: FinanceTransaction[]): TreasurySnapshot {
  const totals = computeFinanceTotals(rows as any);
  return { treasury: totals.net, income: totals.income, expense: totals.expense };
}

export interface WeekDeletionPreview {
  weekStart: string;
  weekEnd: string;
  count: number;
  amount: number;
  before: TreasurySnapshot;
  after: TreasurySnapshot;
  /** نص التأكيد اللي بيتعرض قبل الحذف */
  confirmText: string;
}

/**
 * المبلغ في نص عربي: الأرقام معزولة LTR عشان علامة السالب ما تتاكلش في RTL.
 * من غير العزل ده، «-475» بتتعرض «475» والمحامي بيأكد حذف على رقم غلط.
 */
const money = (value: number) =>
  `\u2066${Number(value || 0).toLocaleString('en-US')}\u2069 ج.م`;

/**
 * اللي هيحصل بالظبط لو الأسبوع ده اتحذف: الأرقام قبل وبعد، ونص التأكيد.
 * الحذف نفسه ما بيحصلش هنا — الشاشة بتعرض ده، والتأكيد التاني بينفذ.
 */
export function previewWeekDeletion(
  rows: FinanceTransaction[],
  week: { weekStart: string; weekEnd: string; count: number; total: number }
): WeekDeletionPreview {
  const before = treasuryOf(rows);
  const after: TreasurySnapshot = {
    treasury: before.treasury + Number(week.total || 0), // المصروف بيقل، فالخزنة بتزيد بقيمته
    income: before.income,
    expense: before.expense - Number(week.total || 0),
  };
  const confirmText =
    `هتحذف أسبوع ${week.weekStart} → ${week.weekEnd}: ${week.count} صف بمبلغ ${money(week.total)}. ` +
    `الخزنة قبل: ${money(before.treasury)} — بعد: ${money(after.treasury)}. مفيش رجوع بعد التأكيد.`;
  return {
    weekStart: week.weekStart,
    weekEnd: week.weekEnd,
    count: Number(week.count || 0),
    amount: Number(week.total || 0),
    before,
    after,
    confirmText,
  };
}

export interface WeekDeletionResult {
  rows: FinanceTransaction[];
  deletedIds: string[];
  deletedCount: number;
  deletedAmount: number;
  before: TreasurySnapshot;
  after: TreasurySnapshot;
  /** سطر سجل المكتب */
  audit: {
    action: 'field_week_deleted';
    weekStart: string;
    weekEnd: string;
    count: number;
    amount: number;
    treasuryBefore: number;
    treasuryAfter: number;
    deletedIds: string[];
    at: string;
  };
}

/**
 * حذف الأسبوع كله. بيرجّع الصفوف الباقية وسطر السجل — واللي بيحفظ بيدّي
 * السجل للوج بتاع المكتب عشان يتكتب باسم اللي عمله.
 */
export function deleteFieldWeek(
  rows: FinanceTransaction[],
  weekStart: string,
  at = new Date().toISOString()
): WeekDeletionResult {
  const list = Array.isArray(rows) ? rows : [];
  const week = String(weekStart || '').trim();
  const before = treasuryOf(list);
  if (!week) {
    return {
      rows: list,
      deletedIds: [],
      deletedCount: 0,
      deletedAmount: 0,
      before,
      after: before,
      audit: {
        action: 'field_week_deleted',
        weekStart: '',
        weekEnd: '',
        count: 0,
        amount: 0,
        treasuryBefore: before.treasury,
        treasuryAfter: before.treasury,
        deletedIds: [],
        at,
      },
    };
  }
  const deletedIds: string[] = [];
  let deletedAmount = 0;
  const kept = list.filter((row) => {
    if (!isFieldExpense(row)) return true;
    if (weekOfRow(row) !== week) return true;
    deletedIds.push(String((row as any)?.id || ''));
    deletedAmount += Number((row as any)?.amount || 0);
    return false;
  });
  const after = treasuryOf(kept);
  return {
    rows: kept,
    deletedIds,
    deletedCount: deletedIds.length,
    deletedAmount,
    before,
    after,
    audit: {
      action: 'field_week_deleted',
      weekStart: week,
      weekEnd: weekEndOf(week),
      count: deletedIds.length,
      amount: deletedAmount,
      treasuryBefore: before.treasury,
      treasuryAfter: after.treasury,
      deletedIds,
      at,
    },
  };
}

/**
 * خطوتين قبل الحذف: أول ضغطة بتفتح التأكيد، والتانية بتنفذ. الدالة دي هي
 * الحالة نفسها عشان تتختبر من غير شاشة: مفيش تنفيذ من غير التأكيد.
 */
export interface DeleteConfirmState {
  /** الأسبوع المفتوح على التأكيد، أو فاضي */
  pending: string;
  /** عدد الضغطات اللي حصلت على الأسبوع ده */
  taps: number;
}

export const initialDeleteConfirm: DeleteConfirmState = { pending: '', taps: 0 };

export function nextDeleteConfirm(
  state: DeleteConfirmState,
  weekStart: string
): { state: DeleteConfirmState; shouldDelete: boolean } {
  const week = String(weekStart || '').trim();
  if (!week) return { state: initialDeleteConfirm, shouldDelete: false };
  if (state.pending !== week) {
    // أول ضغطة: بتفتح التأكيد بس.
    return { state: { pending: week, taps: 1 }, shouldDelete: false };
  }
  // تاني ضغطة على نفس الأسبوع: تنفيذ.
  return { state: initialDeleteConfirm, shouldDelete: true };
}
