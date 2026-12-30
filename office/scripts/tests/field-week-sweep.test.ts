/**
 * المسحة الأسبوعية للمصروف الميداني — من السبت، وبتنزل من المكتب للتليفون.
 *
 * المكتب بيحسب بداية الأسبوع (السبت) ويكتب علامة fieldSweep، والقايمة عنده
 * بتخفي اللي قبلها من غير ما تمسح صف ولا تلمس الخزنة. التليفون بياخد العلامة
 * من السحب فيمسح المصروف المؤكد اللي قبلها، واللي المكتب ما استلمهوش بيفضل.
 *
 * الاختبارات هنا: بداية الأسبوع نفسها، وتقدّم العلامة على المكتب مع بقاء
 * الإجماليات، وتطبيق العلامة على التليفون، والحالة بين جهازين.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { weekStartOf, isBeforeWeek, isNewerWeek, localIsoDate } from '../../src/lib/fieldWeek';
import { applyOfficeFieldSweep, readFieldSweepWeek, readPurgedFieldIds, dropLocallyPurged } from '../../src/lib/fieldExpenseRetention';
import { makeSeed, startSeededOffice } from '../uitest/harness.mjs';

let passed = 0;
const check = (label: string, fn: () => void) => { fn(); passed += 1; console.log(`PASS  ${label}`); };

class MemoryStorage {
  private map = new Map<string, string>();
  getItem(k: string) { return this.map.has(k) ? this.map.get(k)! : null; }
  setItem(k: string, v: string) { this.map.set(k, String(v)); }
  removeItem(k: string) { this.map.delete(k); }
  clear() { this.map.clear(); }
  key(i: number) { return Array.from(this.map.keys())[i] ?? null; }
  get length() { return this.map.size; }
}
(globalThis as any).localStorage = new MemoryStorage();

// ── ١) بداية الأسبوع: السبت ─────────────────────────────────────────────
check('بداية الأسبوع السبت، والجمعة تخص الأسبوع اللي قبلها', () => {
  // ٢٦ ديسمبر ٢٠٢٦ سبت، ٣٠ ديسمبر أربع، ١ يناير ٢٠٢٧ جمعة
  assert.equal(weekStartOf(new Date(2026, 11, 26, 9, 0)), '2026-12-26', 'السبت نفسه');
  assert.equal(weekStartOf(new Date(2026, 11, 30, 12, 0)), '2026-12-26', 'الأربع');
  assert.equal(weekStartOf(new Date(2027, 0, 1, 23, 0)), '2026-12-26', 'الجمعة تخص السبت اللي قبلها');
  assert.equal(weekStartOf(new Date(2027, 0, 2, 0, 30)), '2027-01-02', 'السبت الجديد من أول دقيقة');
  assert.equal(localIsoDate(new Date(2026, 11, 30)), '2026-12-30');
  assert.equal(isBeforeWeek('2026-12-25', '2026-12-26'), true);
  assert.equal(isBeforeWeek('2026-12-26', '2026-12-26'), false);
  assert.equal(isNewerWeek('2027-01-02', '2026-12-26'), true);
  assert.equal(isNewerWeek('2026-12-26', '2026-12-26'), false);
  assert.equal(isNewerWeek('2026-12-26', ''), true);
});

// ── ٢) المكتب: العلامة بتتقدم والقايمة بتخفي والإجمالي ما بيتغيّرش ──────
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'fieldsweep-'));
const fieldOld = { id: 'f_old', type: 'expense', scope: 'field', amount: 50, date: '2026-12-20', branchId: 'main', version: 2, created_by_device: 'ph_law' };
const fieldNew = { id: 'f_new', type: 'expense', scope: 'field', amount: 70, date: localIsoDate(new Date()), branchId: 'main', version: 2, created_by_device: 'ph_law' };
const officeIncome = { id: 'i_1', type: 'income', scope: 'office', amount: 1000, date: localIsoDate(new Date()), branchId: 'main', version: 1 };

const seed = makeSeed({ clients: [], cases: [] });
seed.financeTransactions = [fieldOld, fieldNew, officeIncome];
const office = await startSeededOffice({ seed, port: 4990, captureLog: true });
const ui = { 'Content-Type': 'application/json', 'x-legalai-office-ui': office.officeUiSecret };

const pull = async () => fetch(`${office.base}/api/sync`, { headers: ui }).then((r) => r.json());
const first = await pull();
check('المكتب بيكتب علامة المسحة في السحب، وبدايتها السبت', () => {
  assert.ok(first.fieldSweep && first.fieldSweep.weekStart, 'مفيش علامة في السحب');
  assert.equal(first.fieldSweep.weekStart, weekStartOf(new Date()), `البداية ${first.fieldSweep.weekStart}`);
  assert.equal(first.fieldSweep.by, 'office');
});

check('الصفوف القديمة لسه في المخزن، والقايمة بتخفيها بس', () => {
  const store = JSON.parse(fs.readFileSync(path.join(office.dataDir, '.office_sync_db.json'), 'utf8'));
  const ids = (store.financeTransactions || []).map((r: any) => r.id);
  assert.ok(ids.includes('f_old'), 'الصف القديم اتشال من المخزن — المفروض يفضل');
  // نفس اللي الشاشة بتعمله: بتخفي اللي قبل بداية الأسبوع
  const week = first.fieldSweep.weekStart;
  const visible = (store.financeTransactions || []).filter(
    (r: any) => r.scope !== 'field' || !isBeforeWeek(String(r.date || ''), week)
  );
  assert.deepEqual(visible.map((r: any) => r.id).sort(), ['f_new', 'i_1'].sort(), `القايمة: ${visible.map((r: any) => r.id)}`);
  const totalBefore = (store.financeTransactions || []).filter((r: any) => r.type === 'expense').reduce((a: number, r: any) => a + Number(r.amount || 0), 0);
  assert.equal(totalBefore, 120, `إجمالي المصروفات: ${totalBefore}`);
});

// ── ٣) التليفون: بيمسح المؤكد بس، ويفتكر اللي مسحه ──────────────────────
check('علامة أحدث: المؤكد بيتشال واللي المكتب ما استلمهوش بيفضل', () => {
  const rows: any[] = [
    { id: 'p_old_confirmed', type: 'expense', scope: 'field', amount: 40, date: '2026-12-20', version: 3, office_received_at: '2026-12-20T10:00:00Z' },
    { id: 'p_old_unconfirmed', type: 'expense', scope: 'field', amount: 30, date: '2026-12-20', version: 1 },
    { id: 'p_now', type: 'expense', scope: 'field', amount: 60, date: localIsoDate(new Date()), version: 2, office_received_at: new Date().toISOString() },
    { id: 'p_office', type: 'expense', scope: 'office', amount: 500, date: '2026-12-20', version: 1 },
  ];
  const res = applyOfficeFieldSweep(rows, weekStartOf(new Date()));
  const ids = res.rows.map((r) => r.id).sort();
  assert.deepEqual(res.purged, ['p_old_confirmed'], `اتمسح: ${res.purged}`);
  assert.deepEqual(ids, ['p_now', 'p_office', 'p_old_unconfirmed'].sort(), `فضل: ${ids}`);
  assert.equal(readFieldSweepWeek(), weekStartOf(new Date()), 'العلامة ما اتسجلتش');
  assert.ok(readPurgedFieldIds().has('p_old_confirmed'), 'اللي اتمسح ما اتسجلش');
});

check('السحب ما بيرجّعش اللي اتمسح بالعلامة', () => {
  const incoming = [
    { id: 'p_old_confirmed', type: 'expense', scope: 'field', amount: 40, date: '2026-12-20', version: 3 },
    { id: 'p_fresh', type: 'expense', scope: 'field', amount: 10, date: localIsoDate(new Date()), version: 1 },
  ];
  const kept = dropLocallyPurged(incoming as any[]).map((r: any) => r.id);
  assert.deepEqual(kept, ['p_fresh'], `رجع: ${kept}`);
});

// ── ٤) جهازين: المكتب قدّم العلامة والتليفون طبّقها في نفس الدورة ────────
check('علامة المكتب وصلت للتليفون في السحب', () => {
  const payloadWeek = String(first.fieldSweep.weekStart);
  const localBefore = '2026-12-19'; // أسبوع أقدم على التليفون
  assert.equal(isNewerWeek(payloadWeek, localBefore), true, 'التليفون المفروض يعتبرها أحدث');
  const applied = applyOfficeFieldSweep(
    [{ id: 'x1', type: 'expense', scope: 'field', amount: 5, date: '2026-12-21', version: 2, office_received_at: '2026-12-21T00:00:00Z' }] as any[],
    payloadWeek
  );
  assert.deepEqual(applied.purged, ['x1']);
});

console.log(`\n${passed} فحص نجحوا`);
console.log('FIELD_WEEK_SWEEP_OK');
process.exit(0);
