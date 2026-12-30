/**
 * تقويم العطلات الرسمية — 2026 من صفحة رئاسة الجمهورية، والتحذير بيطلع بس
 * لما يكون في عيد متحرك ناقص فعلًا.
 *
 * القاعدة اللي بنختبر هنا: العطلة اللي الدولة نقلتها بتتحسب في اليوم اللي
 * الدولة أخدته، والتاريخ الاسمي بيتحفظ جنبها، والسنة المكتملة ما بتطلعش
 * تحذير — لأن التحذير اللي بيطلع على بيانات صح بيعلّم المحامي يتجاهله.
 */
import assert from 'node:assert/strict';
import {
  holidayDetailFor,
  holidayName,
  isHolidayTableComplete,
  isWorkingDay,
  movedAwayHolidayName,
  parseIso,
} from '../../src/lib/deadlines/calendar';
import { computeDeadline, DEADLINE_RULES_BY_ID } from '../../src/lib/deadlines';
import type { DeadlineFacts } from '../../src/lib/deadlines';

let passed = 0;
const check = (label: string, fn: () => void) => {
  fn();
  passed += 1;
  console.log(`PASS  ${label}`);
};

const day = (iso: string) => parseIso(iso) as Date;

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

const warningsFor = (ruleId: string, facts: Partial<DeadlineFacts>, today: string) => {
  const outcome = computeDeadline(DEADLINE_RULES_BY_ID[ruleId], { ...base, ...facts }, today);
  assert.equal(outcome.status, 'computed', `${ruleId} should compute`);
  return outcome.status === 'computed' ? outcome.steps.filter((s) => s.kind === 'warning').map((s) => s.text) : [];
};

// ── ١) كل أيام العطلة الرسمية لسنة 2026 موجودة في الجدول ─────────────────
check('2026: الأعياد الثابتة والمتحركة والمنقولة كلها محمّلة من الصفحة الرسمية', () => {
  const officialDays = [
    '2026-01-07', // عيد الميلاد المجيد
    '2026-01-29', // ثورة 25 يناير وعيد الشرطة — الدولة أخدتها في 29
    '2026-03-19', '2026-03-20', '2026-03-21', '2026-03-22', '2026-03-23', // عيد الفطر
    '2026-04-13', // شم النسيم
    '2026-04-25', // عيد تحرير سيناء
    '2026-05-07', // عيد العمال — الدولة أخدتها في 7 مايو
    '2026-05-26', // وقفة عيد الأضحى
    '2026-05-27', '2026-05-28', '2026-05-29', '2026-05-30', '2026-05-31', // عيد الأضحى
    '2026-06-18', // رأس السنة الهجرية
    '2026-07-02', // ثورة 30 يونيو — الدولة أخدتها في 2 يوليو
    '2026-07-23', // ثورة 23 يوليو
    '2026-08-27', // المولد النبوي
    '2026-10-06', // عيد القوات المسلحة
  ];
  for (const iso of officialDays) {
    assert.equal(isWorkingDay(day(iso)), false, `${iso} لازم يكون عطلة`);
    assert.ok(holidayName(day(iso)), `${iso} لازم يكون له اسم`);
  }
  assert.equal(officialDays.length, 21, 'عدد أيام العطلة الرسمية في 2026');
});

// ── ٢) اليوم اللي الدولة أخدته بيغلب التاريخ الاسمي ──────────────────────
check('المنقولة: اليوم اللي الدولة أخدته عطلة، والاسمي يوم عمل', () => {
  const moved = [
    { nominal: '2026-01-25', operative: '2026-01-29', name: 'ثورة 25 يناير وعيد الشرطة' },
    { nominal: '2026-05-01', operative: '2026-05-07', name: 'عيد العمال' },
    { nominal: '2026-06-30', operative: '2026-07-02', name: 'ثورة 30 يونيو' },
  ];
  for (const item of moved) {
    assert.equal(isWorkingDay(day(item.operative)), false, `${item.operative} لازم يكون عطلة`);
    assert.equal(holidayName(day(item.operative)), item.name, `${item.operative} الاسم`);
    // الاسمي بقى مش عطلة. لو وقع في نهاية الأسبوع يبقى يوم عمل برضه مش عطلة
    // رسمية — واللي بيهم المحامي إنه مش عطلة منقولة.
    assert.equal(holidayName(day(item.nominal)), null, `${item.nominal} مفيش له عطلة`);
    assert.equal(movedAwayHolidayName(day(item.nominal)), item.name, `${item.nominal} السبب لازم يبان`);
  }
  // 25 يناير 2026 يوم أحد و30 يونيو يوم ثلاثاء: الاتنين بقوا يوم عمل.
  assert.equal(isWorkingDay(day('2026-01-25')), true, '25 يناير بقى يوم عمل');
  assert.equal(isWorkingDay(day('2026-06-30')), true, '30 يونيو بقى يوم عمل');
  // 1 مايو 2026 يوم جمعة، فهو نهاية أسبوع مش يوم عمل بحال، ومش عطلة رسمية كمان.
  assert.equal(holidayName(day('2026-05-01')), null, '1 مايو مش عطلة رسمية في 2026');
});

