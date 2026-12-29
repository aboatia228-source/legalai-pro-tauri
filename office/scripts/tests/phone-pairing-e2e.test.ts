/**
 * ربط التليفون من حالته الحقيقية، من أول رمز لحد الشاشة اللي بتقول «مش مربوط».
 *
 * الاختبار بيمشي بنفس كود التليفون (hubPairDevice / hubWhoami / probeHubReachability)
 * على مكتب حقيقي شغال، على حالة المستخدم بالظبط: المكتب هو المدير العام وسجله
 * مش صف في users، والجهاز لسه ما اتربطش.
 */
import assert from 'node:assert/strict';
import { makeSeed, startSeededOffice } from '../uitest/harness.mjs';

const store = new Map<string, string>();
const g = globalThis as any;
const nodeFetch = globalThis.fetch.bind(globalThis);
g.window = g;
g.location = { protocol: 'http:', hostname: 'localhost', origin: 'http://localhost', href: 'http://localhost/' };
g.fetch = nodeFetch;
g.localStorage = {
  getItem: (k: string) => (store.has(k) ? store.get(k)! : null),
  setItem: (k: string, v: string) => store.set(k, String(v)),
  removeItem: (k: string) => store.delete(k),
  key: (i: number) => Array.from(store.keys())[i] ?? null,
  get length() {
    return store.size;
  },
};

// مكتب المدير العام بسجله في هوية المكتب، من غير صفوف مستخدمين.
const seed = makeSeed({ role: 'general_manager' });
seed.users = [];
const office = await startSeededOffice({ seed, port: 4851 });
const ui = { 'Content-Type': 'application/json', 'x-legalai-office-ui': office.officeUiSecret };

try {
  store.set('legalai_hub_url', office.base);
  store.set('legalai_device_id', 'ph_gm_e2e');
  // نفس توجيه النداءات اللي التطبيق بيركّبه: مسار /api/... بيروح لعنوان المكتب.
  const { installHubFetchRewrite } = await import('../../src/lib/hubEndpoint.ts');
  installHubFetchRewrite();

  const { hubPairDevice, hubWhoami, describeAccessError } = await import('../../src/auth/hubClient.ts');
  const { probeHubReachability } = await import('../../src/lib/hubReachability.ts');

  // 1) الجهاز قبل الربط: whoami بيقول مش مربوط، والوصول ليه 401.
  const before = await hubWhoami();
  assert.equal(before.authenticated, false, 'قبل الربط: مش مصادق');
  const unauth = await fetch(`${office.base}/api/access/whoami`, { headers: { 'x-legalai-device-id': 'ph_gm_e2e' } });
  assert.equal(unauth.status, 401, 'قبل الربط المكتب بيرد 401 على whoami');
  assert.match(describeAccessError(401, null), /غير مربوط/, 'ونفس الجملة اللي في الشاشة');

  // 2) المكتب يصدر رمز ربط لدور المدير العام (زي ما بيحصل من شاشة المكتب).
  const t = await fetch(`${office.base}/api/access/pairing-token`, {
    method: 'POST',
    headers: ui,
    body: JSON.stringify({ role: 'general_manager', branchId: 'main', displayName: 'المدير العام' }),
  });
  const tb = await t.json().catch(() => ({}));
  assert.equal(t.status, 200, `إصدار الرمز لازم ينجح (${t.status} ${JSON.stringify(tb).slice(0, 120)})`);
  const code = String(tb.pairing?.code || '');
  assert.ok(code, 'الرمز موجود');

  // 3) التليفون يمسح الرمز: نفس دالة التطبيق، مش نداء HTTP مكتوب في الاختبار.
  const paired = await hubPairDevice({ hubUrl: office.base, code, deviceName: 'تليفون المدير' });
  assert.equal(paired.ok, true, `الربط لازم ينجح من التليفون (${paired.status} ${paired.message})`);
  assert.ok(paired.deviceToken, 'التوكن اتحفظ على الجهاز');
  assert.equal(paired.profile?.role, 'general_manager', `الدور مدير عام (${paired.profile?.role})`);
  assert.ok(
    Array.from(store.keys()).some((k) => k.startsWith('legalai_device_token') || k.startsWith('legalai_auth_token')),
    'التوكن محفوظ في مخزن الجهاز'
  );

  // 4) بعد الربط: الشاشة ما تقولش «مش مربوط» — whoami بيعدّي.
  const after = await hubWhoami();
  assert.equal(after.available, true, 'المكتب متاح بعد الربط');
  assert.equal(after.authenticated, true, 'الجهاز مصادق بعد الربط');
  assert.equal(after.revoked, false, 'مش ملغي');
  assert.equal(after.disabled, false, 'مش موقوف');
  assert.equal(after.profile?.role, 'general_manager', 'الدور من المكتب: مدير عام');

  // 5) فحص الاتصال في شاشة الربط بيقول متاح، مش الرسالة الحمرا.
  const reach = await probeHubReachability();
  assert.equal(reach.ok, true, `فحص الاتصال لازم ينجح (${reach.reason})`);
  assert.equal(reach.reason, 'المكتب متاح', 'السبب: المكتب متاح');

  // 6) والمزامنة بتشتغل بالتوكن اللي التليفون خده.
  const token = String(paired.deviceToken);
  const sync = await fetch(`${office.base}/api/sync`, {
    headers: { 'Content-Type': 'application/json', 'x-legalai-device-id': 'ph_gm_e2e', Authorization: `Bearer ${token}` },
  });
  assert.equal(sync.status, 200, 'المزامنة 200');

  console.log('phone pairing e2e: 6/6 ok — رمز من المكتب، ربط من التليفون، whoami مصادق، فحص الاتصال متاح، مزامنة 200');
} finally {
  office.stop();
}
