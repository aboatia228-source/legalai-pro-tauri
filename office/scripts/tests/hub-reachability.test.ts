/**
 * فحص وصول التليفون للمكتب: لازم يقبل المكتب الحقيقي، ويقول سبب مختلف لكل حالة.
 *
 * العيب اللي الاختبار ده بيقفله: الفحص كان بيطلب `app: 'legalai-hub'` من الرد
 * العام على /api/health، والهب بيرد على أي حد بـ {ok:true} وبس (عقد الهوية
 * بيتقرا بسر واجهة المكتب اللي التليفون مش معاه). فالفحص كان بيفشل على كل
 * تليفون ويقول «العنوان يرد بحاجة مش برنامج المكتب» وهو بيقول للمكتب نفسه.
 */
import assert from 'node:assert/strict';

const g = globalThis as any;
const store = new Map<string, string>();
g.window = g;
g.localStorage = {
  getItem: (k: string) => (store.has(k) ? store.get(k)! : null),
  setItem: (k: string, v: string) => store.set(k, String(v)),
  removeItem: (k: string) => store.delete(k),
};
store.set('legalai_hub_url', 'http://100.125.34.58:3000');
store.set('legalai_device_token', 'tok-123');
store.set('legalai_device_id', 'ph_gm');

type Reply = { status: number; body?: any; html?: string };
let healthReply: Reply = { status: 200, body: { ok: true } };
let whoamiReply: Reply = { status: 200, body: { success: true, authenticated: true, kind: 'device', uid: 'u_gm', deviceId: 'ph_gm' } };

g.fetch = async (url: string) => {
  const reply = String(url).includes('/api/access/whoami') ? whoamiReply : healthReply;
  return {
    ok: reply.status >= 200 && reply.status < 300,
    status: reply.status,
    json: async () => {
      if (reply.html !== undefined) throw new Error('not json');
      return reply.body;
    },
    text: async () => (reply.html !== undefined ? reply.html : JSON.stringify(reply.body)),
  } as any;
};

const { probeHubReachability } = await import('../../src/lib/hubReachability.ts');

// 1) المكتب الحقيقي: {ok:true} + whoami بهوية جهاز ⇒ متاح.
healthReply = { status: 200, body: { ok: true } };
whoamiReply = { status: 200, body: { success: true, authenticated: true, kind: 'device', uid: 'u_gm', deviceId: 'ph_gm' } };
let report = await probeHubReachability();
assert.equal(report.ok, true, `المكتب الحقيقي لازم يبقى متاح (${report.reason})`);
assert.equal(report.reason, 'المكتب متاح', 'سبب واضح للمكتب المتاح');

// 2) الرد العام سليم والتوكن مرفوض ⇒ مش «العنوان غلط»، الرسالة تقول التوكن.
whoamiReply = { status: 401, body: { success: false, error: 'SYNC_AUTH_REQUIRED' } };
report = await probeHubReachability();
assert.equal(report.ok, false, 'رفض التوكن مش متاح');
assert.match(report.reason, /رفض توكن الجهاز/, `السبب لازم يذكر التوكن: ${report.reason}`);

// 3) مفيش توكن على الجهاز ⇒ المكتب متاح والجهاز لسه ما اتربطش.
store.delete('legalai_device_token');
report = await probeHubReachability();
assert.equal(report.ok, true, 'المكتب متاح حتى قبل الربط');
assert.match(report.reason, /لسه ما اتربطش/, `السبب يقول إن الجهاز مش مربوط: ${report.reason}`);
store.set('legalai_device_token', 'tok-123');

// 4) برنامج تاني على نفس العنوان (JSON من غير ok) ⇒ رسالة مختلفة.
healthReply = { status: 200, body: { hello: 'world' } };
report = await probeHubReachability();
assert.equal(report.ok, false, 'برنامج تاني مش متاح');
assert.match(report.reason, /برنامج تاني/, `السبب يفرّق البرنامج التاني: ${report.reason}`);

// 5) صفحة HTML ⇒ رسالة مختلفة تالتة.
healthReply = { status: 200, html: '<html><body>router</body></html>' };
report = await probeHubReachability();
assert.equal(report.ok, false, 'صفحة HTML مش مكتب');
assert.match(report.reason, /صفحة مش برنامج المكتب/, `السبب يفرّق الصفحة: ${report.reason}`);

// 6) 403 ⇒ رسالة الرفض، مش «برنامج تاني».
healthReply = { status: 403, body: { success: false, error: 'PAIRING_DISABLED' } };
report = await probeHubReachability();
assert.match(report.reason, /رفض الربط/, `السبب يقول الرفض: ${report.reason}`);

console.log('hub reachability: 6/6 ok — المكتب الحقيقي بيتقبل، وكل حالة ليها سبب مختلف');
