/**
 * بوابة هوية المكتب النهائية: الصلاحية من السجل، مش من دور اسمه «office».
 *
 * بتقيس رد السيرفر نفسه (مش عناصر شاشة) في أربع حالات، وبتقيس الكود المسلَّم
 * نفسه: ممنوع `uid === 'office'`، وممنوع `role === 'office'` يحكم صلاحية —
 * الاستثناء الوحيد هو رفض ربط تليفون بدور «office» في مسار إصدار رمز الربط.
 *
 * الحالات:
 *  ١) المكتب بيكتب ويقرا ويعتمد بهويته، ومفيش ولا صف مستخدم بدور «office».
 *  ٢) جهاز محامي مربوط ما بيعملش شغل المكتب: بيانات موكّل مرفوضة بالاسم، والاعتماد 403.
 *  ٣) اتصال محلي من غير سر واجهة المكتب ما بياخدش سلطة المكتب: 401 بالكود.
 *  ٤) سجل officeDevice صف حقيقي في المخزن على القرص: معرّفه، نوعه، نسخة مخزنه،
 *     وهاش سره = هاش السر اللي على القرص، وwhoami بيرجّع نفس المعرّف.
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { startOffice, pairDevice, officeRoot } from './harness.mjs';

const cells = [];
const cell = (what, expected, actual) => cells.push({ what, expected, actual, ok: JSON.stringify(expected) === JSON.stringify(actual) });
const now = new Date().toISOString();

// ---- ٠) الكود المسلَّم: مفيش دور «office» بيحكم صلاحية
const shipped = [
  path.join(officeRoot, 'server.ts'),
  ...fs.readdirSync(path.join(officeRoot, 'src'), { recursive: true })
    .map((f) => path.join(officeRoot, 'src', String(f)))
    .filter((f) => fs.statSync(f).isFile() && /\.(ts|tsx)$/.test(f)),
];
const offenders = [];
let pairingRefusal = 0;
for (const file of shipped) {
  const lines = fs.readFileSync(file, 'utf8').split('\n');
  lines.forEach((line, i) => {
    if (line.trim().startsWith('*') || line.trim().startsWith('//')) return;
    if (/uid\s*[!=]==\s*'office'/.test(line)) offenders.push(`${path.basename(file)}:${i + 1} uid`);
    if (/role\s*===\s*'office'/.test(line)) {
      if (path.basename(file) === 'server.ts') pairingRefusal += 1;
      else offenders.push(`${path.basename(file)}:${i + 1} role`);
    }
  });
}
cell('مفيش uid === office في الكود المسلَّم', [], offenders);
cell('role === office استثناء واحد بس (رفض ربط التليفون)', 1, pairingRefusal);

// ---- المكتب: بيكتب/يقرا/يعتمد بهويته
const STORE_KEY_HEX = crypto.randomBytes(32).toString('hex');
const STORE_KEY = Buffer.from(STORE_KEY_HEX, 'hex');
// فك قفل المخزن زي ما هو مكتوب على القرص (aes-256-gcm) — الاختبار بيقرا الملف
// بنفسه عشان يثبت إن السجل صف حقيقي، مش قيمة في الذاكرة.
const readStoreFile = () => {
  const raw = fs.readFileSync(path.join(office.dataDir, '.office_sync_db.json'), 'utf8');
  if (!raw.trimStart().startsWith('{"sealed"')) return JSON.parse(raw);
  const box = JSON.parse(raw);
  const d = crypto.createDecipheriv('aes-256-gcm', STORE_KEY, Buffer.from(box.iv, 'base64'));
  d.setAuthTag(Buffer.from(box.tag, 'base64'));
  return JSON.parse(Buffer.concat([d.update(Buffer.from(box.data, 'base64')), d.final()]).toString('utf8'));
};

const office = await startOffice({
  port: 4788,
  env: { LEGALAI_STORE_KEY: STORE_KEY_HEX },
  clients: [{ id: 'c1', clientId: 'c1', name: 'موكل', lawyerId: 'al1', branchId: 'main', status: 'active', updatedAt: now }],
  cases: [{ id: 'k1', caseId: 'k1', title: 'قضية', clientId: 'c1', lawyerId: 'al1', branchId: 'main', court: 'محكمة أ', status: 'active', updatedAt: now }],
  extraUsers: [{ uid: 'al1', email: 'al1@x', displayName: 'محامي', role: 'assistant_lawyer', branchId: 'main', disabled: false, deviceIds: [] }],
});
const H = { 'Content-Type': 'application/json', 'x-legalai-office-ui': office.officeUiSecret };

const store0 = readStoreFile();
cell('الحالة ١: مفيش مستخدم بدور office في المخزن', 0, (store0.users || []).filter((u) => String(u.role) === 'office').length);

const officeWrite = await fetch(`${office.base}/api/sync`, { method: 'POST', headers: H, body: JSON.stringify({ cases: [{ id: 'k1', caseId: 'k1', title: 'نسخة المكتب', clientId: 'c1', lawyerId: 'al1', branchId: 'main', court: 'محكمة أ', status: 'active', updatedAt: new Date().toISOString() }] }) });
cell('الحالة ١: المكتب بيكتب', 200, officeWrite.status);
const officeRead = await (await fetch(`${office.base}/api/sync`, { headers: H })).json();
cell('الحالة ١: المكتب شايف كل الموكلين', 1, (officeRead.clients || []).length);
cell('الحالة ١: المكتب شايف كل القضايا', 1, (officeRead.cases || []).length);
const who = await fetch(`${office.base}/api/access/whoami`, { headers: H });
const whoBody = await who.json().catch(() => ({}));
cell('الحالة ١: whoami 200', 200, who.status);
cell('الحالة ١: الهوية من السجل مش دور', 'office_main', String(whoBody.deviceId || ''));
cell('الحالة ١: مفيش دور في الرد', null, whoBody.role ?? null);

// ---- الحالة ٢: جهاز محامي ما بيعملش شغل المكتب
const al1 = await pairDevice(office, { uid: 'al1', deviceId: 'mob_al1' });
const DH = { 'Content-Type': 'application/json', 'x-legalai-device-id': al1.deviceId, 'x-device-id': al1.deviceId, Authorization: `Bearer ${al1.token}` };
const deviceClientPush = await fetch(`${office.base}/api/sync`, { method: 'POST', headers: DH, body: JSON.stringify({ clients: [{ id: 'c2', clientId: 'c2', name: 'موكل جديد', lawyerId: 'al1', branchId: 'main', status: 'active', updatedAt: now }] }) });
const deviceClientBody = await deviceClientPush.json().catch(() => ({}));
cell('الحالة ٢: جهاز المحامي ما بيضيفش موكل', true, deviceClientPush.status === 200 && (deviceClientBody.rejected || 0) >= 1);
cell('الحالة ٢: الرفض بالكود المسمّى', true, JSON.stringify(deviceClientBody.rejectedReasons || []).includes('CLIENT_MANAGER_ONLY'));
const deviceDecide = await fetch(`${office.base}/api/sync/reviews/decide`, { method: 'POST', headers: DH, body: JSON.stringify({ collection: 'cases', id: 'k1', decision: 'approve', approveDeviceId: 'mob_al1' }) });
cell('الحالة ٢: جهاز المحامي ما بيعتمدش', 403, deviceDecide.status);
const deviceWho = await (await fetch(`${office.base}/api/access/whoami`, { headers: DH })).json();
cell('الحالة ٢: هوية الجهاز مش هوية المكتب', true, String(deviceWho.deviceId || '') !== 'office_main');

// ---- الحالة ٣: اتصال محلي بلا سر المكتب
const noSecret = await fetch(`${office.base}/api/access/whoami`);
const noSecretBody = await noSecret.json().catch(() => ({}));
cell('الحالة ٣: whoami بلا سر = 401', 401, noSecret.status);
cell('الحالة ٣: الكود المسمّى', 'office_secret_missing', String(noSecretBody.error || ''));
const noSecretWrite = await fetch(`${office.base}/api/sync`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ cases: [] }) });
const noSecretWriteBody = await noSecretWrite.json().catch(() => ({}));
cell('الحالة ٣: الكتابة بلا سر مرفوضة', 401, noSecretWrite.status);
cell('الحالة ٣: كود الكتابة', 'SYNC_AUTH_REQUIRED', String(noSecretWriteBody.error || ''));

// ---- الحالة ٤: السجل صف حقيقي في المخزن على القرص
const record = store0.officeDevice || null;
cell('الحالة ٤: سجل officeDevice موجود في الملف', true, Boolean(record));
cell('الحالة ٤: نوعه office_main', 'office_main', String(record?.kind || ''));
cell('الحالة ٤: له معرّف', true, String(record?.id || '').length > 0);
cell('الحالة ٤: له نسخة مخزن', true, String(record?.storeInstanceId || '').length > 0);
cell('الحالة ٤: له بصمة مفتاح', true, String(record?.keyFingerprint || '').length > 0);
const diskSecret = fs.readFileSync(path.join(office.dataDir, '.office_ui_secret'), 'utf8').trim();
const diskHash = crypto.createHash('sha256').update(`office-secret:${diskSecret}`).digest('hex');
cell('الحالة ٤: هاش السجل = هاش السر على القرص', diskHash, String(record?.secretHash || ''));
cell('الحالة ٤: whoami بيرجّع نفس معرّف السجل', String(record?.id || ''), String(whoBody.deviceId || ''));

try { office.child.kill('SIGKILL'); } catch { /* راح */ }
const failed = cells.filter((c) => !c.ok);
console.log(JSON.stringify({ cells, failed: failed.length, of: cells.length }, null, 2));
if (failed.length) { console.log('OFFICE_IDENTITY_AUTHORITY_FAILED'); process.exit(1); }
console.log('OFFICE_IDENTITY_AUTHORITY_OK', `${cells.length}/${cells.length}`);
