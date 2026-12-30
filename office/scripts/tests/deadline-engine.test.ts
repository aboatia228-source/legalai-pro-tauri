import assert from 'node:assert/strict';
import { computeDeadline, DEADLINE_RULES_BY_ID } from '../../src/lib/deadlines';
import type { DeadlineFacts } from '../../src/lib/deadlines';

/**
 * One worked case per rule, dated, with the last day the engine must produce.
 * The expected days come from the approved plan (30 Dec 2026): day of the event is not counted,
 * Friday and Saturday are the weekend, and a last day on a holiday moves to the next working day.
 */

const TODAY = '2026-12-30';

const base: DeadlineFacts = {
  judgmentDate: null,
  judgmentKind: null,
  serviceDate: null,
  servedInPerson: null,
  attendedAllSessions: null,
  role: 'party',
  urgency: 'substantive',
  noticeDate: null,
  grievanceDate: null,
  awardServiceDate: null,
  crimeDate: null,
  reasonDate: null,
  distanceKm: null,
  domicileAbroad: false,
};

let passed = 0;
function expectLastDay(ruleId: string, facts: Partial<DeadlineFacts>, expected: string) {
  const rule = DEADLINE_RULES_BY_ID[ruleId];
  assert.ok(rule, `unknown rule ${ruleId}`);
  const outcome = computeDeadline(rule, { ...base, ...facts }, TODAY);
  assert.equal(outcome.status, 'computed', `${ruleId} should compute`);
  if (outcome.status === 'computed') {
    assert.equal(outcome.lastDay, expected, `${ruleId} last day`);
    assert.ok(outcome.steps.length >= 2, `${ruleId} must show its working`);
  }
  passed += 1;
}

function expectStatus(ruleId: string, facts: Partial<DeadlineFacts>, status: string, reasonIncludes?: string) {
  const rule = DEADLINE_RULES_BY_ID[ruleId];
  const outcome = computeDeadline(rule, { ...base, ...facts }, TODAY);
  assert.equal(outcome.status, status, `${ruleId} should be ${status}`);
  if (
    reasonIncludes &&
    (outcome.status === 'inactive' || outcome.status === 'not-applicable' || outcome.status === 'parked')
  ) {
    assert.ok(outcome.reason.includes(reasonIncludes), `${ruleId} reason mentions ${reasonIncludes}`);
  }
  passed += 1;
}

// 1 استئناف مدني ٤٠ يومًا
expectLastDay('appeal_civil', { judgmentDate: '2026-12-01', attendedAllSessions: true }, '2027-01-10');
// 2 مستعجل ١٥
expectLastDay('appeal_urgent', { judgmentDate: '2026-12-15', urgency: 'urgent' }, '2026-12-30');
// 3 النائب العام ٦٠
expectLastDay('appeal_civil', { judgmentDate: '2026-12-06', attendedAllSessions: true, role: 'public_prosecutor' }, '2027-02-04');
// 4 نقض مدني ٦٠ — آخر يوم سبت فيمتد
expectLastDay('cassation_civil', { judgmentDate: '2026-12-01' }, '2027-01-31');
// 5 التماس ٤٠
expectLastDay('retrial', { reasonDate: '2027-01-10' }, '2027-02-21');
// 6 أمر أداء ١٠
expectLastDay('payment_order', { serviceDate: '2027-01-05' }, '2027-01-17');
// 7 استئناف جنحة ١٠
expectLastDay('criminal_appeal', { judgmentDate: '2026-12-22', judgmentKind: 'in_present' }, '2027-01-03');
// 8 استئناف النيابة ٣٠
expectLastDay('criminal_appeal', { judgmentDate: '2026-12-22', judgmentKind: 'in_present', role: 'public_prosecutor' }, '2027-01-21');
// 9 و١٠ و١١ — القواعد الموقوفة لا تنتج تاريخًا
expectStatus('criminal_objection', { serviceDate: '2026-12-20' }, 'inactive');
expectStatus('criminal_cassation', { judgmentDate: '2026-12-22' }, 'inactive');
expectStatus('criminal_lapse', { crimeDate: '2024-03-15' }, 'inactive');
// 12 دعوى إلغاء ٦٠
expectLastDay('admin_annulment', { noticeDate: '2026-12-20' }, '2027-02-18');
// 13 إدارية عليا ٦٠
expectLastDay('admin_supreme', { judgmentDate: '2026-12-15' }, '2027-02-14');
// 14 بطلان تحكيم ٩٠
expectLastDay('arbitration_annulment', { awardServiceDate: '2026-12-01' }, '2027-03-01');
// 15 أحوال شخصية ٤٠
expectLastDay('family_appeal', { judgmentDate: '2026-12-20', attendedAllSessions: true }, '2027-01-31');
// 16 آخر يوم عطلة رسمية: ٧ يناير ثم نهاية أسبوع
expectLastDay('appeal_civil', { judgmentDate: '2026-11-28', attendedAllSessions: true }, '2027-01-10');

