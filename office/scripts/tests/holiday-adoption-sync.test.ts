/**
 * السنة المعتمدة لازم توصل للجهاز: المكتب بيعتمد، والسحب بينقلها، والجهاز
 * بيحسب بيها. الاختبار ده بيمشي الطريق كله: مخزن المكتب → GET /api/sync →
 * نفس الدالة اللي الجهاز بينادي عليها → المحرك.
 */
import assert from 'node:assert/strict';
import { makeSeed, startSeededOffice } from '../uitest/harness.mjs';
import { setAdoptedHolidayYears, isWorkingDay, isHolidayTableComplete, parseIso } from '../../src/lib/deadlines/calendar';
import { computeDeadline, DEADLINE_RULES_BY_ID } from '../../src/lib/deadlines';
import type { DeadlineFacts } from '../../src/lib/deadlines';

let passed = 0;
const check = (label: string, fn: () => void) => {
  fn();
  passed += 1;
  console.log(`PASS  ${label}`);
};

const adopted2027 = {
  fixed: {
    '01-07': 'عيد الميلاد المجيد',
    '01-25': 'عيد الشرطة وثورة 25 يناير',
    '03-09': 'عيد الفطر المبارك',
    '03-10': 'عيد الفطر المبارك',
    '04-25': 'عيد تحرير سيناء',
    '05-01': 'عيد العمال',
    '05-16': 'عيد الأضحى المبارك',
    '06-06': 'رأس السنة الهجرية',
    '06-30': 'ثورة 30 يونيو',
    '07-23': 'ثورة 23 يوليو',
    '08-14': 'المولد النبوي الشريف',
    '10-06': 'عيد القوات المسلحة',
  },
  moving: {},
  complete: true,
};

const seed = makeSeed({ clients: [], cases: [] });
(seed as any).holidayCalendar = {
  active: { '2027': adopted2027 },
  previous: {},
  log: [
    {
      at: '2026-12-30T10:00:00Z',
      year: 2027,
      action: 'adopted',
      source: 'mirror:office/docs/holidays/2027.json',
      count: 12,
      added: ['03-09', '03-10'],
      removed: [],
    },
  ],
  lastCheckedAt: '2026-12-30T10:00:00Z',
};

const office = await startSeededOffice({ seed, port: 4991, captureLog: true });
const ui = { 'Content-Type': 'application/json', 'x-legalai-office-ui': office.officeUiSecret };
const payload = await fetch(`${office.base}/api/sync`, { headers: ui }).then((r) => r.json());

check('السحب بينقل السنة المعتمدة للجهاز', () => {
  assert.ok(payload.holidayCalendar, 'مفيش holidayCalendar في السحب');
  assert.ok(payload.holidayCalendar.active?.['2027'], 'السنة 2027 مش في السحب');
  assert.equal(payload.holidayCalendar.active['2027'].complete, true, 'السنة ناقصة في السحب');
  assert.equal(payload.holidayCalendar.lastCheckedAt, '2026-12-30T10:00:00Z', 'وقت آخر فحص مش في السحب');
  assert.ok(Array.isArray(payload.holidayCalendar.log), 'السجل مش في السحب');
});

check('الجهاز لما ياخد السحب بيحسب بالسنة المعتمدة', () => {
  // نفس اللي useOfficeSyncEngine بيعمله مع payload.holidayCalendar.active
  setAdoptedHolidayYears(payload.holidayCalendar.active);
  try {
    assert.equal(isHolidayTableComplete(parseIso('2027-03-01') as Date), true, '2027 بقت مكتملة على الجهاز');
    assert.equal(isWorkingDay(parseIso('2027-03-09') as Date), false, 'عيد الفطر 2027 عطلة على الجهاز');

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
      const calendarWarnings = outcome.steps
        .filter((s) => s.kind === 'warning')
        .map((s) => s.text)
        .filter((t) => t.includes('2027') || t.includes('التقويم') || t.includes('جدول العطلات'));
      assert.deepEqual(calendarWarnings, [], `الجهاز لسه بيحذّر من 2027: ${calendarWarnings.join(' | ')}`);
    }
  } finally {
    setAdoptedHolidayYears({});
  }
});

console.log(`holiday adoption sync: ${passed} checks passed`);
console.log('HOLIDAY_ADOPTION_SYNC_OK');
office.stop();
process.exit(0);
