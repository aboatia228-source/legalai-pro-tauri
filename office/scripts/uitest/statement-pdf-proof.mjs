/**
 * كشف الحساب المالي من جهاز كل دور: بنفتح التطبيق بهوية الدور، بندخل على
 * الموكلين، بنفتح ملف أول موكل، وبنطبع «كشف حساب» PDF من المتصفح نفسه.
 * اللي بيتطبع هو اللي على الجهاز فعلًا — لو المالية مش واصلة، الورقة هتبان فاضية.
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { officeRoot, makeSeed, openApp, sleep } from './harness.mjs';

const lanIp = Object.values(os.networkInterfaces()).flat().find(i => i && i.family === 'IPv4' && !i.internal)?.address || '';

const clients = [{ id: 'c_stmt', name: 'موكل كشف 96001', phone: '01000009601', status: 'active', branchId: 'main' }];
const cases = [{ id: 'k_stmt', no: 'قضية كشف 96002', client: 'موكل كشف 96001', court: 'محكمة أسيوط', status: 'متداولة', branchId: 'main' }];
const financeTransactions = [
  { id: 'f_stmt_income', type: 'income', amount: 12345, clientId: 'c_stmt', clientName: 'موكل كشف 96001', branchId: 'main', date: '2026-12-18', description: 'أتعاب كشف الحساب' },
  { id: 'f_stmt_expense', type: 'expense', amount: 1500, clientId: 'c_stmt', clientName: 'موكل كشف 96001', branchId: 'main', date: '2026-12-18', description: 'مصاريف قضية' },
];
const devices = [
  { deviceId: 'pc_local', uid: 'u_gm', role: 'general_manager', branchId: 'main', lawyerId: 'u_gm', lawyerName: 'المدير العام', isActive: true, status: 'active' },
  { deviceId: 'ph_branch', uid: 'u_bm', role: 'branch_manager', branchId: 'main', lawyerId: 'u_bm', lawyerName: 'مدير الفرع', isActive: true, status: 'active' },
  { deviceId: 'ph_lawyer', uid: 'u_law', role: 'assistant_lawyer', branchId: 'main', lawyerId: 'u_law', lawyerName: 'محامي مساعد', isActive: true, status: 'active' },
];
const extraUsers = [
  { uid: 'u_gm', username: 'gm', displayName: 'المدير العام', role: 'general_manager', branchId: 'main', isActive: true },
  { uid: 'u_bm', username: 'bm', displayName: 'مدير الفرع', role: 'branch_manager', branchId: 'main', isActive: true },
  { uid: 'u_law', username: 'law', displayName: 'محامي مساعد', role: 'assistant_lawyer', branchId: 'main', isActive: true },
];
const channelOfRole = { general_manager: 1, branch_manager: 2, assistant_lawyer: 3 };
function mintToken(store, device) {
  const payload = { v: 1, d: device.deviceId, u: device.uid, r: device.role, b: device.branchId, c: channelOfRole[device.role], iat: Date.now(), n: crypto.randomBytes(9).toString('hex') };
  const body = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sig = crypto.createHmac('sha256', String(store.deviceTokenKey || '')).update(body).digest('base64url');
  return `lai1.${body}.${sig}`;
}

const TOKEN_KEY = crypto.randomBytes(32).toString('hex');
const seed = makeSeed({ role: 'general_manager', clients, cases, devices, extraUsers });
seed.deviceTokenKey = TOKEN_KEY;
const tokens = Object.fromEntries(devices.map(d => [d.deviceId, mintToken(seed, d)]));
seed.lawyerDevices = seed.lawyerDevices.map(d => ({ ...d, authToken: tokens[d.deviceId] || d.authToken }));
seed.financeTransactions = financeTransactions;

const dir = `/tmp/stmtOffice-${Date.now()}`;
fs.rmSync(dir, { recursive: true, force: true });
fs.mkdirSync(dir, { recursive: true });
fs.writeFileSync(path.join(dir, '.office_sync_db.json'), JSON.stringify(seed, null, 2));
const PORT = 4511;
const child = spawn('node', ['dist/server.cjs'], {
  cwd: officeRoot,
  env: { ...process.env, PORT: String(PORT), LEGALAI_DATA_DIR: dir, LEGALAI_ACCESS_MODE: 'enforce', NODE_ENV: 'production' },
  stdio: ['ignore', 'pipe', 'pipe'],
});
const lanBase = lanIp ? `http://${lanIp}:${PORT}` : `http://127.0.0.1:${PORT}`;
for (let i = 0; i < 120; i++) {
  try { const r = await fetch(`http://127.0.0.1:${PORT}/api/health`); if (r.ok) break; } catch {}
  await sleep(250);
}

async function statement(label, opts) {
  const app = await openApp(lanBase, opts);
  const page = app.page;
  const out = `/downloads/statement-${label}.pdf`;
  try {
    await page.getByText('الموكلون', { exact: false }).last().click({ timeout: 10000 });
    await page.waitForTimeout(2500);
    const fileBtn = page.getByText('ملف الموكل', { exact: false }).first();
    await fileBtn.click({ timeout: 10000 });
    await page.waitForTimeout(2500);
    const stmt = page.getByText('كشف حساب', { exact: false }).first();
    await stmt.click({ timeout: 10000 });
    await page.waitForTimeout(3000);
    await page.pdf({ path: out, format: 'A4', printBackground: true });
    const text = await page.locator('body').innerText().catch(() => '');
    const hasAmount = /12345|12,345|12٬345/.test(text);
    console.log(`STATEMENT ${label} -> ${out} | amount_on_screen=${hasAmount} | bytes=${fs.statSync(out).size}`);
  } catch (error) {
    console.log(`STATEMENT ${label} FAILED — ${String(error && error.message).slice(0, 160)}`);
  } finally {
    await app.browser.close().catch(() => {});
  }
}

try {
  await statement('lawyer', { viewport: { width: 390, height: 844 }, identity: { deviceId: 'ph_lawyer', token: tokens.ph_lawyer }, officeHeader: false });
  await statement('branch', { viewport: { width: 390, height: 844 }, identity: { deviceId: 'ph_branch', token: tokens.ph_branch }, officeHeader: false });
} finally {
  try { child.kill('SIGKILL'); } catch {}
}
