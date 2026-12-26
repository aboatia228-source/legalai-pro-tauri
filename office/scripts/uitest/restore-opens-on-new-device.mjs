#!/usr/bin/env node
/**
 * الدليل الكامل: نسخة من جهاز A → استعادة في مجلد فاضي → سيرفر المكتب الحقيقي
 * (dist/server.cjs) بيقوم بمفتاح جهاز جديد، بيقفل المخزن المستعاد بيه،
 * والبيانات زي ما هي. ومفتاح الجهاز القديم مش بيفتح الجديد.
 */
import fs from 'node:fs';
import os from 'node:os';
import net from 'node:net';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const backup = require('../../node-services/tauriBackup.cjs');
const officeRoot = path.resolve(path.dirname(new URL(import.meta.url).pathname), '../..');
const PASS = 'عبارة-مرور-للاستعادة-2026';
const cells = [];
const cell = (name, fn) => cells.push({ name, fn });

const STORE = {
  users: [{ uid: 'u1', email: 'owner@office.example', displayName: 'صاحب المكتب', role: 'general_manager', branchId: 'main', disabled: false, deviceIds: ['pc_local'] }],
  lawyerDevices: [{ deviceId: 'pc_local', uid: 'u1', role: 'general_manager', branchId: 'main', lawyerId: 'u1', lawyerName: 'صاحب المكتب', deviceName: 'كمبيوتر المكتب', authToken: 'TOK', isActive: true, status: 'active', pairedAt: new Date().toISOString() }],
  branches: [{ id: 'main', name: 'الفرع الرئيسي' }],
  clients: [{ id: 'c1', name: 'موكل أول' }, { id: 'c2', name: 'موكل تاني' }, { id: 'c3', name: 'موكل تالت' }],
  cases: [{ id: 'k1', clientId: 'c1', number: '١٢٣/٢٠٢٦', court: 'محكمة أسيوط' }],
  sessions: [{ id: 's1', caseId: 'k1', at: '2027-02-01T09:00:00Z' }],
  finance: [{ id: 'f1', amount: 1500, kind: 'أتعاب', caseId: 'k1' }],
};

const sealWith = (keyHex, plain) => {
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', Buffer.from(keyHex, 'hex'), iv);
  const data = Buffer.concat([c.update(plain, 'utf8'), c.final()]);
  return JSON.stringify({ sealed: 'v1', iv: iv.toString('base64'), tag: c.getAuthTag().toString('base64'), data: data.toString('base64') });
};
const openWith = (keyHex, raw) => {
  const b = JSON.parse(raw);
  const d = crypto.createDecipheriv('aes-256-gcm', Buffer.from(keyHex, 'hex'), Buffer.from(b.iv, 'base64'));
  d.setAuthTag(Buffer.from(b.tag, 'base64'));
  return Buffer.concat([d.update(Buffer.from(b.data, 'base64')), d.final()]).toString('utf8');
};
const freePort = () => new Promise((resolve) => {
  const srv = net.createServer();
  srv.listen(0, '127.0.0.1', () => { const p = srv.address().port; srv.close(() => resolve(p)); });
});
const waitHealth = async (port, ms = 45000) => {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    try {
      const res = await fetch(`http://127.0.0.1:${port}/api/health`);
      if (res.ok) return await res.json();
    } catch { /* لسه بيقوم */ }
    await new Promise((r) => setTimeout(r, 250));
  }
  return null;
};
const startServer = (dataDir, port, env) => spawn('node', ['dist/server.cjs'], {
  cwd: officeRoot,
  env: { ...process.env, PORT: String(port), LEGALAI_DATA_DIR: dataDir, LEGALAI_ACCESS_MODE: 'enforce', NODE_ENV: 'production', ...env },
  stdio: ['ignore', 'pipe', 'pipe'],
});

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'laip-restore-e2e-'));
const deviceA = path.join(root, 'deviceA');
const deviceB = path.join(root, 'deviceB');
const archiveDir = path.join(root, 'archive');
const keyA = crypto.randomBytes(32).toString('hex');
const keyB = crypto.randomBytes(32).toString('hex');
const plainStore = JSON.stringify(STORE, null, 2);
let archivePath = '';
let server = null;
let port = 0;

fs.mkdirSync(deviceA, { recursive: true });
fs.mkdirSync(archiveDir, { recursive: true });
fs.writeFileSync(path.join(deviceA, '.office_sync_db.json'), sealWith(keyA, plainStore), 'utf-8');
fs.writeFileSync(path.join(deviceA, 'store.key.dpapi'), crypto.randomBytes(120), { mode: 0o600 });
fs.writeFileSync(path.join(deviceA, '.office_ui_secret'), crypto.randomBytes(24).toString('hex'), { mode: 0o600 });
fs.mkdirSync(path.join(deviceA, 'documents'), { recursive: true });
fs.writeFileSync(path.join(deviceA, 'documents', 'صحيفة.pdf'), 'PDF-1');

cell('١) نسخة من الجهاز القديم', async () => {
  const res = await backup.backup({ dataDir: deviceA, folder: archiveDir, password: PASS, storeKeyHex: keyA });
  archivePath = res.file;
  return `${res.sizeBytes} بايت`;
});

cell('٢) استعادة في مجلد فاضي (جهاز تاني)', async () => {
  const res = await backup.restore({ archivePath, password: PASS, dataDir: deviceB });
  if (!res.ok) throw new Error('الاستعادة فشلت');
  if (fs.existsSync(path.join(deviceB, 'store.key.dpapi'))) throw new Error('مفتاح الجهاز القديم موجود في المستعاد');
  return 'مفيش أي مفتاح جهاز في المستعاد';
});

