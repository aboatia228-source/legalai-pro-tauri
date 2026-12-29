/**
 * السحبة الجزئية في /api/sync: بتبعت اللي اتغير بس، واللي مالوش وقت خالص بيتبعت دايمًا.
 *
 * العيب اللي الاختبار ده بيقفله: المكتب كان بيطبّع السجلات الأول (والتطبيع
 * بيملا وقت مفقود بـ Date.now()) وبعدين يفلتر بـ since — فكل سجل قديم بلا
 * وقت كان يبان جديد في كل طلب، والسحبة الجزئية ترجّع اللقطة الكاملة (٥٧٩ ك.ب)
 * كل دورة. التليفون على التيلنت كان بياخد ١٥ ثانية في سحب مافيهوش جديد.
 */
import assert from 'node:assert/strict';
import http from 'node:http';
import { makeSeed, startSeededOffice } from '../uitest/harness.mjs';

const OLD = '2026-12-20T09:00:00.000Z';
const CHANGED = '2026-12-29T18:00:00.000Z';
const CURSOR = '2026-12-28T00:00:00.000Z';

const clients = Array.from({ length: 40 }, (_, i) => ({
  id: `cl_${i}`, clientId: `cl_${i}`, name: `عميل ${i}`, phone: `0100000${String(i).padStart(4, '0')}`,
  address: 'أسيوط', updatedAt: OLD, updated_at: OLD, createdAt: OLD, created_at: OLD,
}));
const cases = Array.from({ length: 60 }, (_, i) => ({
  id: `cs_${i}`, caseId: `cs_${i}`, caseNumber: `2026/${100 + i}`, clientId: `cl_${i % 40}`,
  court: 'محكمة أسيوط', subject: `قضية ${i}`, status: 'متداولة',
  updatedAt: OLD, updated_at: OLD, createdAt: OLD, created_at: OLD,
}));
// قضية اتغيرت بعد المؤشر: هي الوحيدة اللي لازم توصل في السحبة الجزئية.
cases[7].updatedAt = CHANGED;
cases[7].updated_at = CHANGED;
// وقضية قديمة بلا أي وقت مخزّن: لازم تتبعت برضه، ما يضيعش سجل أبدًا.
delete cases[9].updatedAt;
delete cases[9].updated_at;
delete cases[9].createdAt;
delete cases[9].created_at;

const seed = makeSeed({ clients, cases });
seed.users = [];
const office = await startSeededOffice({ seed, port: 4857 });
const ui = { 'Content-Type': 'application/json', 'x-legalai-office-ui': office.officeUiSecret };

try {
  const t = await fetch(`${office.base}/api/access/pairing-token`, {
    method: 'POST', headers: ui, body: JSON.stringify({ role: 'general_manager', branchId: 'main', displayName: 'المدير العام' }),
  }).then((r) => r.json());
  const p = await fetch(`${office.base}/api/access/pair-device`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ deviceId: 'ph_delta', code: t.pairing?.code, deviceName: 'تليفون' }),
  }).then((r) => r.json());
  const H = { 'Content-Type': 'application/json', 'x-legalai-device-id': 'ph_delta', Authorization: `Bearer ${p.deviceToken}` };

  // 1) السحبة الكاملة: كل السجلات.
  const full = await fetch(`${office.base}/api/sync`, { headers: H }).then((r) => r.json());
  assert.equal((full.cases || []).length, 60, 'السحبة الكاملة فيها ٦٠ قضية');
  assert.equal((full.clients || []).length, 40, 'والسحبة الكاملة فيها ٤٠ عميل');

  // 2) السحبة الجزئية: القضية اللي اتغيرت + اللي بلا وقت، ومفيش عميل واحد.
  const delta = await fetch(`${office.base}/api/sync?since=${encodeURIComponent(CURSOR)}`, { headers: H }).then((r) => r.json());
  const caseIds = (delta.cases || []).map((c) => c.id).sort();
  assert.deepEqual(caseIds, ['cs_7', 'cs_9'], `السحبة الجزئية فيها المتغير والبلا وقت بس (${caseIds.join(',')})`);
  assert.equal((delta.clients || []).length, 0, 'مفيش عميل قديم في السحبة الجزئية');

  // 3) والحجم بقى صغير فعلاً، مش نفس اللقطة.
  const fullBytes = Buffer.byteLength(JSON.stringify(full));
  const deltaBytes = Buffer.byteLength(JSON.stringify(delta));
  assert.ok(deltaBytes * 10 < fullBytes, `السحبة الجزئية أصغر من عُشر اللقطة (${deltaBytes} من ${fullBytes})`);

  // 4) الضغط: نفس الرد على السلك أقل من نص الحجم بكتير.
  const raw = (path, acceptGzip) =>
    new Promise((resolve, reject) => {
      const u = new URL(`${office.base}${path}`);
      const req = http.request(
        { hostname: u.hostname, port: u.port, path: u.pathname + u.search, method: 'GET', headers: { ...H, ...(acceptGzip ? { 'Accept-Encoding': 'gzip' } : {}) } },
        (res) => {
          let bytes = 0;
          res.on('data', (d) => (bytes += d.length));
          res.on('end', () => resolve({ status: res.statusCode, encoding: String(res.headers['content-encoding'] || ''), bytes }));
        }
      );
      req.on('error', reject);
      req.end();
    });
  const plain = await raw('/api/sync', false);
  const zipped = await raw('/api/sync', true);
  assert.equal(zipped.encoding, 'gzip', 'الرد بيتضغط لما الجهاز يقبل gzip');
  assert.ok(zipped.bytes * 3 < plain.bytes, `المضغوط أقل من ثلث الحجم (${zipped.bytes} من ${plain.bytes})`);

  console.log(
    `sync delta: 4/4 ok — كامل ${fullBytes}B، جزئي ${deltaBytes}B، ` +
      `على السلك ${plain.bytes}B بلا ضغط و${zipped.bytes}B بضغط`
  );
} finally {
  office.stop();
}