// الرفض بدل التخمين: صفة الحضور غير مسجّلة
expectStatus('appeal_civil', { judgmentDate: '2026-12-01' }, 'missing');
// الرفض بدل التخمين: لم يحضر ولم يُسجَّل تاريخ الإعلان
expectStatus('appeal_civil', { judgmentDate: '2026-12-01', attendedAllSessions: false }, 'missing');
// الحكم الغيابي الجنائي: البداية معلّقة على قاعدة موقوفة
expectStatus('criminal_appeal', { judgmentDate: '2026-12-22', judgmentKind: 'in_absentia' }, 'inactive');
// نسخة القانون: واقعة بعد ٣٠ سبتمبر ٢٠٢٧ لا يحسبها المحرك
expectStatus('criminal_appeal', { judgmentDate: '2027-10-15', judgmentKind: 'in_present' }, 'not-applicable', '2027-09-30');
// ميعاد المسافة: ٩٠٠ كم من موطن الخصم تعطي أربعة أيام لا ثمانية عشر
expectLastDay('cassation_civil', { judgmentDate: '2026-12-01', distanceKm: 900 }, '2027-02-03');
// موطن الخصم خارج مصر: ستون يومًا (م ١٧)
expectLastDay('cassation_civil', { judgmentDate: '2026-12-01', domicileAbroad: true }, '2027-03-31');
// العطلة القضائية: آخر يوم ٢٥/٧ داخل العطلة فيمتد لأول يوم عمل بعد ٣٠/٩
expectLastDay('appeal_civil', { judgmentDate: '2026-06-15', attendedAllSessions: true }, '2026-10-01');
// العطلة على كل الفروع: جنائي — ٢٣/٩ يوم عمل داخل العطلة فيمتد
expectLastDay('criminal_appeal', { judgmentDate: '2026-09-13', judgmentKind: 'in_present' }, '2026-10-01');
// إداري — ٣٠/٩ داخل العطلة
expectLastDay('admin_annulment', { noticeDate: '2026-08-01' }, '2026-10-01');
// تحكيم — ٣٠/٩ داخل العطلة
expectLastDay('arbitration_annulment', { awardServiceDate: '2026-07-02' }, '2026-10-01');
// أحوال شخصية — ٣٠/٩ داخل العطلة
expectLastDay('family_appeal', { judgmentDate: '2026-08-21', attendedAllSessions: true }, '2026-10-01');
// المستعجل يدخل العطلة كذلك: ٢١/٩ يوم عمل داخل العطلة فيمتد
// المستعجل لا تمده العطلة القضائية: المادة ٨٧ من قانون السلطة القضائية ٤٦/١٩٧٢
// بتسمع المستعجل أثناء العطلة (قرار محمد ٣٠ ديسمبر). آخر يوم ٢١/٩ يفضل زي ما هو.
expectLastDay('appeal_urgent', { judgmentDate: '2026-09-06', urgency: 'urgent' }, '2026-09-21');
// ومستعجل آخر يومه خارج العطلة لا يتأثر بها
expectLastDay('appeal_urgent', { judgmentDate: '2026-06-15', urgency: 'urgent' }, '2026-06-30');
// القواعد المؤجلة: لا تنتج تاريخًا وتقول السبب
expectStatus('economic_court_appeal', { judgmentDate: '2026-12-01' }, 'parked', 'قضية من النوع ده');
expectStatus('tax_appeal', { serviceDate: '2026-12-01' }, 'parked', 'قضية من النوع ده');

console.log(`deadline engine: ${passed} checks passed`);
