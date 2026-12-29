/**
 * شاشة المالية على التليفون لازم تقرا نفس أرقام المكتب.
 *
 * العيب اللي الاختبار ده بيقفله: صفوف مالية المكتب كانت بتوصل التليفون في قائمة
 * مصروفات الميدان، فبتتحوّل «مصروف ميداني» (forceExpense) — القبض كله يبقى صرف،
 * والخزنة تبان عجز 92,600 وهو في الحقيقة 81,400 زيادة. اتشاف في لقطات 1.1.21.
 */
import assert from 'node:assert/strict';
import { normalizeFieldExpenseRecord } from '../../src/utils/syncNormalizer.ts';
import { computeFinanceTotals } from '../../src/lib/financeTotals.ts';

const officeRows = [
  { id: 'f1', type: 'income', amount: 45000, date: '2026-12-29', category: 'أتعاب', description: 'أتعاب دفاع' },
  { id: 'f2', type: 'income', amount: 30000, date: '2026-12-29', category: 'أتعاب', description: 'دفعة أولى' },
  { id: 'f5', type: 'income', amount: 12000, date: '2026-12-29', category: 'أتعاب', description: 'استشارة' },
  { id: 'f3', type: 'expense', amount: 3200, date: '2026-12-29', category: 'رسوم قضائية', description: 'رسوم' },
  { id: 'f4', type: 'expense', amount: 1500, date: '2026-12-29', category: 'إعلانات', description: 'إعلان' },
  { id: 'f6', type: 'expense', amount: 900, date: '2026-12-29', category: 'مصروفات مكتب', description: 'تصوير' },
];

// 1) المكتب نفسه: 87,000 قبض، 5,600 صرف، 81,400 صافي.
const officeTotals = computeFinanceTotals(officeRows);
assert.deepEqual(
  { income: officeTotals.income, expense: officeTotals.expense, net: officeTotals.net },
  { income: 87000, expense: 5600, net: 81400 },
  'أرقام المكتب هي المرجع'
);

// 2) المسار اللي كان بيقلب النوع: صف مكتب بيعدي على فرض المصروف.
const forced = officeRows.map((row) => normalizeFieldExpenseRecord(row, 'mobile', { forceExpense: true }));
for (const row of forced) {
  assert.ok(row, 'الصف ما يضيعش في التطبيع');
}
const forcedIncome = forced.filter((row) => row && row.id !== undefined && officeRows.find((o) => o.id === row.id)?.type === 'income');
for (const row of forcedIncome) {
  assert.equal(row!.type, 'income', `صف قبض من المكتب لازم يفضل قبض (${row!.id}) — مش يتحول مصروف`);
}
const deviceTotals = computeFinanceTotals(forced as any[]);
assert.deepEqual(
  { income: deviceTotals.income, expense: deviceTotals.expense, net: deviceTotals.net },
  { income: 87000, expense: 5600, net: 81400 },
  'نفس المخزن لازم يعطي نفس القبض والصرف والصافي على مسار الجهاز'
);

// 3) المصروف الميداني الحقيقي (أنشأه الجهاز، من غير نوع) يفضل مصروف دايمًا.
const fieldRow = normalizeFieldExpenseRecord({ id: 'm1', amount: 700, date: '2026-12-29', category: 'مواصلات' }, 'mobile', { forceExpense: true });
assert.equal(fieldRow?.type, 'expense', 'المصروف الميداني مصروف بتعريفه');
assert.equal(fieldRow?.scope, 'field', 'ويتعلّم scope=field');

console.log('phone finance parity: 3/3 ok — نفس المخزن يعطي نفس الأرقام على المكتب والتليفون');
