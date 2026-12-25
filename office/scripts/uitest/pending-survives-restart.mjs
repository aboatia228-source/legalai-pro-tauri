/**
 * طابور الاعتماد بيفضل بعد إعادة التشغيل:
 * جهاز بيبعت تعديل بنسخة أقدم → الصف يتسجل `pending_review` → المكتب يتقفل
 * ويفتح تاني على نفس مجلد البيانات → الصف لسه موجود ولسه معلّق، ومحتوياته
 * زي ما هي، ومفيش أي صف اتحوّل «معتمد» تلقائيًا.
 */
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { officeRoot, makeSeed, pairDevice } from './harness.mjs';

const PORT = 4791;
const dir = `/tmp/pending-restart-${Date.now()}`;
fs.mkdirSync(dir, { recursive: true });
const storeFile = path.join(dir, '.office_sync_db.json');
const secretFile = path.join(dir, '.office_ui_secret');

const now = new Date().toISOString();
const old = new Date(Date.now() - 3600_000).toISOString();
const kase = { id: 'k1', caseId: 'k1', title: 'قضية', clientId: 'c1', lawyerId: 'al1', branchId: 'main', court: 'محكمة أ', status: 'active', updatedAt: now };
// سجل قديم متطبع `pending_review` + صف في الطابور: الاتنين بيتحطوا قبل أول إقلاع
// عشان نقيس اللي بيحصل عند التشغيل بالظبط.
const legacyCase = { id: 'k2', caseId: 'k2', title: 'قضية معلّقة', clientId: 'c1', lawyerId: 'al1', branchId: 'main', court: 'محكمة ب', status: 'active', updatedAt: old, approval_status: 'pending_review' };
const seededPending = { entityType: 'case', recordId: 'k2', deviceId: 'mob_old', channel: 'assistant_lawyer', operation: 'upsert', record: { id: 'k2', title: 'قضية معلّقة' }, status: 'pending_review', at: old };

const seedObj = makeSeed({
  role: 'general_manager',
  clients: [{ id: 'c1', clientId: 'c1', name: 'موكل', lawyerId: 'al1', branchId: 'main', status: 'active', updatedAt: now }],
  cases: [kase, legacyCase],
  extraUsers: [
    { uid: 'gm1', email: 'gm1@x', displayName: 'الرئيس', role: 'general_manager', branchId: 'main', disabled: false, deviceIds: [] },
    { uid: 'al1', email: 'al1@x', displayName: 'محامي ١', role: 'assistant_lawyer', branchId: 'main', disabled: false, deviceIds: [] },
  ],
});
seedObj.pendingApprovals = [seededPending];
fs.writeFileSync(storeFile, JSON.stringify(seedObj, null, 2));

const failures = [];
const check = (name, ok, extra = '') => {
  if (!ok) failures.push(name);
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${extra ? ' — ' + extra : ''}`);
};

async function startServer() {
  const child = spawn('node', ['dist/server.cjs'], {
    cwd: officeRoot,
    env: { ...process.env, PORT: String(PORT), LEGALAI_DATA_DIR: dir, LEGALAI_ACCESS_MODE: 'enforce', NODE_ENV: 'production' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let log = '';
  child.stdout.on('data', (d) => { log += d; });
  child.stderr.on('data', (d) => { log += d; });
  for (let i = 0; i < 120; i += 1) {
    try { const r = await fetch(`http://127.0.0.1:${PORT}/api/health`); if (r.ok) break; } catch {}
    await new Promise((r) => setTimeout(r, 250));
  }
  let secret = '';
  for (let i = 0; i < 40; i += 1) {
    if (fs.existsSync(secretFile)) { secret = fs.readFileSync(secretFile, 'utf8').trim(); break; }
    await new Promise((r) => setTimeout(r, 250));
  }
  return { child, base: `http://127.0.0.1:${PORT}`, secret, officeUiSecret: secret, log: () => log };
}
const stop = (child) => new Promise((resolve) => {
  child.once('exit', resolve);
  try { child.kill('SIGKILL'); } catch { resolve(); }
});

let office = await startServer();

// (أ) اللي كان بيحصل عند الإقلاع: الصف يتشال والسجل يتحوّل «معتمد».
const bootStore = JSON.parse(fs.readFileSync(storeFile, 'utf8'));
const bootPending = (bootStore.pendingApprovals || []).filter((p) => p && p.recordId === 'k2');
check('صف الطابور عاش أول إقلاع', bootPending.length === 1 && bootPending[0].status === 'pending_review', `rows=${bootPending.length}`);
check('صف الطابور محتوياته زي ما هي', JSON.stringify(bootPending[0] || {}) === JSON.stringify(seededPending));
const bootLegacy = (bootStore.cases || []).find((c) => c.id === 'k2');
check('السجل المعلّق ما اتحوّلش «معتمد» عند الإقلاع', bootLegacy?.approval_status === 'pending_review', String(bootLegacy?.approval_status));
const H = { 'Content-Type': 'application/json', 'x-legalai-office-ui': office.secret };
const al1 = await pairDevice(office, { uid: 'al1', deviceId: 'mob_al1' });
const al2 = await pairDevice(office, { uid: 'al1', deviceId: 'mob_al2' });
const deviceHeadersFor = (d) => ({ 'Content-Type': 'application/json', 'x-legalai-device-id': d.deviceId, 'x-device-id': d.deviceId, Authorization: `Bearer ${d.token}` });
const deviceHeaders = deviceHeadersFor(al1);

