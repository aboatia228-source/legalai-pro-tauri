/**
 * اعتماد تقويم العطلات تلقائيًا: القراءة من الصفحة الرسمية، والتحقق قبل
 * الاعتماد، والرجوع للنسخة اللي كانت شغالة.
 *
 * اللي بيتحرس عليه هنا: أي قراءة مش سليمة (صفحة تحقق، HTML مكسور، تقويم
 * ناقص) ما بتغيّرش الجدول الشغال، والسجل بيقول إن المحاولة اترفضت وليه.
 */
import assert from 'node:assert/strict';
import { parseHolidayJson, parseOfficialHolidayHtml } from '../../src/lib/deadlines/holidaySource';
import {
  adoptParsedYear,
  describeChange,
  emptyHolidayCalendarState,
  rollbackYear,
  validateParsedYear,
} from '../../src/lib/deadlines/holidayAdoption';
import {
  holidayName,
  isHolidayTableComplete,
  isWorkingDay,
  parseIso,
  setAdoptedHolidayYears,
} from '../../src/lib/deadlines/calendar';
import { computeDeadline, DEADLINE_RULES_BY_ID } from '../../src/lib/deadlines';
import type { DeadlineFacts } from '../../src/lib/deadlines';

let passed = 0;
const check = (label: string, fn: () => void) => {
  fn();
  passed += 1;
  console.log(`PASS  ${label}`);
};

// نفس ترتيب الصفحة الرسمية: يوم الأسبوع والتاريخ في سطر، واسم المناسبة بعده.
// الأرقام هندية زي ما الصفحة بتنشرها.
const OFFICIAL_PAGE_2026 = `
<div><h1>العطلات الرسمية لعام ٢٠٢٦</h1>
<p>الأربعاء ٠٧ يناير</p><p>عيد الميلاد المجيد</p>
<p>الخميس ٢٩ يناير</p><p>ثورة ٢٥ يناير وعيد الشرطة</p>
<p>الخميس ١٩ مارس - الإثنين ٢٣ مارس</p><p>عيد الفطر المبارك</p>
<p>الإثنين ١٣ أبريل</p><p>عيد شم النسيم</p>
<p>السبت ٢٥ أبريل</p><p>عيد تحرير سيناء (٢٥ أبريل ١٩٨٢)</p>
<p>الخميس ٠٧ مايو</p><p>بمناسبة عيد العمال</p>
<p>الثلاثاء ٢٦ مايو</p><p>وقفة عيد الأضحى المبارك</p>
<p>الأربعاء ٢٧ مايو - الأحد ٣١ مايو</p><p>عيد الأضحى المبارك</p>
<p>الخميس ١٨ يونيو</p><p>بمناسبة رأس السنة الهجرية</p>
<p>الخميس ٠٢ يوليو</p><p>بمناسبة ثورة ٣٠ يونيو</p>
<p>الخميس ٢٣ يوليو</p><p>ثورة ٢٣ يوليو ١٩٥٢</p>
<p>الخميس ٢٧ أغسطس</p><p>بمناسبة المولد النبوي الشريف</p>
<p>الثلاثاء ٠٦ أكتوبر</p><p>عيد القوات المسلحة (٦ أكتوبر ١٩٧٣)</p>
</div>`;

const CHALLENGE_PAGE = `<html><body><div class="cf-browser-verification">
<h2>الموقع الرسمي لرئاسة جمهورية مصر العربية</h2>
<p>جاري التحقق من المتصفح قبل فتح الموقع.</p></div></body></html>`;

check('الصفحة الرسمية بتتقرأ: ٢١ يوم عطلة لسنة ٢٠٢٦', () => {
  const parsed = parseOfficialHolidayHtml(OFFICIAL_PAGE_2026);
  assert.ok(parsed, 'لازم تقرا الصفحة');
  assert.equal(parsed?.year, 2026);
  assert.equal(parsed?.days.length, 21, `عدد الأيام: ${parsed?.days.length}`);
  const days = parsed?.days.map((d) => d.date) || [];
  for (const date of ['01-07', '01-29', '03-19', '03-23', '04-13', '05-26', '05-31', '06-18', '07-02', '08-27', '10-06']) {
    assert.ok(days.includes(date), `${date} لازم يكون موجود`);
  }
  assert.equal(days.includes('01-25'), false, '25 يناير مش عطلة في 2026 — الدولة أخدتها في 29');
});

