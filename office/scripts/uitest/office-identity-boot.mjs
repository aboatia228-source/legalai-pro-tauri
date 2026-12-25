/**
 * بوابة إقلاع هوية المكتب: الهوية اللي ما قامتش لازم تبان.
 *
 * السبب: `setOfficeAuthorityIdentity` كانت بتفشل في صمت (ReferenceError على
 * `lastPersistError`)، والنسخة كانت بتشتغل بهوية مش مضبوطة — كل دفع من المكتب
 * يترفض refused.identity، والقرار 404، والملف الوارد بلا مسار، والشاشة تقول
 * «مفيش سجلات». سطر في اللوج مكانش كفاية.
 *
 * اللي بيتقاس هنا:
 *  ١) الإقلاع السليم: /api/health يقول ok + authoritySet + deviceId، والكتابة بتنجح.
 *  ٢) الإقلاع اللي الهوية فيه ما قامتش (قفل هوية قديم على القرص): الصحة تقول
 *     ok=false بسبب مسمّى، والكتابة تترفض 503 OFFICE_IDENTITY_UNAVAILABLE
 *     برسالة، وwhoami يقول office_not_initialized.
 *  ٣) الشرط اللي بيمنع الرجوع: ok=true مع authoritySet=false = فشل صريح.
 */
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { startOffice, makeSeed, officeRoot } from './harness.mjs';

const cells = [];
const cell = (what, expected, actual) => cells.push({ what, expected, actual, ok: JSON.stringify(expected) === JSON.stringify(actual) });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const now = new Date().toISOString();
const kase = { id: 'k_boot', caseId: 'k_boot', title: 'قضية', clientId: 'c1', lawyerId: 'al1', branchId: 'main', court: 'محكمة أ', status: 'active', updatedAt: now };

// ---- ١) إقلاع سليم
const healthy = await startOffice({
  port: 4781,
  clients: [{ id: 'c1', clientId: 'c1', name: 'موكل', lawyerId: 'al1', branchId: 'main', status: 'active', updatedAt: now }],
  cases: [kase],
  extraUsers: [{ uid: 'al1', email: 'al1@x', displayName: 'محامي', role: 'assistant_lawyer', branchId: 'main', disabled: false, deviceIds: [] }],
});
const H = { 'Content-Type': 'application/json', 'x-legalai-office-ui': healthy.officeUiSecret };
const healthOk = await (await fetch(`${healthy.base}/api/health`, { headers: H })).json();
const identOk = healthOk?.officeIdentity || {};
cell('إقلاع سليم: الهوية قامت', true, identOk.ok === true);
cell('إقلاع سليم: السلطة اتغذّت من السجل', true, identOk.authoritySet === true);
cell('إقلاع سليم: المعرّف من السجل', 'office_main', String(identOk.deviceId || ''));
cell('إقلاع سليم: مفيش خطأ', '', String(identOk.error || ''));
const writeOk = await fetch(`${healthy.base}/api/sync`, { method: 'POST', headers: H, body: JSON.stringify({ cases: [{ ...kase, title: 'نسخة المكتب', updatedAt: new Date().toISOString() }] }) });
cell('إقلاع سليم: الكتابة من المكتب نجحت', 200, writeOk.status);
const writeBody = await writeOk.json().catch(() => ({}));
cell('إقلاع سليم: الصف اتطبق', true, Number(writeBody.applied || 0) >= 1);

// ---- ٢) إقلاع الهوية فيه ما قامتش: قفل هوية قديم على القرص
const dir = `/tmp/office-identboot-${Date.now()}`;
fs.rmSync(dir, { recursive: true, force: true });
fs.mkdirSync(dir, { recursive: true });
fs.writeFileSync(path.join(dir, '.office_sync_db.json'), JSON.stringify(makeSeed({ clients: [], cases: [kase], extraUsers: [] }), null, 2));
const secret = crypto.randomBytes(24).toString('hex');
fs.writeFileSync(path.join(dir, '.office_ui_secret'), secret, { mode: 0o600 });
// القفل بيمنع بناء سجل الهوية — نفس الحالة اللي بتحصل لو عملية قديمة ماتت وسط البناء.
fs.writeFileSync(path.join(dir, '.office_identity.lock'), '', { mode: 0o600 });

