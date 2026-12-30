/**
 * خصم بيتشال من قضية على جهاز → لازم يتشال على كل الأجهزة.
 *
 * ده اللي كان بيقلق: محمد يشيل خصم، الشاشة عنده تقول خصم واحد، وباقي الأجهزة
 * تفضل شايفة خصمين. الاختبار بيمشي على المسار الحقيقي: جهاز بيسحب، بيعدّل،
 * بيبعت، والمكتب والتليفون التاني بيسحبوا بعده.
 *
 * ملاحظة مقاسة: الدفع بنفس رقم النسخة مش بيتطبّق — دي قاعدة مقصودة (نسختين
 * من نفس الإصدار = قرار المدير). التعديل الحقيقي بيرفع الإصدار، فالاختبار
 * بيرفعه زي ما التطبيق بيعمل.
 */
import assert from 'node:assert/strict';
import { makeSeed, startSeededOffice } from '../uitest/harness.mjs';

const kase = {
  id: 'k_opp', no: '9001', client: 'موكل الخصوم', clientId: 'c1', court: 'أسيوط',
  caseType: 'مدني', status: 'متداولة', branchId: 'main', version: 1,
  opponents: [{ name: 'خصم أول' }, { name: 'خصم تاني' }],
};
const seed = makeSeed({
  clients: [{ id: 'c1', name: 'موكل الخصوم', phone: '0100', branchId: 'main' }],
  cases: [kase],
});
const office = await startSeededOffice({ seed, port: 4961, captureLog: true });
const base = office.base;
const ui = { 'Content-Type': 'application/json', 'x-legalai-office-ui': office.officeUiSecret };
// الربط الحقيقي: كود من المكتب، والجهاز بياخد توكنه — التوكن المزروع في
// البذرة مش كفاية لأن المكتب بيتحقق من الربط قبل ما يسلّم أي سجل.
const pairDevice = async (deviceId, name) => {
  const t = await fetch(`${base}/api/access/pairing-token`, {
    method: 'POST', headers: ui, body: JSON.stringify({ role: 'general_manager', branchId: 'main', displayName: 'GM' }),
  }).then((r) => r.json());
  const p = await fetch(`${base}/api/access/pair-device`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ deviceId, code: t.pairing?.code, deviceName: name }),
  }).then((r) => r.json());
  return { 'Content-Type': 'application/json', 'x-legalai-device-id': deviceId, Authorization: `Bearer ${p.deviceToken}` };
};
const HA = await pairDevice('ph_a', 'تليفون أ');
const HB = await pairDevice('ph_b', 'تليفون ب');
const H = (id) => (id === 'ph_a' ? HA : HB);

const pull = async (h) => (await fetch(`${base}/api/sync`, { headers: h }).then((r) => r.json()));
const caseOf = (snap) => (snap.cases || []).find((c) => c.id === 'k_opp');
const names = (c) => (c?.opponents || []).map((o) => o.name);

// ١) الجهازين شايفين خصمين.
const a1 = await pull(H('ph_a'));
const b1 = await pull(H('ph_b'));
assert.deepEqual(names(caseOf(a1)), ['خصم أول', 'خصم تاني'], 'الجهاز أ لازم يبدأ بخصمين');
assert.deepEqual(names(caseOf(b1)), ['خصم أول', 'خصم تاني'], 'الجهاز ب لازم يبدأ بخصمين');
console.log('١ الجهازين شايفين خصمين');

// ٢) الجهاز أ بيشيل خصم وبيبعت بإصدار أعلى (زي التطبيق).
const edited = { ...caseOf(a1), opponents: [{ name: 'خصم أول' }], version: Number(caseOf(a1).version || 1) + 1, updatedAt: Date.now() };
const push = await fetch(`${base}/api/sync`, {
  method: 'POST', headers: H('ph_a'),
  body: JSON.stringify({ updated_at: new Date().toISOString(), cases: [edited] }),
}).then((r) => r.json());
assert.notEqual(push.success, false, `الدفع اترفض: ${JSON.stringify(push).slice(0, 160)}`);
console.log('٢ الجهاز أ شال خصم وبعت');

// ٣) المكتب نفسه بقى شايف خصم واحد.
const hub = await fetch(`${base}/api/sync`, { headers: ui }).then((r) => r.json());
assert.deepEqual(names(caseOf(hub)), ['خصم أول'], 'المكتب لازم يشوف خصم واحد');
console.log('٣ المكتب شايف خصم واحد');

// ٤) التليفون التاني بيسحب: الخصم اتشال عنده كمان.
const b2 = await pull(H('ph_b'));
assert.deepEqual(names(caseOf(b2)), ['خصم أول'], 'التليفون التاني لازم يشوف خصم واحد بعد السحب');
console.log('٤ التليفون التاني بقى شايف خصم واحد');

// ٥) والعكس: خصم اتضاف على التليفون ب يوصل للجهاز أ.
const added = { ...caseOf(b2), opponents: [{ name: 'خصم أول' }, { name: 'خصم تالت' }], version: Number(caseOf(b2).version || 1) + 1, updatedAt: Date.now() };
await fetch(`${base}/api/sync`, { method: 'POST', headers: H('ph_b'), body: JSON.stringify({ updated_at: new Date().toISOString(), cases: [added] }) }).then((r) => r.json());
const a2 = await pull(H('ph_a'));
assert.deepEqual(names(caseOf(a2)), ['خصم أول', 'خصم تالت'], 'الإضافة على التليفون لازم توصل للتليفون التاني');
console.log('٥ الإضافة رجعت وصلت للجهاز التاني');

console.log('OPPONENT_REMOVAL_SYNC_OK');
process.exit(0);