// المكتب بيثبّت نسخته الأول، وبعدها الجهاز بيبعت نسخة أقدم → تعارض
await fetch(`${office.base}/api/sync`, { method: 'POST', headers: H, body: JSON.stringify({ cases: [{ ...kase, title: 'نسخة المكتب', updatedAt: new Date().toISOString() }] }) });
const push = await fetch(`${office.base}/api/sync`, { method: 'POST', headers: deviceHeaders, body: JSON.stringify({ cases: [{ ...kase, title: 'عنوان من الجهاز', updatedAt: old }] }) });
await fetch(`${office.base}/api/sync`, { method: 'POST', headers: deviceHeadersFor(al2), body: JSON.stringify({ cases: [{ ...kase, title: 'عنوان من جهاز تاني', updatedAt: old }] }) });
const pushBody = await push.json().catch(() => ({}));

const reviewsOf = async (base, headers) => {
  const r = await fetch(`${base}/api/sync/reviews`, { headers });
  return (await r.json().catch(() => ({}))).reviews || [];
};
const storeOf = () => JSON.parse(fs.readFileSync(storeFile, 'utf8'));

const before = await reviewsOf(office.base, H);
const reviewBefore = before.find((r) => r.id === 'k1');
check('تعارض الجهاز رجع للجهاز', (pushBody.rejectedReasons || []).some((x) => x.error === 'OFFICE_IS_MASTER'), `status=${push.status} body=${JSON.stringify(pushBody).slice(0, 400)}`);
check('مراجعة معلّقة اتفتحت للسجل', Boolean(reviewBefore), JSON.stringify(reviewBefore?.candidates?.length));

const persistLines = (office.log() || '').split('\n').filter((l) => l.includes('persist'));
check('السيرفر كتب المخزن على القرص', persistLines.every((l) => !l.includes('persist failed')), persistLines.slice(0, 3).join(' | ') || '(مفيش سطر persist)');
const storeBefore = storeOf();
const pendingBefore = (storeBefore.pendingApprovals || []).filter((p) => p && p.status === 'pending_review');
check('الطابور فيه صفوف معلّقة قبل إعادة التشغيل', pendingBefore.length >= 1, `rows=${pendingBefore.length} ids=${pendingBefore.map((p) => p.recordId).join(',')}`);
const caseBefore = (storeBefore.cases || []).find((c) => c.id === 'k2');
check('السجل المعلّق ما اتحوّلش «معتمد» قبل إعادة التشغيل', caseBefore?.approval_status === 'pending_review', String(caseBefore?.approval_status));

await stop(office.child);
office = await startServer();
const after = await reviewsOf(office.base, H);
const reviewAfter = after.find((r) => r.id === 'k1');
check('المراجعة لسه مفتوحة بعد إعادة التشغيل', Boolean(reviewAfter));
const cand = (r) => JSON.stringify((r?.candidates || []).map((c) => ({ deviceId: c.deviceId, title: c.record?.title ?? c.title })));
check('محتوى المراجعة زي ما هو', cand(reviewBefore) === cand(reviewAfter), `before=${cand(reviewBefore)} after=${cand(reviewAfter)}`);

const storeAfter = storeOf();
const pendingAfter = (storeAfter.pendingApprovals || []).filter((p) => p && p.status === 'pending_review');
check('الطابور لسه فيه صفوف معلّقة بعد إعادة التشغيل', pendingAfter.length >= 1, `rows=${pendingAfter.length} ids=${pendingAfter.map((p) => p.recordId).join(',')}`);
check('محتويات الطابور زي ما هي', JSON.stringify(pendingBefore) === JSON.stringify(pendingAfter));
const caseAfter = (storeAfter.cases || []).find((c) => c.id === 'k2');
check('مفيش تحويل تلقائي لـ«معتمد» بعد إعادة التشغيل', caseAfter?.approval_status === 'pending_review', String(caseAfter?.approval_status));

await stop(office.child);
console.log(failures.length === 0 ? 'PENDING_SURVIVES_RESTART_OK' : `PENDING_SURVIVES_RESTART_FAILED ${failures.length}`);
process.exit(failures.length === 0 ? 0 : 1);
