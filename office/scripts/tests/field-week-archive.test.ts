/**
 * أسابيع المصروف الميداني: التجميع، والتأكيد بضغطتين، والحذف، وسطر السجل.
 *
 * القاعدة اللي بيتحرس عليها: الحذف بيشيل الأسبوع كله، والخزنة بتزيد بقيمته
 * بالظبط، ومفيش حذف من غير تأكيد، ومفيش حذف تلقائي خالص.
 */
import assert from 'node:assert/strict';
import {
  deleteFieldWeek,
  groupFieldExpensesByWeek,
  initialDeleteConfirm,
  nextDeleteConfirm,
  previewWeekDeletion,
  treasuryOf,
  weekEndOf,
  weekOfRow,
} from '../../src/lib/fieldWeekArchive';

let passed = 0;
const check = (label: string, fn: () => void) => {
  fn();
  passed += 1;
  console.log(`PASS  ${label}`);
};

const row = (id: string, amount: number, date: string, scope = 'field') => ({
  id,
  type: 'expense',
  scope,
  amount,
  date,
  branchId: 'main',
  version: 1,
});

// 26 ديسمبر 2026 سبت، 20 ديسمبر 2026 أحد الأسبوع اللي قبله
const CURRENT_WEEK = '2026-12-26';
const rows: any[] = [
  row('f1', 100, '2026-12-20'),
  row('f2', 50, '2026-12-22'),
  row('f3', 70, '2026-12-27'), // الأسبوع الحالي
  row('o1', 1000, '2026-12-20', 'office'),
  { id: 'i1', type: 'income', scope: 'office', amount: 500, date: '2026-12-20', branchId: 'main', version: 1 },
];

check('التجميع بالأسبوع: الأسبوع الحالي بره الأرشيف، والمكتبي مش ميداني', () => {
  const weeks = groupFieldExpensesByWeek(rows as any, CURRENT_WEEK);
  assert.equal(weeks.length, 1, `عدد الأسابيع: ${weeks.length}`);
  assert.equal(weeks[0].weekStart, '2026-12-19', `بداية الأسبوع: ${weeks[0].weekStart}`);
  assert.equal(weeks[0].weekEnd, '2026-12-25', `آخر الأسبوع: ${weeks[0].weekEnd}`);
  assert.equal(weeks[0].count, 2, 'صفين ميدانيين');
  assert.equal(weeks[0].total, 150, 'إجمالي الأسبوع');
  assert.equal(weeks[0].rows.some((r: any) => r.id === 'o1'), false, 'المصروف المكتبي مش في الأرشيف');
});

check('التأكيد: ضغطة واحدة ما بتحذفش، والتانية بتنفذ', () => {
  const first = nextDeleteConfirm(initialDeleteConfirm, '2026-12-19');
  assert.equal(first.shouldDelete, false, 'أول ضغطة بتفتح التأكيد بس');
  assert.equal(first.state.pending, '2026-12-19');
  const second = nextDeleteConfirm(first.state, '2026-12-19');
  assert.equal(second.shouldDelete, true, 'تاني ضغطة بتنفذ');
  assert.equal(second.state.pending, '', 'الحالة رجعت فاضية بعد التنفيذ');
  // ضغطة على أسبوع تاني وهي فاتحة على الأول: بتفتح التاني، مش بتنفذ
  const other = nextDeleteConfirm(first.state, '2026-12-12');
  assert.equal(other.shouldDelete, false, 'تغيير الأسبوع ما بينفذش');
  assert.equal(other.state.pending, '2026-12-12');
});

check('الحذف بيشيل الأسبوع كله والخزنة بتزيد بقيمته بالظبط', () => {
  const before = treasuryOf(rows as any);
  const result = deleteFieldWeek(rows as any, '2026-12-19');
  assert.equal(result.deletedCount, 2, 'صفين اتشالوا');
  assert.equal(result.deletedAmount, 150, 'المبلغ اللي اتشال');
  assert.equal(result.rows.length, 3, 'الباقي: صف الأسبوع الحالي + المكتبي + الدخل');
  assert.equal(result.rows.some((r: any) => r.id === 'f1' || r.id === 'f2'), false, 'صفوف الأسبوع مشيت');
  assert.equal(result.rows.some((r: any) => r.id === 'o1'), true, 'المصروف المكتبي فضل');
  const after = treasuryOf(result.rows as any);
  assert.equal(after.expense, before.expense - 150, 'المصروف قل بالمبلغ بالظبط');
  assert.equal(after.treasury, before.treasury + 150, 'الخزنة زادت بالمبلغ بالظبط');
});

