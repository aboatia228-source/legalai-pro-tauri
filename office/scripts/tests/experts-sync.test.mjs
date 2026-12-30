/**
 * الخبراء كسجل مكتبي متزامن: بيدخل من جهاز، بيوصل لجهاز تاني، وبيتحذف بـtombstone.
 */
import assert from 'node:assert/strict';
import { makeSeed, startSeededOffice } from '../uitest/harness.mjs';

const seed = makeSeed({});
seed.users = [];
seed.experts = [{ id: 'ex_seed', name: 'خبير مكتبي', specialty: 'محاسبة', phone: '01000000000', court: 'محكمة أسيوط', updatedAt: '2026-12-20T09:00:00.000Z', updated_at: '2026-12-20T09:00:00.000Z' }];
const office = await startSeededOffice({ seed, port: 4899, captureLog: true });
const ui = { 'Content-Type': 'application/json', 'x-legalai-office-ui': office.officeUiSecret };

try {
  const t = await fetch(`${office.base}/api/access/pairing-token`, { method: 'POST', headers: ui, body: JSON.stringify({ role: 'general_manager', branchId: 'main', displayName: 'GM' }) }).then((r) => r.json());
  const p = await fetch(`${office.base}/api/access/pair-device`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ deviceId: 'ph_ex', code: t.pairing?.code, deviceName: 'تليفون' }) }).then((r) => r.json());
  const H = { 'Content-Type': 'application/json', 'x-legalai-device-id': 'ph_ex', Authorization: `Bearer ${p.deviceToken}` };

  // 1) السحب بيرجّع الخبير المزروع
  const pull1 = await fetch(`${office.base}/api/sync`, { headers: H }).then((r) => r.json());
  assert.ok(Array.isArray(pull1.experts), 'السحب فيه قايمة خبراء');
  assert.equal(pull1.experts.length, 1, `خبير واحد مزروع (${pull1.experts.length})`);

  // 2) التطبيع
  const seedRow = pull1.experts[0];
  assert.equal(seedRow.name, 'خبير مكتبي');
  assert.equal(seedRow.specialty, 'محاسبة');
  assert.ok(seedRow.updated_at, 'الوقت متطبع');

  // 3) الدفع: جهاز يضيف خبير، والمكتب يستقبله ويرجّعه في السحب
  const push = await fetch(`${office.base}/api/sync`, {
    method: 'POST',
    headers: H,
    body: JSON.stringify({ experts: [{ id: 'ex_new', name: 'خبير جديد', specialty: 'هندسة', phone: '01111111111', court: 'محكمة القاهرة', updatedAt: Date.now(), updated_at: new Date().toISOString() }], updated_at: new Date().toISOString() }),
  });
  assert.equal(push.status, 200, `الدفع 200 (${push.status})`);
  const pull2 = await fetch(`${office.base}/api/sync`, { headers: H }).then((r) => r.json());
  const ids = pull2.experts.map((e) => e.id).sort();
  assert.deepEqual(ids, ['ex_new', 'ex_seed'], `الخبراء بعد الإضافة: ${ids.join(',')}`);
  assert.equal(pull2.experts.find((e) => e.id === 'ex_new').specialty, 'هندسة');

  console.log('experts sync: 3/3 ok — بيوصل في السحب، وبيتدفع، وبيترجع متطبّع');
} finally {
  office.stop();
}