const brokenPort = 4782;
const child = spawn('node', ['dist/server.cjs'], {
  cwd: officeRoot,
  env: { ...process.env, PORT: String(brokenPort), LEGALAI_DATA_DIR: dir, LEGALAI_ACCESS_MODE: 'enforce', NODE_ENV: 'production' },
  stdio: ['ignore', 'pipe', 'pipe'],
});
let brokenLog = '';
child.stdout.on('data', (d) => (brokenLog += d));
child.stderr.on('data', (d) => (brokenLog += d));
const brokenBase = `http://127.0.0.1:${brokenPort}`;
for (let i = 0; i < 120; i += 1) {
  try { const r = await fetch(`${brokenBase}/api/health`); if (r.ok) break; } catch { /* لسه */ }
  await sleep(250);
}
const BH = { 'Content-Type': 'application/json', 'x-legalai-office-ui': secret };
const healthBroken = await (await fetch(`${brokenBase}/api/health`, { headers: BH })).json();
const identBroken = healthBroken?.officeIdentity || {};
cell('هوية ما قامتش: الصحة بتقول فشل', true, identBroken.ok === false);
cell('هوية ما قامتش: السبب مسمّى', true, String(identBroken.error || '').includes('office_identity_locked'));
cell('هوية ما قامتش: السلطة مش مغذّاة', false, Boolean(identBroken.authoritySet));
const brokenWrite = await fetch(`${brokenBase}/api/sync`, { method: 'POST', headers: BH, body: JSON.stringify({ cases: [{ ...kase, title: 'من المكتب', updatedAt: new Date().toISOString() }] }) });
const brokenWriteBody = await brokenWrite.json().catch(() => ({}));
cell('هوية ما قامتش: الكتابة مرفوضة بالكود المسمّى', 'OFFICE_IDENTITY_UNAVAILABLE', String(brokenWriteBody.error || ''));
cell('هوية ما قامتش: الرفض 503', 503, brokenWrite.status);
cell('هوية ما قامتش: الرفض فيه رسالة للمستخدم', true, String(brokenWriteBody.message || '').length > 10);
cell('هوية ما قامتش: المخزن ما اتلمسش', true, brokenWriteBody.storeUntouched === true);
const brokenWho = await fetch(`${brokenBase}/api/access/whoami`, { headers: BH });
const brokenWhoBody = await brokenWho.json().catch(() => ({}));
cell('هوية ما قامتش: whoami بيقول الهوية ناقصة', 'office_not_initialized', String(brokenWhoBody.error || ''));
const storeAfter = JSON.parse(fs.readFileSync(path.join(dir, '.office_sync_db.json'), 'utf8'));
const storedCase = (storeAfter.cases || []).find((c) => String(c?.id || '') === 'k_boot');
cell('هوية ما قامتش: مفيش صف اتكتب في المخزن', 'قضية', String(storedCase?.title || 'قضية'));
cell('هوية ما قامتش: السجل ما اتبناش', false, Boolean(storeAfter.officeDevice));

// ---- ٣) الشرط اللي بيمنع الرجوع
cell('ممنوع ok=true مع authoritySet=false', true, !(identBroken.ok === true && identBroken.authoritySet === false));

try { child.kill('SIGKILL'); } catch { /* راح */ }
try { healthy.child.kill('SIGKILL'); } catch { /* راح */ }

const failed = cells.filter((c) => !c.ok);
console.log(JSON.stringify({ cells, failed: failed.length, of: cells.length }, null, 2));
if (failed.length) {
  console.log('BROKEN_LOG', brokenLog.split('\n').filter((l) => l.includes('[office]')).slice(0, 4).join(' | '));
  console.log('OFFICE_IDENTITY_BOOT_FAILED');
  process.exit(1);
}
console.log('OFFICE_IDENTITY_BOOT_OK', `${cells.length}/${cells.length}`);
