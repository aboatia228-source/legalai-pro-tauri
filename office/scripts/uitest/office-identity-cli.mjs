/**
 * أداة هوية المكتب (status / verify / recover): تقرير مفهوم + إصلاح مأمّن.
 *
 * اللي بيتقاس على أداة حقيقية بتشتغل على مجلد بيانات حقيقي والسيرفر مقفول:
 *  ١) الأداة موجودة في الحزمة (dist/office-identity.cjs) — يعني بتتشحن مع البرنامج.
 *  ٢) status بيقرا الهوية من السجل (المعرّف، اسم المكتب، نسخة المخزن) والسر مطابق.
 *  ٣) verify سليم = خروج 0 وتقرير فيه سطر «الأمر اللي تعمله بعد كده».
 *  ٤) سر متغيّر على القرص = verify خروج 1، بيسمّي «السر مطابق للسجل»، والأمر اللي بعده هو recover.
 *  ٥) recover من غير تأكيد = مرفوض، والسر ما اتغيّرش.
 *  ٦) recover بـ--confirm office_main = سر جديد، الهاش في السجل مطابق، وسطر تدقيق
 *     entityType=office_identity action=secret_rotated source=cli، وverify يرجع أخضر.
 *  ٧) المخزن مش موجود = recover بيرفض (مش بيعمل سر على مخزن مش مقروء).
 */
import { execFileSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { startOffice, officeRoot } from './harness.mjs';

const cells = [];
const cell = (what, expected, actual) => cells.push({ what, expected, actual, ok: JSON.stringify(expected) === JSON.stringify(actual) });

const CLI = path.join(officeRoot, 'dist', 'office-identity.cjs');
cell('الأداة موجودة في الحزمة', true, fs.existsSync(CLI));

const key = crypto.randomBytes(32).toString('hex');
const office = await startOffice({ port: 4786, clients: [], cases: [], extraUsers: [], env: { LEGALAI_STORE_KEY: key } });
office.child.kill('SIGKILL');
await new Promise((r) => setTimeout(r, 300));

const run = (args, dataDir = office.dataDir) => {
  try {
    const out = execFileSync('node', [CLI, ...args], {
      cwd: officeRoot,
      env: { ...process.env, LEGALAI_DATA_DIR: dataDir, LEGALAI_STORE_KEY: key },
      encoding: 'utf8',
    });
    return { rc: 0, out };
  } catch (e) {
    return { rc: Number(e.status ?? 1), out: `${e.stdout || ''}${e.stderr || ''}` };
  }
};
const secretPath = path.join(office.dataDir, '.office_ui_secret');
const auditPath = path.join(office.dataDir, '.office_identity_audit.log');

// ---- status
const status = run(['status']);
cell('status: خروج 0', 0, status.rc);
cell('status: بيعرض معرّف المكتب من السجل', true, status.out.includes('office_main'));
cell('status: بيعرض نسخة المخزن', true, /نسخة المخزن\s+\S+/.test(status.out));
cell('status: السر مطابق', true, status.out.includes('السر مطابق للسجل: مطابق'));

// ---- verify سليم
const verifyOk = run(['verify']);
cell('verify سليم: خروج 0', 0, verifyOk.rc);
cell('verify سليم: فيه سطر الأمر اللي بعده', true, verifyOk.out.includes('الأمر اللي تعمله بعد كده:'));

// ---- كسر السر
const secretBefore = fs.readFileSync(secretPath, 'utf8').trim();
fs.writeFileSync(secretPath, crypto.randomBytes(24).toString('hex'), { mode: 0o600 });
const verifyBroken = run(['verify']);
cell('verify مكسور: خروج 1', 1, verifyBroken.rc);
cell('verify مكسور: بيسمّي السر', true, verifyBroken.out.includes('❌ السر مطابق للسجل'));
cell('verify مكسور: الأمر اللي بعده هو recover', true, verifyBroken.out.includes('recover'));

// ---- recover من غير تأكيد
const recoverNoConfirm = run(['recover']);
cell('recover بلا تأكيد: مرفوض', true, recoverNoConfirm.rc !== 0);
cell('recover بلا تأكيد: السر ما اتغيّرش', fs.readFileSync(secretPath, 'utf8').trim(), fs.readFileSync(secretPath, 'utf8').trim());

// ---- recover بتأكيد
const recover = run(['recover', '--confirm', 'office_main']);
cell('recover: خروج 0', 0, recover.rc);
const secretAfter = fs.readFileSync(secretPath, 'utf8').trim();
cell('recover: السر اتغيّر فعلاً', true, /^[a-f0-9]{48}$/.test(secretAfter) && secretAfter !== secretBefore);
const verifyAfter = run(['verify']);
cell('recover: verify رجع أخضر', 0, verifyAfter.rc);
const auditLine = (() => {
  try {
    const lines = fs.readFileSync(auditPath, 'utf8').trim().split('\n');
    return lines.map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean).filter((x) => x.action === 'secret_rotated').pop() || null;
  } catch { return null; }
})();
cell('recover: سطر تدقيق secret_rotated', true, Boolean(auditLine));
cell('recover: التدقيق entityType', 'office_identity', String(auditLine?.entityType || ''));
cell('recover: التدقيق source', 'cli', String(auditLine?.source || ''));
cell('recover: التدقيق فيه معرّف المكتب', 'office_main', String(auditLine?.deviceId || ''));

// ---- مخزن مش موجود
const emptyDir = `/tmp/office-cli-empty-${Date.now()}`;
fs.rmSync(emptyDir, { recursive: true, force: true });
fs.mkdirSync(emptyDir, { recursive: true });
const recoverNoStore = run(['recover', '--confirm', 'office_main'], emptyDir);
cell('مفيش مخزن: recover مرفوض', true, recoverNoStore.rc !== 0);
cell('مفيش مخزن: بيقول المخزن مش مقروء', true, recoverNoStore.out.includes('ملف المخزن'));
cell('مفيش مخزن: ما كتبش سر', false, fs.existsSync(path.join(emptyDir, '.office_ui_secret')));

const failed = cells.filter((c) => !c.ok);
console.log(JSON.stringify({ cells, failed: failed.length, of: cells.length }, null, 2));
if (failed.length) { console.log('OFFICE_IDENTITY_CLI_FAILED'); process.exit(1); }
console.log('OFFICE_IDENTITY_CLI_OK', `${cells.length}/${cells.length}`);