check('صفحة تحقق المتصفح مش تقويم: مفيش قراءة', () => {
  assert.equal(parseOfficialHolidayHtml(CHALLENGE_PAGE), null, 'لازم ترجع فاضي');
});

check('التحقق بيرفض القراءة الناقصة أو المكررة', () => {
  assert.equal(validateParsedYear(null).ok, false);
  const short = validateParsedYear({ year: 2027, days: [{ date: '01-07', name: 'عيد الميلاد المجيد' }] });
  assert.equal(short.ok, false, 'يومين مش تقويم');
  const noAnchor = validateParsedYear({
    year: 2027,
    days: Array.from({ length: 9 }, (_, i) => ({ date: `02-0${i + 1}`, name: 'عطلة' })),
  });
  assert.equal(noAnchor.ok, false, 'من غير علامة عيد الميلاد');
  const dup = validateParsedYear({
    year: 2027,
    days: [
      { date: '01-07', name: 'عيد الميلاد المجيد' },
      { date: '01-07', name: 'عيد الميلاد المجيد' },
      ...Array.from({ length: 7 }, (_, i) => ({ date: `03-0${i + 1}`, name: 'عطلة' })),
      { date: '10-06', name: 'عيد القوات المسلحة' },
    ],
  });
  assert.equal(dup.ok, false, 'تاريخ مكرر');
  const good = validateParsedYear(parseOfficialHolidayHtml(OFFICIAL_PAGE_2026));
  assert.equal(good.ok, true, 'الصفحة الرسمية لازم تعدي');
  assert.equal(good.year?.complete, true, 'السنة المقرؤة مكتملة');
});

check('اعتماد سنة جديدة: بتتحفظ، وبيتكتب سطر في السجل', () => {
  const parsed = parseOfficialHolidayHtml(OFFICIAL_PAGE_2026);
  const outcome = adoptParsedYear(emptyHolidayCalendarState(), parsed, {
    source: 'presidency.eg',
    at: '2026-12-30T10:00:00Z',
  });
  assert.equal(outcome.changed, true, 'لازم يتغيّر');
  assert.equal(outcome.entry.action, 'adopted');
  assert.equal(outcome.entry.count, 21);
  assert.equal(outcome.state.active['2026'].complete, true, 'السنة محفوظة ومكتملة');
  assert.ok(outcome.state.log.length === 1, 'سطر واحد في السجل');
  assert.ok(describeChange(outcome.entry).includes('2026'), 'الوصف بيذكر السنة');
});

check('نفس القراءة تاني: مفيش اعتماد ولا كتابة جديدة', () => {
  const parsed = parseOfficialHolidayHtml(OFFICIAL_PAGE_2026);
  const first = adoptParsedYear(emptyHolidayCalendarState(), parsed, { source: 'presidency.eg', at: '2026-12-30T10:00:00Z' });
  const second = adoptParsedYear(first.state, parsed, { source: 'presidency.eg', at: '2027-01-06T10:00:00Z' });
  assert.equal(second.changed, false, 'مفيش تغيير');
  assert.equal(second.state.log.length, 1, 'السجل ما اتضاعفش');
  assert.equal(second.state.lastCheckedAt, '2027-01-06T10:00:00Z', 'وقت آخر فحص اتحدّث');
});

check('قراءة فاشلة ما بتغيّرش الجدول الشغال، وبتتسجل', () => {
  const good = adoptParsedYear(emptyHolidayCalendarState(), parseOfficialHolidayHtml(OFFICIAL_PAGE_2026), {
    source: 'presidency.eg',
    at: '2026-12-30T10:00:00Z',
  });
  const bad = adoptParsedYear(good.state, parseOfficialHolidayHtml(CHALLENGE_PAGE), {
    source: 'presidency.eg',
    at: '2027-01-06T10:00:00Z',
  });
  assert.equal(bad.changed, false, 'ما اتعمدش');
  assert.equal(bad.entry.action, 'rejected');
  assert.ok(bad.state.lastError, 'لازم يبقى في سبب مسجّل');
  assert.deepEqual(bad.state.active['2026'], good.state.active['2026'], 'الجدول الشغال زي ما هو');
});