check('سطر السجل فيه مين وأنهي أسبوع وكام وكام والخزنة قبل وبعد', () => {
  const result = deleteFieldWeek(rows as any, '2026-12-19', '2026-12-30T10:00:00Z');
  assert.equal(result.audit.action, 'field_week_deleted');
  assert.equal(result.audit.weekStart, '2026-12-19');
  assert.equal(result.audit.weekEnd, '2026-12-25');
  assert.equal(result.audit.count, 2);
  assert.equal(result.audit.amount, 150);
  assert.equal(result.audit.treasuryBefore, result.before.treasury);
  assert.equal(result.audit.treasuryAfter, result.after.treasury);
  assert.deepEqual(result.audit.deletedIds, ['f1', 'f2']);
  assert.equal(result.audit.at, '2026-12-30T10:00:00Z');
});

check('المعاينة قبل الحذف بتعرض نفس أرقام التنفيذ', () => {
  const weeks = groupFieldExpensesByWeek(rows as any, CURRENT_WEEK);
  const preview = previewWeekDeletion(rows as any, weeks[0]);
  const result = deleteFieldWeek(rows as any, weeks[0].weekStart);
  assert.equal(preview.after.treasury, result.after.treasury, 'الخزنة بعد');
  assert.equal(preview.before.treasury, result.before.treasury, 'الخزنة قبل');
  assert.ok(preview.confirmText.includes('2026-12-19'), 'نص التأكيد بيذكر الأسبوع');
  assert.ok(preview.confirmText.includes('150'), 'نص التأكيد بيذكر المبلغ');
});

check('أسبوع من غير صفوف: بيتشال بهدوء وما بيغيّرش أي رقم', () => {
  const result = deleteFieldWeek(rows as any, '2026-11-28');
  assert.equal(result.deletedCount, 0);
  assert.equal(result.deletedAmount, 0);
  assert.equal(result.rows.length, rows.length, 'مفيش صف اتمسح');
  assert.equal(result.after.treasury, result.before.treasury, 'الخزنة زي ما هي');
  assert.equal(result.audit.count, 0);
});

check('الأسبوع اللي محدش حذفه بيفضل: مفيش حذف تلقائي', () => {
  // التجميع بيتنادى كتير في الشاشة وما بيغيّرش الصفوف
  const before = JSON.stringify(rows);
  groupFieldExpensesByWeek(rows as any, CURRENT_WEEK);
  groupFieldExpensesByWeek(rows as any, CURRENT_WEEK);
  assert.equal(JSON.stringify(rows), before, 'التجميع ما بيمسحش');
  // والأسبوع القديم لسه ظاهر في القايمة بعد كل النداءات
  const weeks = groupFieldExpensesByWeek(rows as any, CURRENT_WEEK);
  assert.equal(weeks.length, 1, 'الأسبوع القديم لسه في القايمة');
});

check('تاريخ الصف الغلط ما بيكسرش التجميع', () => {
  const messy: any[] = [row('bad', 10, 'not-a-date'), row('f9', 20, '2026-12-21')];
  const weeks = groupFieldExpensesByWeek(messy as any, CURRENT_WEEK);
  assert.equal(weeks.length, 1, 'الصف اللي تاريخه غلط بيتجاهل');
  assert.equal(weeks[0].total, 20);
  assert.equal(weekOfRow({ date: '' }), '', 'تاريخ فاضي = مفيش أسبوع');
  assert.equal(weekEndOf('bad'), '', 'بداية غير صالحة = مفيش نهاية');
});

console.log(`field week archive: ${passed} checks passed`);
