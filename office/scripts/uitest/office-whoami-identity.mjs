#!/usr/bin/env node
/**
 * /api/access/whoami لهوية جهاز المكتب: أربع شروط، وأكواد فشل مسمّاة.
 * القياس على رد السيرفر نفسه، مش على الكود.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import { spawn } from 'node:child_process';
import { makeSeed } from './harness.mjs';
import { patchListenAddress } from './testListen.mjs';

const officeRoot = path.resolve(path.dirname(new URL(import.meta.url).pathname), '../..');
const cells = [];
const cell = (name, fn) => cells.push({ name, fn });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const freePort = async () => {
  for (let i = 0; i < 60; i += 1) {
    const p = 6500 + Math.floor(Math.random() * 300);
    const free = await new Promise((resolve) => {
      const srv = net.createServer();
      srv.once('error', () => resolve(false));
      srv.listen(p, '127.0.0.1', () => srv.close(() => resolve(true)));
    });
    if (free) return p;
  }
  throw new Error('مفيش بورت فاضي');
};

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'laip-whoami-'));
const dataDir = path.join(root, 'office');
fs.mkdirSync(dataDir, { recursive: true });
const seed = makeSeed({ role: 'general_manager' });
seed.meshConfig = { ...(seed.meshConfig || {}), officeName: 'مكتب التحقق' };
fs.writeFileSync(path.join(dataDir, '.office_sync_db.json'), JSON.stringify(seed, null, 2));
patchListenAddress(path.join(dataDir, '.office_sync_db.json'));

const port = await freePort();
const child = spawn('node', ['dist/server.cjs'], {
  cwd: officeRoot,
  env: { ...process.env, PORT: String(port), LEGALAI_DATA_DIR: dataDir, LEGALAI_ACCESS_MODE: 'enforce', NODE_ENV: 'production' },
  stdio: 'ignore',
});
const base = `http://127.0.0.1:${port}`;
for (let i = 0; i < 160; i += 1) {
  try { const r = await fetch(`${base}/api/health`); if (r.ok) break; } catch { /* لسه */ }
  await sleep(200);
}
await sleep(500);
const secret = fs.readFileSync(path.join(dataDir, '.office_ui_secret'), 'utf8').trim();
const lanIp = Object.values(os.networkInterfaces()).flat().find((i) => i && i.family === 'IPv4' && !i.internal)?.address || '';

const whoami = async (headers = {}, host = base) => {
  const res = await fetch(`${host}/api/access/whoami`, { headers });
  return { status: res.status, body: await res.json().catch(() => ({})) };
};

cell('١) مكتب موثق: kind=office · deviceId=office_main · role=null · capabilities', async () => {
  const { status, body } = await whoami({ 'x-legalai-office-ui': secret });
  if (status !== 200) throw new Error(`الرد ${status}: ${JSON.stringify(body).slice(0, 160)}`);
  if (body.kind !== 'office') throw new Error(`kind=${body.kind}`);
  if (body.deviceId !== 'office_main') throw new Error(`deviceId=${body.deviceId}`);
  if (body.role !== null) throw new Error(`role=${JSON.stringify(body.role)} — لازم null`);
  if (!Array.isArray(body.capabilities) || body.capabilities.length === 0) throw new Error('capabilities فاضية');
  if (body.displayName !== 'مكتب التحقق') throw new Error(`displayName=${body.displayName}`);
  return `200 · ${body.capabilities.length} شاشة · ${body.displayName}`;
});

cell('٢) مكتب بلا سر: 401 office_secret_missing', async () => {
  const { status, body } = await whoami();
  if (status !== 401 || body.error !== 'office_secret_missing') throw new Error(`${status} ${JSON.stringify(body).slice(0, 140)}`);
  if (body.kind !== 'office') throw new Error('الرد مش معرّف كهوية مكتب');
  return '401 office_secret_missing';
});

cell('٣) انتحال بسر غلط: 401 office_identity_mismatch', async () => {
  const { status, body } = await whoami({ 'x-legalai-office-ui': 'a'.repeat(48) });
  if (status !== 401 || body.error !== 'office_identity_mismatch') throw new Error(`${status} ${JSON.stringify(body).slice(0, 140)}`);
  return '401 office_identity_mismatch';
});

cell('٤) من عنوان مش عنوان الجهاز: 409 office_identity_elsewhere', async () => {
  if (!lanIp) return 'SKIP: مفيش واجهة شبكة محلية';
  const { status, body } = await whoami({ 'x-legalai-office-ui': secret }, `http://${lanIp}:${port}`);
  if (status !== 409 || body.error !== 'office_identity_elsewhere') throw new Error(`${status} ${JSON.stringify(body).slice(0, 140)}`);
  return '409 office_identity_elsewhere';
});

cell('٥) سجل ناقص (علامة الاكتمال اتشالت): 503 office_not_initialized', async () => {
  const ready = path.join(dataDir, '.office_identity.ready');
  fs.rmSync(ready, { force: true });
  const { status, body } = await whoami({ 'x-legalai-office-ui': secret });
  if (status !== 503 || body.error !== 'office_not_initialized') throw new Error(`${status} ${JSON.stringify(body).slice(0, 140)}`);
  return '503 office_not_initialized';
});

cell('٦) كل فشل بيتكتب في التدقيق (ملف مستقل، مش محتاج حفظ المخزن)', async () => {
  const logFile = path.join(dataDir, '.office_identity_audit.log');
  if (!fs.existsSync(logFile)) throw new Error('مفيش ملف تدقيق لهوية المكتب');
  const lines = fs.readFileSync(logFile, 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l));
  const codes = lines.map((l) => String(l.code || ''));
  for (const code of ['office_secret_missing', 'office_identity_mismatch', 'office_identity_elsewhere', 'office_not_initialized']) {
    if (!codes.includes(code)) throw new Error(`مفيش سطر تدقيق للكود ${code}`);
  }
  return `${lines.length} سطر · كل أكواد الفشل مكتوبة`;
});

let pass = 0;
for (const c of cells) {
  try { const note = await c.fn(); pass += 1; console.log(`PASS ${c.name}${note ? ` — ${note}` : ''}`); }
  catch (err) { console.log(`FAIL ${c.name} — ${String((err && err.message) || err)}`); }
}
try { child.kill('SIGKILL'); } catch { /* خلص */ }
await sleep(300);
fs.rmSync(root, { recursive: true, force: true });
console.log(`OFFICE_WHOAMI_${pass === cells.length ? 'OK' : 'FAIL'} ${pass}/${cells.length}`);
process.exit(pass === cells.length ? 0 : 1);
