/**
 * عيب محمد (٢٩ ديسمبر ٢:٠٥ ص، قضية 7738): قائمة الاعتماد عرضت «تعارض» بين
 * تعديلين من نفس المستخدم على نفس الجهاز (نسخة 2 ونسخة 3)، وطبعت سجل
 * التعديلات (history) كـJSON خام جوه الكارت.
 *
 * القاعدة (كلامه): التعارض بس لما قيمتين لنفس الحقل تيجي من **مصدرين مختلفين**.
 * تعديلات متتالية من نفس الجهاز/المستخدم مش تعارض، ومش بتدخل القائمة.
 */
import assert from 'node:assert/strict';
import { mergeStore, diffRowFields, sameSourceRows } from '../../src/core/authority/merge';

const at2 = '2026-12-12T23:28:01.929Z';
const at3 = '2026-12-27T22:32:44.882Z';

/** صف المكتب: عدّله نفس المستخدم مرتين على نفس الجهاز (v2 ثم v3). */
const officeRow = {
  id: 'k7738',
  caseNo: '7738',
  court: 'محكمة أسيوط',
  status: 'متداولة',
  version: 3,
  updatedAt: Date.parse(at3),
  updated_by_uid: 'user_1c6f4ca4',
  updated_by_device: 'office_main',
  history: [
    { at: at2, uid: 'user_1c6f4ca4', deviceId: 'office_main', action: 'updated', version: 2 },
    { at: at3, uid: 'user_1c6f4ca4', deviceId: 'office_main', action: 'updated', version: 3 },
  ],
};

// 0) نفس المصدر: نفس المستخدم ونفس الجهاز. غير كده لأ.
assert.equal(sameSourceRows(officeRow, { ...officeRow }), true, 'نفس المستخدم على نفس الجهاز = نفس المصدر');
assert.equal(
  sameSourceRows(officeRow, { ...officeRow, history: [{ at: at2, uid: 'user_1c6f4ca4', deviceId: 'ph_hussam', action: 'updated', version: 2 }] }),
  false,
  'نفس المستخدم على جهاز تاني = مصدر مختلف',
);
assert.equal(
  sameSourceRows(officeRow, { ...officeRow, history: [{ at: at2, uid: 'user_other', deviceId: 'office_main', action: 'updated', version: 2 }] }),
  false,
  'مستخدم تاني على نفس الجهاز = مصدر مختلف',
);
assert.equal(sameSourceRows(officeRow, { id: 'k7738', version: 2 }), false, 'من غير نسب معروف: مش بنخمّن إنه نفس المصدر');

// 1) دفع نسخة أقدم (v2) من نفس الجهاز/المستخدم: مفيش تعارض ومفيش بند اعتماد
const staleSameSource = {
  ...officeRow,
  status: 'محجوزة', // محتوى قديم مختلف — النسخة الأقدم من شغل صاحبها
  version: 2,
  updatedAt: Date.parse(at2),
  history: [officeRow.history[0]],
};
for (const authorRole of ['general_manager', 'assistant_lawyer']) {
  const step = mergeStore(
    { cases: [officeRow], reviews: [], pendingApprovals: [] },
    { cases: [staleSameSource] },
    { deviceId: 'office_main', isOffice: false, authorUid: 'user_1c6f4ca4', authorRole, at: at3 },
  );
  assert.equal(step.report.conflicts.length, 0, `مفيش تعارض لتعديل نفس المصدر (${authorRole})`);
  assert.equal((step.store.reviews || []).length, 0, `مفيش بند اعتماد لتعديل نفس المصدر (${authorRole})`);
  assert.equal(step.store.cases[0].version, 3, 'المكتب بيفضل بأحدث نسخة');
  assert.equal(step.store.cases[0].status, 'متداولة', 'محتوى المكتب ما اتغيّرش بنسخة قديمة');
}

// 2) نفس الحالة من مصدر مختلف: تعارض حقيقي وبند اعتماد بيفتح
const otherDeviceStale = {
  ...staleSameSource,
  history: [{ at: at2, uid: 'user_hussam', deviceId: 'ph_hussam', action: 'updated', version: 2 }],
};
const conflictStep = mergeStore(
  { cases: [officeRow], reviews: [], pendingApprovals: [] },
  { cases: [otherDeviceStale] },
  { deviceId: 'ph_hussam', isOffice: false, authorUid: 'user_hussam', authorRole: 'general_manager', at: at3 },
);
assert.equal(conflictStep.report.conflicts.length, 1, 'مصدر مختلف بنسخة أقدم = تعارض');
assert.equal(conflictStep.report.conflicts[0].reason, 'older-version');
// البند نفسه بيتفتح في السيرفر من طابور الاقتراحات (promoteSingleDeviceVersionConflicts)،
// والاختبار ده بيثبت إن المحرّك بيرفع التعارض للسيرفر — والـAPI/UI test بيثبت البند.

// 3) فروق الحقول ما فيها سجل التعديلات: history مش «حقل اتغيّر»
assert.deepEqual(
  diffRowFields(officeRow, { ...officeRow, history: [{ at: at2, uid: 'user_x', deviceId: 'dev_x', action: 'updated', version: 2 }] }),
  [],
  'history لوحده مش فرق حقل — الكارت ما يعرضش JSON خام',
);
assert.deepEqual(
  diffRowFields(officeRow, { ...officeRow, court: 'محكمة القضاء الإداري', history: officeRow.history.slice(0, 1), fieldAudit: [{ field: 'court' }] }),
  [{ field: 'court', oldValue: 'محكمة أسيوط', newValue: 'محكمة القضاء الإداري' }],
  'الحقل الحقيقي بس هو اللي بيتعرض',
);

// 4) رفض الصلاحية مش تعارض نسخ: سببه مختلف، وما بيدخلش طابور الاعتماد
const notAllowed = mergeStore(
  { cases: [officeRow], reviews: [], pendingApprovals: [] },
  { cases: [{ ...officeRow, version: 4, assigned_to: ['u_x'] }] },
  { deviceId: 'ph_other', isOffice: false, authorUid: 'u_other', authorRole: 'assistant_lawyer', at: at3, canEdit: () => false },
);
assert.equal(notAllowed.report.conflicts.length, 1);
assert.equal(notAllowed.report.conflicts[0].reason, 'not-permitted', 'الرفض بالصلاحية ليه سببه الخاص');

console.log('same-source-not-conflict: ok');
console.log('SAME_SOURCE_NOT_CONFLICT_OK');
