/**
 * استعادة نسخة من مكتب تاني: مرفوضة بالكود المسمّى، والمسار الصريح شغال.
 *
 * المستخدم عنده نسخ قديمة كتير. لو الاستعادة بترفض أي نسخة بمعرّف مكتب
 * مختلف من غير طريق واضح، هيقفل عليه. اللي بيتقاس:
 *  ١) نسخة مكتب تاني من غير تأكيد → 409 BACKUP_FROM_ANOTHER_OFFICE برسالة
 *     وفيها معرّف النسخة ومعرّف المكتب الحالي، والمخزن ما اتغيّرش.
 *  ٢) تأكيد غلط → 400 RESTORE_CONFIRM_MISMATCH، ومفيش كتابة.
 *  ٣) تأكيد بمعرّف النسخة بالحرف → 200، البيانات رجعت، وهوية الجهاز فضلت
 *     هي هي (المكتب ما بيغيّرش معرّفه لأن حد استرجع نسخة قديمة).
 *  ٤) بعد الاستعادة المكتب لسه بيكتب بهويته (whoami 200 + دفع 200).
 *  ٥) نسخة بنفس معرّف المكتب → استعادة عادية من غير أي تأكيد.
 */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { startOffice } from './harness.mjs';

const PORT = 4783;
const now = new Date().toISOString();
const cells = [];
const cell = (what, expected, actual) => cells.push({ what, expected, actual, ok: JSON.stringify(expected) === JSON.stringify(actual) });
const kase = (id, title) => ({ id, caseId: id, title, clientId: 'c1', lawyerId: 'al1', branchId: 'main', court: 'محكمة أ', status: 'active', updatedAt: now });

const office = await startOffice({
  port: PORT,
  clients: [{ id: 'c1', clientId: 'c1', name: 'موكل', lawyerId: 'al1', branchId: 'main', status: 'active', updatedAt: now }],
  cases: [kase('k_own', 'قضية المكتب')],
  extraUsers: [{ uid: 'al1', email: 'al1@x', displayName: 'محامي', role: 'assistant_lawyer', branchId: 'main', disabled: false, deviceIds: [] }],
  // مفتاح جهاز: النسخة السريعة ما بتتكتبش مكشوفة، و«ما قبل الاستعادة» محتاجاه.
  env: { LEGALAI_STORE_KEY: crypto.randomBytes(32).toString('hex') },
});
const H = { 'Content-Type': 'application/json', 'x-legalai-office-ui': office.officeUiSecret };
// المخزن مقفول بمفتاح في التشغيل ده، فبنقرا الحالة من الـAPI مش من الملف.
const readSnapshot = async () => {
  const r = await fetch(`${office.base}/api/sync`, { headers: { 'x-legalai-office-ui': office.officeUiSecret } });
  return r.json();
};
const health = await (await fetch(`${office.base}/api/health`, { headers: { 'x-legalai-office-ui': office.officeUiSecret } })).json();
const readStore = () => ({ officeDevice: { storeInstanceId: String(health?.officeIdentity?.storeInstanceId || '') }, officeId: String(health?.officeIdentity?.storeInstanceId || '') });
const backupDir = path.join(office.dataDir, '.office_sync_backups');
fs.mkdirSync(backupDir, { recursive: true });

const store0 = await readSnapshot();
const CUR = String(health?.officeIdentity?.storeInstanceId || '');
const identity0 = { id: 'office_main', storeInstanceId: CUR };
cell('المكتب الحالي عنده معرّف في السجل', true, CUR.length > 0);

const writeBackup = (name, instance, cases) => {
  const body = {
    version: 'legalai-mesh-backup-v1',
    backupType: 'full',
    label: 'test',
    createdAt: now,
    data: {
      ...store0,
      officeId: instance,
      officeDevice: { ...identity0, storeInstanceId: instance },
      cases,
      clients: store0.clients,
    },
  };
  fs.writeFileSync(path.join(backupDir, name), JSON.stringify(body), { mode: 0o600 });
  return name;
};