// ── ٣) الشاشة تقدر تقول التاريخين مع بعض ─────────────────────────────────
check('التاريخ الاسمي محفوظ جنب اليوم اللي الدولة أخدته', () => {
  const detail = holidayDetailFor(day('2026-01-29'));
  assert.ok(detail, 'لازم يرجع تفصيل');
  assert.equal(detail?.name, 'ثورة 25 يناير وعيد الشرطة');
  assert.equal(detail?.nominal, '01-25');
  assert.ok(detail?.movedNote?.includes('01-25'), 'الجملة لازم تذكر التاريخ الاسمي');
  // عطلة ما اتنقلتش: مفيش تاريخ اسمي
  assert.equal(holidayDetailFor(day('2026-04-25'))?.nominal, undefined, 'تحرير سيناء ما اتنقلتش');
});

// ── ٤) سنة كاملة ما بتطلعش تحذير ─────────────────────────────────────────
check('2026 مكتملة: مفيش تحذير على تقويم ناقص', () => {
  assert.equal(isHolidayTableComplete(day('2026-12-31')), true, '2026 لازم تكون مكتملة');
  // ميعاد بينتهي داخل 2026 نفسها، عشان التحذير اللي بيتكلم عن 2027 ما يدخلش.
  const warnings = warningsFor('appeal_civil', { judgmentDate: '2026-02-01', attendedAllSessions: true }, '2026-02-01');
  const calendarWarnings = warnings.filter((w) => w.includes('جدول العطلات') || w.includes('التقويم الرسمي'));
  assert.deepEqual(calendarWarnings, [], `مفيش تحذير تقويم متوقع، طلع: ${calendarWarnings.join(' | ')}`);
  const outcome = computeDeadline(
    DEADLINE_RULES_BY_ID['appeal_civil'],
    { ...base, judgmentDate: '2026-02-01', attendedAllSessions: true },
    '2026-02-01'
  );
  if (outcome.status === 'computed') {
    assert.equal(isWorkingDay(day(outcome.lastDay)), true, `آخر يوم ${outcome.lastDay} لازم يكون يوم عمل`);
  }
});

// ── ٥) سنة ناقصة بتطلع تحذير ─────────────────────────────────────────────
check('2027 ناقصة: التحذير بيطلع', () => {
  assert.equal(isHolidayTableComplete(day('2027-03-01')), false, '2027 مش مكتملة');
  const warnings = warningsFor('family_appeal', { judgmentDate: '2026-12-20', attendedAllSessions: true }, '2026-12-20');
  assert.ok(
    warnings.some((w) => w.includes('2027')),
    `لازم يطلع تحذير عن 2027، طلع: ${warnings.join(' | ')}`
  );
});

// ── ٦) آخر يوم واقع على عطلة منقولة بيشرح التاريخين ─────────────────────
check('ميعاد بينتهي على عطلة منقولة بيعرض اليوم والتاريخ الاسمي', () => {
  // 40 يومًا من 20 ديسمبر 2025 = 29 يناير 2026، وهو يوم عطلة (ثورة 25 يناير
  // اللي الدولة أخدتها في 29). لازم يمتد ليوم عمل، ولازم يشرح النقل.
  const outcome = computeDeadline(
    DEADLINE_RULES_BY_ID['appeal_civil'],
    { ...base, judgmentDate: '2025-12-20', attendedAllSessions: true },
    '2025-12-20'
  );
  assert.equal(outcome.status, 'computed', 'لازم يحسب');
  if (outcome.status === 'computed') {
    const text = outcome.steps.map((s) => s.text).join(' | ');
    assert.ok(text.includes('29/01/2026'), `لازم يذكر يوم العطلة اللي الدولة أخدته: ${text}`);
    assert.ok(text.includes('01-25'), `لازم يذكر التاريخ الاسمي: ${text}`);
  }
});

console.log(`holiday calendar: ${passed} checks passed`);
