/**
 * ربط تليفون بحساب مدير عام على مكتب سجله مش في قائمة المستخدمين.
 *
 * العيب اللي الاختبار ده بيقفله: المكتب نفسه هو المدير العام، وسجله في هوية
 * المكتب (office_main) مش صف في users. أي محاولة إصدار رمز ربط لحساب مدير عام
 * على مكتب زيّ ده كانت ترجع USER_NOT_FOUND، فالربط يفشل للمدير العام تحديدًا
 * بينما المحامي المساعد (اللي بيتضاف كصف أول) بيمشي عادي.
 */
import assert from 'node:assert/strict';
import { makeSeed, startSeededOffice, pairDevice } from '../uitest/harness.mjs';

// مكتب بلا صفوف مستخدمين: هوية المكتب بس.
const seed = makeSeed({ role: 'general_manager' });
seed.users = [];
const office = await startSeededOffice({ seed, port: 4849 });
const secret = office.officeUiSecret;
const ui = { 'Content-Type': 'application/json', 'x-legalai-office-ui': secret };

try {
  // 1) إصدار رمز ربط لدور المدير العام من غير صف مستخدم: لازم ينجح.
  const t = await fetch(`${office.base}/api/access/pairing-token`, {
    method: 'POST',
    headers: ui,
    body: JSON.stringify({ role: 'general_manager', branchId: 'main', displayName: 'المدير العام' }),
  });
  const tb = await t.json().catch(() => ({}));
  assert.equal(t.status, 200, `إصدار رمز المدير العام لازم ينجح (${t.status} ${JSON.stringify(tb).slice(0, 120)})`);
  assert.ok(tb.pairing?.code, 'الرمز لازم يكون موجود');

  // 2) الربط نفسه: الجهاز ياخد توكن بدور المدير العام.
  const p = await fetch(`${office.base}/api/access/pair-device`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ deviceId: 'ph_gm', code: tb.pairing.code, deviceName: 'تليفون المدير' }),
  });
  const pb = await p.json().catch(() => ({}));
  assert.equal(p.status, 200, `الربط لازم ينجح (${p.status} ${JSON.stringify(pb).slice(0, 120)})`);
  const token = String(pb.deviceToken || '');
  assert.ok(token, 'توكن الجهاز لازم يرجع');

  const headers = { 'Content-Type': 'application/json', 'x-legalai-device-id': 'ph_gm', 'x-device-id': 'ph_gm', Authorization: `Bearer ${token}` };

  // 3) الجهاز المربوط يشتغل: whoami + المزامنة.
  const who = await fetch(`${office.base}/api/access/whoami`, { headers });
  const whoBody = await who.json().catch(() => ({}));
  assert.equal(who.status, 200, 'whoami للجهاز المربوط لازم يرد 200');
  assert.equal(String(whoBody.role || ''), 'general_manager', 'الدور لازم يكون مدير عام');

  const sync = await fetch(`${office.base}/api/sync`, { headers });
  assert.equal(sync.status, 200, 'المزامنة للجهاز المربوط لازم ترد 200');

  // 4) ربط تاني لنفس الدور: ما يعملش صف مدير عام تاني.
  const t2 = await fetch(`${office.base}/api/access/pairing-token`, {
    method: 'POST', headers: ui, body: JSON.stringify({ role: 'general_manager', branchId: 'main', displayName: 'المدير العام' }),
  });
  const tb2 = await t2.json().catch(() => ({}));
  await fetch(`${office.base}/api/access/pair-device`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ deviceId: 'ph_gm2', code: tb2.pairing?.code, deviceName: 'تليفون تاني' }),
  });
  const users = await fetch(`${office.base}/api/access/users`, { headers: ui }).then((r) => r.json()).catch(() => ({}));
  const gmRows = (Array.isArray(users.users) ? users.users : []).filter((u) => String(u.role || '') === 'general_manager');
  assert.equal(gmRows.length, 1, `صف مدير عام واحد بس (لقيت ${gmRows.length})`);

  console.log('gm pairing: 4/4 ok — مدير عام من غير صف مستخدم يربط ويشتغل، وما بيتكررش');
} finally {
  office.stop();
  process.exit(0);
}