cell('٣) سيرفر المكتب الحقيقي بيقوم بالمفتاح الجديد ويقفل المخزن', async () => {
  port = await freePort();
  server = startServer(deviceB, port, { LEGALAI_STORE_KEY: keyB, LEGALAI_REQUIRE_SEALED_STORE: '1' });
  const health = await waitHealth(port);
  if (!health) throw new Error('السيرفر ما قامش على المخزن المستعاد');
  const raw = fs.readFileSync(path.join(deviceB, '.office_sync_db.json'), 'utf-8');
  if (!raw.trimStart().startsWith('{"sealed"')) throw new Error('المخزن ما اتقفلش بالمفتاح الجديد');
  const plain = JSON.parse(openWith(keyB, raw));
  if (plain.clients.length !== STORE.clients.length) throw new Error('عدد الموكلين مختلف');
  if (plain.cases[0].number !== STORE.cases[0].number) throw new Error('بيانات القضية مختلفة');
  if (plain.users[0].email !== STORE.users[0].email) throw new Error('هوية المكتب مختلفة');
  return `health ok · الموكلين ${plain.clients.length} · القضايا ${plain.cases.length} · المخزن مقفول بالمفتاح الجديد`;
});

cell('٤) مفتاح الجهاز القديم مش بيفتح المخزن الجديد', async () => {
  const raw = fs.readFileSync(path.join(deviceB, '.office_sync_db.json'), 'utf-8');
  let opened = false;
  try { openWith(keyA, raw); opened = true; } catch { /* متوقع */ }
  if (opened) throw new Error('المفتاح القديم فتح المخزن الجديد');
  return 'المفتاح القديم مرفوض';
});

cell('٥) بيانات المكتب بتوصل من السيرفر بعد الاستعادة', async () => {
  const base = `http://127.0.0.1:${port}`;
  // ١) الرد العام ممنوع يحتوي حالة المخزن: /api/health بقى {ok:true} وبس
  //    (قرار المستخدم في c23e896) — لو رجع فيه حاجة عن المخزن يبقى تسريب.
  const pub = await fetch(`${base}/api/health`);
  const pubText = JSON.stringify(await pub.json());
  if (/store/i.test(pubText)) throw new Error(`الرد العام بقى فيه حالة المخزن: ${pubText.slice(0, 80)}`);
  // ٢) الحالة الحقيقية من نفس المسار بهوية واجهة المكتب (السر المحلي).
  //    الفحص ده هو الوحيد اللي بيثبت إن جهاز مستعاد بيوصل لمخزنه فعلًا،
  //    فمش بيتشال — بيتنقل للمسار الموثّق.
  const secretFile = path.join(deviceB, '.office_ui_secret');
  if (!fs.existsSync(secretFile)) throw new Error('مفيش سر واجهة المكتب — مفيش قراءة موثّقة للحالة');
  const secret = fs.readFileSync(secretFile, 'utf8').trim();
  const res = await fetch(`${base}/api/health`, { headers: { 'x-legalai-office-ui': secret } });
  if (!res.ok) throw new Error(`واجهة المكتب اترفضت: ${res.status}`);
  const body = await res.json();
  if (!body || typeof body.store !== 'object' || body.store === null) throw new Error('رد الهب مش فيه حالة المخزن');
  if (!body.store.path) throw new Error('حالة المخزن ناقصة مسار');
  if (body.store.clients !== STORE.clients.length) throw new Error(`عدد الموكلين في حالة المخزن ${body.store.clients} مش ${STORE.clients.length}`);
  return `store: source=${body.store.source} · الموكلين ${body.store.clients} · القضايا ${body.store.cases}`;
});

cell('٦) من غير مفتاح: السيرفر بيرفض يقوم على مخزن مقفول', async () => {
  const dir = path.join(root, 'noKey');
  fs.mkdirSync(dir, { recursive: true });
  fs.copyFileSync(path.join(deviceB, '.office_sync_db.json'), path.join(dir, '.office_sync_db.json'));
  const p2 = await freePort();
  const child = startServer(dir, p2, { LEGALAI_REQUIRE_SEALED_STORE: '1' });
  let out = '';
  child.stdout.on('data', (d) => (out += d));
  child.stderr.on('data', (d) => (out += d));
  const exited = await new Promise((resolve) => {
    const t = setTimeout(() => resolve(false), 15000);
    child.on('exit', () => { clearTimeout(t); resolve(true); });
  });
  try { child.kill(); } catch { /* خلص */ }
  if (!exited) throw new Error('السيرفر فضل شغال من غير مفتاح');
  if (!/مفتاح/.test(out)) throw new Error(`رسالة غير واضحة: ${out.slice(0, 120)}`);
  return 'اترفض برسالة عن المفتاح';
});

let pass = 0;
for (const c of cells) {
  try {
    const note = await c.fn();
    pass += 1;
    console.log(`PASS ${c.name}${note ? ` — ${note}` : ''}`);
  } catch (err) {
    console.log(`FAIL ${c.name} — ${String((err && err.message) || err)}`);
  }
}
try { server?.kill(); } catch { /* خلص */ }
await new Promise((r) => setTimeout(r, 300));
fs.rmSync(root, { recursive: true, force: true });
console.log(`RESTORE_NEW_DEVICE_${pass === cells.length ? 'OK' : 'FAIL'} ${pass}/${cells.length}`);
process.exit(pass === cells.length ? 0 : 1);