check('تحديث سنة: النسخة القديمة بتتحفظ، والرجوع بيرجّعها', () => {
  const parsed = parseOfficialHolidayHtml(OFFICIAL_PAGE_2026);
  const first = adoptParsedYear(emptyHolidayCalendarState(), parsed, { source: 'presidency.eg', at: '2026-12-30T10:00:00Z' });
  // نسخة معدّلة: اتشال منها يوم 27 أغسطس (زي ما لو المصدر عدّل)
  const edited = {
    year: 2026,
    days: (parsed?.days || []).filter((d) => d.date !== '08-27'),
  };
  const second = adoptParsedYear(first.state, edited, { source: 'presidency.eg', at: '2027-02-01T10:00:00Z' });
  assert.equal(second.changed, true, 'التعديل لازم يتعمد');
  assert.equal(second.entry.action, 'updated');
  assert.deepEqual(second.entry.removed, ['08-27'], 'السجل بيقول اللي اتشال');
  assert.equal(second.state.previous['2026']?.length, 1, 'النسخة القديمة محفوظة');
  const back = rollbackYear(second.state, '2026', '2027-02-02T10:00:00Z');
  assert.equal(back.changed, true, 'الرجوع اشتغل');
  const restored = back.state.active['2026'];
  assert.ok(
    restored.fixed['08-27'] || restored.moving['08-27'],
    'يوم 27 أغسطس رجع'
  );
  assert.equal(back.state.previous['2026']?.length, 0, 'النسخة المستعملة اتشالت من الستاك');
});

check('السنة المعتمدة بتحكم المحرك فعلًا، والتحذير بيسكت عليها', () => {
  const adopted2027 = parseHolidayJson({
    year: 2027,
    days: [
      { date: '01-07', name: 'عيد الميلاد المجيد' },
      { date: '01-25', name: 'عيد الشرطة وثورة 25 يناير' },
      { date: '03-09', name: 'عيد الفطر المبارك' },
      { date: '03-10', name: 'عيد الفطر المبارك' },
      { date: '04-25', name: 'عيد تحرير سيناء' },
      { date: '05-01', name: 'عيد العمال' },
      { date: '05-15', name: 'وقفة عيد الأضحى' },
      { date: '05-16', name: 'عيد الأضحى المبارك' },
      { date: '06-06', name: 'رأس السنة الهجرية' },
      { date: '06-30', name: 'ثورة 30 يونيو' },
      { date: '07-23', name: 'ثورة 23 يوليو' },
      { date: '08-14', name: 'المولد النبوي الشريف' },
      { date: '10-06', name: 'عيد القوات المسلحة' },
    ],
  });
  const adopted = adoptParsedYear(emptyHolidayCalendarState(), adopted2027, {
    source: 'mirror',
    at: '2026-12-30T10:00:00Z',
  });
  assert.equal(adopted.changed, true, '2027 اتعمدت');

  setAdoptedHolidayYears(adopted.state.active);
  try {
    assert.equal(isHolidayTableComplete(parseIso('2027-03-01') as Date), true, '2027 بقت مكتملة');
    assert.equal(isWorkingDay(parseIso('2027-03-09') as Date), false, 'عيد الفطر 2027 عطلة');
    assert.equal(holidayName(parseIso('2027-03-09') as Date), 'عيد الفطر المبارك');

    const base: DeadlineFacts = {
      judgmentDate: '2026-12-20',
      judgmentKind: null,
      serviceDate: null,
      servedInPerson: null,
      attendedAllSessions: true,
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
    const outcome = computeDeadline(DEADLINE_RULES_BY_ID['family_appeal'], base, '2026-12-20');
    assert.equal(outcome.status, 'computed');
    if (outcome.status === 'computed') {
      const warnings = outcome.steps
        .filter((s) => s.kind === 'warning')
        .map((s) => s.text)
        .filter((text) => text.includes('2027') || text.includes('التقويم') || text.includes('جدول العطلات'));
      assert.deepEqual(warnings, [], `مفيش تحذير تقويم على 2027 بعد الاعتماد: ${warnings.join(' | ')}`);
    }
  } finally {
    setAdoptedHolidayYears({});
  }
  assert.equal(isHolidayTableComplete(parseIso('2027-03-01') as Date), false, 'بعد المسح رجعت للمدمجة');
});

console.log(`holiday adoption: ${passed} checks passed`);