// ---- ١) نسخة مكتب تاني بلا تأكيد
const foreign = writeBackup('backup_2026-01-01T00-00-00-000Z_foreign.json', 'office_other123', [kase('k_foreign', 'قضية مكتب تاني')]);
const r1 = await fetch(`${office.base}/api/mesh/backups/${foreign}/restore`, { method: 'POST', headers: H, body: JSON.stringify({}) });
const b1 = await r1.json().catch(() => ({}));
cell('نسخة مكتب تاني: 409', 409, r1.status);
cell('نسخة مكتب تاني: الكود المسمّى', 'BACKUP_FROM_ANOTHER_OFFICE', String(b1.error || ''));
cell('نسخة مكتب تاني: معرّف النسخة في الرد', 'office_other123', String(b1.backupInstanceId || ''));
cell('نسخة مكتب تاني: معرّف المكتب الحالي في الرد', CUR, String(b1.currentInstanceId || ''));
cell('نسخة مكتب تاني: الرد بيقول الطريق اللي بعده', true, String(b1.hint || '').includes('office_other123'));
const after1 = await readSnapshot();
cell('نسخة مكتب تاني: المخزن ما اتغيّرش', true, (after1.cases || []).some((c) => String(c.id) === 'k_own') && !(after1.cases || []).some((c) => String(c.id) === 'k_foreign'));
cell('نسخة مكتب تاني: الهوية ما اتغيّرتش', CUR, String((await (await fetch(`${office.base}/api/health`, { headers: { 'x-legalai-office-ui': office.officeUiSecret } })).json())?.officeIdentity?.storeInstanceId || ''));

// ---- ٢) تأكيد غلط
const r2 = await fetch(`${office.base}/api/mesh/backups/${foreign}/restore`, { method: 'POST', headers: H, body: JSON.stringify({ adoptIdentity: true, confirm: 'office_wrong' }) });
const b2 = await r2.json().catch(() => ({}));
cell('تأكيد غلط: 400', 400, r2.status);
cell('تأكيد غلط: الكود المسمّى', 'RESTORE_CONFIRM_MISMATCH', String(b2.error || ''));
const after2 = await readSnapshot();
cell('تأكيد غلط: مفيش صف من النسخة اتكتب', false, (after2.cases || []).some((c) => String(c.id) === 'k_foreign'));

// ---- ٣) تأكيد بمعرّف النسخة بالحرف
const r3 = await fetch(`${office.base}/api/mesh/backups/${foreign}/restore`, { method: 'POST', headers: H, body: JSON.stringify({ adoptIdentity: true, confirm: 'office_other123' }) });
const b3 = await r3.json().catch(() => ({}));
cell('تأكيد صحيح: 200', 200, r3.status);
if (r3.status !== 200) console.log('R3BODY', JSON.stringify(b3).slice(0, 400));
cell('تأكيد صحيح: البيانات رجعت', true, Boolean(b3.success));
const after3 = await readSnapshot();
cell('تأكيد صحيح: صف النسخة موجود', true, (after3.cases || []).some((c) => String(c.id) === 'k_foreign'));
const health3 = await (await fetch(`${office.base}/api/health`, { headers: { 'x-legalai-office-ui': office.officeUiSecret } })).json();
cell('تأكيد صحيح: هوية الجهاز فضلت هي هي', CUR, String(health3?.officeIdentity?.storeInstanceId || ''));
cell('تأكيد صحيح: الرد قال إن الهوية اتحفظت', true, b3.identityKept === true);

// ---- ٤) المكتب لسه بيكتب بهويته
const who = await fetch(`${office.base}/api/access/whoami`, { headers: { 'x-legalai-office-ui': office.officeUiSecret } });
const whoBody = await who.json().catch(() => ({}));
cell('بعد الاستعادة: whoami 200', 200, who.status);
cell('بعد الاستعادة: نفس معرّف الجهاز', 'office_main', String(whoBody.deviceId || ''));
const w = await fetch(`${office.base}/api/sync`, { method: 'POST', headers: H, body: JSON.stringify({ cases: [kase('k_after', 'بعد الاستعادة')] }) });
cell('بعد الاستعادة: المكتب بيكتب', 200, w.status);

// ---- ٥) نسخة بنفس معرّف المكتب
const same = writeBackup('backup_2026-01-02T00-00-00-000Z_same.json', CUR, [kase('k_same', 'نسخة نفس المكتب')]);
const r5 = await fetch(`${office.base}/api/mesh/backups/${same}/restore`, { method: 'POST', headers: H, body: JSON.stringify({}) });
cell('نفس المكتب: استعادة عادية 200', 200, r5.status);
if (r5.status !== 200) console.log('R5BODY', JSON.stringify(await r5.clone().json().catch(() => ({}))).slice(0, 400));
cell('نفس المكتب: مفيش تأكيد مطلوب', true, ((await readSnapshot()).cases || []).some((c) => String(c.id) === 'k_same'));

try { office.child.kill('SIGKILL'); } catch { /* راح */ }
const failed = cells.filter((c) => !c.ok);
console.log(JSON.stringify({ cells, failed: failed.length, of: cells.length }, null, 2));
if (failed.length) { console.log('BACKUP_IDENTITY_CONFLICT_FAILED'); process.exit(1); }
console.log('BACKUP_IDENTITY_CONFLICT_OK', `${cells.length}/${cells.length}`);
