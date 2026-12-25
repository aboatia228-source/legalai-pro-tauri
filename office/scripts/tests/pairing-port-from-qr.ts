/**
 * البورت بييجي من البركود، مش من التطبيق.
 *
 * التليفون بياخد العنوان والبورت من payload الـQR (`legalai-pair-v1`) وبيستخدمهم
 * في كل اتصال بعد كده. الاختبار ده بيشتغل على الكود الحقيقي (`parsePairingQr`)
 * مش على نسخة مزيّفة: بيقرا payload بعنوان وبورت، وبيتأكد إن البورت اللي في
 * الكود هو اللي في العنوان، وإن عنوان من غير بورت بيترفض بكود مسمّى.
 */
// localStorage مزيّف بسيط: الاختبار بيشتغل على الكود الحقيقي للعميل
// (setHubBaseUrl/getHubBaseUrl) مش على نسخة منه.
const store = new Map<string, string>();
(globalThis as any).window = {
  location: { protocol: 'https:', host: 'localhost' },
  localStorage: {
    getItem: (k: string) => (store.has(k) ? store.get(k)! : null),
    setItem: (k: string, v: string) => { store.set(k, String(v)); },
    removeItem: (k: string) => { store.delete(k); },
  },
  addEventListener: () => {},
  removeEventListener: () => {},
  dispatchEvent: () => true,
};
(globalThis as any).localStorage = (globalThis as any).window.localStorage;

import { parsePairingQr, PAIRING_QR_PROTOCOL } from '../../src/lib/pairingQr';
import { getHubBaseUrl, setHubBaseUrl } from '../../src/lib/hubEndpoint';

const now = Date.parse('2026-12-25T20:00:00Z');
const expiresAt = '2026-12-25T21:00:00Z';
const cells: Array<{ what: string; expected: any; actual: any; ok: boolean }> = [];
const cell = (what: string, expected: any, actual: any) =>
  cells.push({ what, expected, actual, ok: JSON.stringify(expected) === JSON.stringify(actual) });

const payload = (over: Record<string, any>) => JSON.stringify({
  proto: PAIRING_QR_PROTOCOL,
  hub: '192.168.1.10:3443',
  lan: '192.168.1.10:3443',
  tailscale: '100.101.102.103:3443',
  code: 'ABC-123',
  expiresAt,
  officeId: 'office_main',
  ...over,
});

// ١) بورت من البركود
const a = parsePairingQr(payload({}), { now });
cell('كود بعنوان وبورت: اتقبل', true, a.ok);
cell('العنوان زي ما هو بالبورت', '192.168.1.10:3443', a.ok ? a.data.hub : '');
cell('المرشح الأول فيه نفس البورت', 'http://192.168.1.10:3443', a.ok ? a.data.candidates[0] : '');

// ٢) بورت تاني في نفس الكود → البورت التاني
const b = parsePairingQr(payload({ hub: '10.0.0.5:5555', lan: '10.0.0.5:5555', tailscale: '100.101.102.103:5555' }), { now });
cell('بورت تاني: اتقبل', true, b.ok);
cell('بورت تاني: المرشح الأول 5555', 'http://10.0.0.5:5555', b.ok ? b.data.candidates[0] : '');

// ٣) عنوان من غير بورت → رفض مسمّى، مش بورت افتراضي
const c = parsePairingQr(payload({ hub: '192.168.1.10', lan: '192.168.1.10', tailscale: '' }), { now });
cell('عنوان بلا بورت: مرفوض', false, c.ok);
cell('عنوان بلا بورت: الكود المسمّى', 'MISSING_PORT', c.ok ? '' : c.error);

// ٤) كل المرشحين بيحملوا نفس البورت اللي في الكود
const d = parsePairingQr(payload({ hubCandidates: ['192.168.1.11:3443', '100.64.0.9:3443'] }), { now });
cell('كل المرشحين بالبورت الصح', ['http://192.168.1.10:3443', 'http://100.101.102.103:3443', 'http://192.168.1.11:3443', 'http://100.64.0.9:3443'], d.ok ? d.data.candidates : []);
cell('مفيش مرشح ببورت تاني', true, d.ok ? d.data.candidates.every((u) => u.endsWith(':3443')) : false);

// ٥) مسار الاتصال المخزَّن: العنوان اللي جاي من البركود هو اللي بيتحفظ وبيتقرا
const chosen = d.ok ? d.data.candidates[0] : '';
setHubBaseUrl(chosen);
cell('العنوان المخزَّن = اللي في البركود', chosen, getHubBaseUrl());
cell('العنوان المخزَّن فيه البورت من البركود', true, getHubBaseUrl().endsWith(':3443'));
setHubBaseUrl('http://192.168.1.10:7777');
cell('تغيير العنوان بيغيّر البورت المخزَّن', 'http://192.168.1.10:7777', getHubBaseUrl());
cell('مفيش رجوع لبورت افتراضي بعد التخزين', false, /:(3000|5050)\b/.test(getHubBaseUrl()));

const failed = cells.filter((x) => !x.ok);
console.log(JSON.stringify({ cells, failed: failed.length, of: cells.length }, null, 2));
if (failed.length) { console.log('PAIRING_PORT_FROM_QR_FAILED'); process.exit(1); }
console.log('PAIRING_PORT_FROM_QR_OK', `${cells.length}/${cells.length}`);
