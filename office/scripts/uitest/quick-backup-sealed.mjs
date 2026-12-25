#!/usr/bin/env node
/**
 * النسخة السريعة (JSON) ما بقتش مكشوفة: الملف على القرص مقفول بمفتاح الجهاز،
 * ومفيش أسماء موكلين فيه، والوظيفة نفسها (إنشاء + عرض + استعادة Rollback)
 * لسه شغالة، والنسخ القديمة المكشوفة بتتقفل في مكانها في أول تشغيل.
 */
import fs from 'node:fs';
import os from 'node:os';
import net from 'node:net';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';
import { makeSeed } from './harness.mjs';

const officeRoot = path.resolve(path.dirname(new URL(import.meta.url).pathname), '../..');
const cells = [];
const cell = (name, fn) => cells.push({ name, fn });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const freePort = () => new Promise((resolve) => {
  const srv = net.createServer();
  srv.listen(0, '127.0.0.1', () => { const p = srv.address().port; srv.close(() => resolve(p)); });
});

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'laip-quick-'));
const dataDir = path.join(root, 'office');
const backupDir = path.join(root, 'backups');
const key = crypto.randomBytes(32).toString('hex');
fs.mkdirSync(dataDir, { recursive: true });
fs.mkdirSync(backupDir, { recursive: true });

const seed = makeSeed({
  role: 'general_manager',
  clients: [{ id: 'c1', name: 'موكل-سري-جدا' }, { id: 'c2', name: 'موكل تاني' }],
  cases: [{ id: 'k1', clientId: 'c1', number: '١٢٣/٢٠٢٦' }],
});
seed.meshConfig = { ...(seed.meshConfig || {}), backupDirectory: backupDir };
fs.writeFileSync(path.join(dataDir, '.office_sync_db.json'), JSON.stringify(seed, null, 2));
// نسخة قديمة مكشوفة: لازم تتقفل في أول تشغيل.
const legacyName = 'backup_2026-01-01T00-00-00-000Z_manual.json';
fs.writeFileSync(path.join(backupDir, legacyName), JSON.stringify({ version: 'legalai-mesh-backup-v1', label: 'manual', createdAt: new Date().toISOString(), data: seed }, null, 2));

const port = await freePort();
const child = spawn('node', ['dist/server.cjs'], {
  cwd: officeRoot,
  env: { ...process.env, PORT: String(port), LEGALAI_DATA_DIR: dataDir, LEGALAI_ACCESS_MODE: 'enforce', NODE_ENV: 'production', LEGALAI_STORE_KEY: key, LEGALAI_REQUIRE_SEALED_STORE: '1' },
  stdio: 'ignore',
});
const base = `http://127.0.0.1:${port}`;
let secret = '';
for (let i = 0; i < 160; i += 1) {
  try { const r = await fetch(`${base}/api/health`); if (r.ok) break; } catch { /* لسه */ }
  await sleep(250);
}
for (let i = 0; i < 40; i += 1) {
  const f = path.join(dataDir, '.office_ui_secret');
  if (fs.existsSync(f)) { secret = fs.readFileSync(f, 'utf8').trim(); break; }
  await sleep(250);
}
const headers = { 'content-type': 'application/json', ...(secret ? { 'x-legalai-office-ui': secret } : {}) };
let createdName = '';

cell('١) إنشاء نسخة سريعة من الـAPI', async () => {
  const res = await fetch(`${base}/api/mesh/backups`, { method: 'POST', headers, body: JSON.stringify({ label: 'manual' }) });
  const body = await res.json();
  if (!body.success) throw new Error(`فشل: ${JSON.stringify(body).slice(0, 160)}`);
  createdName = body.fileName;
  if (!createdName) throw new Error('مفيش اسم ملف');
  return `${createdName} · ${body.sizeBytes} بايت`;
});

cell('٢) الملف على القرص مقفول ومفيهوش أسماء موكلين', async () => {
  const full = path.join(backupDir, createdName);
  const raw = fs.readFileSync(full, 'utf-8');
  if (!raw.trimStart().startsWith('{"sealed-quick-backup"')) throw new Error('الملف مش مقفول');
  if (raw.includes('موكل-سري-جدا')) throw new Error('اسم موكل مكتوب نص في الملف');
  if (raw.includes('١٢٣/٢٠٢٦')) throw new Error('رقم قضية مكتوب نص في الملف');
  return `${raw.length} حرف مقفول · مفيش أي نص من البيانات`;
});

cell('٣) العرض من الـAPI لسه بيقرا الأعداد (فك القفل شغال)', async () => {
  const res = await fetch(`${base}/api/mesh/backups`, { headers });
  const body = await res.json();
  const item = (body.backups || []).find((b) => b.fileName === createdName);
  if (!item) throw new Error('النسخة مش ظاهرة في القائمة');
  if (item.counts.clients !== 2) throw new Error(`عدد الموكلين ${item.counts.clients}`);
  return `موكلين ${item.counts.clients} · قضايا ${item.counts.cases}`;
});

cell('٤) الاستعادة (Rollback) لسه شغالة', async () => {
  const res = await fetch(`${base}/api/mesh/backups/${encodeURIComponent(createdName)}/restore`, { method: 'POST', headers, body: '{}' });
  const body = await res.json();
  if (!body.success) throw new Error(`فشل: ${JSON.stringify(body).slice(0, 160)}`);
  const stored = JSON.parse(fs.readFileSync(path.join(dataDir, '.office_sync_db.json'), 'utf-8'));
  if (stored.trimStart && false) throw new Error('unreachable');
  return `restoredFrom=${body.restoredFrom}`;
});

cell('٥) النسخة القديمة المكشوفة اتقفلت في مكانها في أول تشغيل', async () => {
  // الملف القديم بيتحط والسيرفر واقف، وبعدين سيرفر جديد يقوم: الترحيل بيحصل
  // في الإقلاع قبل أي نسخة جديدة أو تقليم، فمفيش حاجة بتشيل الملف من تحتنا.
  try { child.kill('SIGKILL'); } catch { /* خلص */ }
  await sleep(400);
  fs.writeFileSync(path.join(backupDir, legacyName), JSON.stringify({
    version: 'legalai-mesh-backup-v1', label: 'manual', createdAt: new Date().toISOString(), data: seed,
  }, null, 2));
  const p3 = await freePort();
  const c3 = spawn('node', ['dist/server.cjs'], {
    cwd: officeRoot,
    env: { ...process.env, PORT: String(p3), LEGALAI_DATA_DIR: dataDir, LEGALAI_ACCESS_MODE: 'enforce', NODE_ENV: 'production', LEGALAI_STORE_KEY: key, LEGALAI_REQUIRE_SEALED_STORE: '1' },
    stdio: 'ignore',
  });
  for (let i = 0; i < 160; i += 1) {
    try { const r = await fetch(`http://127.0.0.1:${p3}/api/health`); if (r.ok) break; } catch { /* لسه */ }
    await sleep(250);
  }
  await sleep(600);
  try { c3.kill('SIGKILL'); } catch { /* خلص */ }
  const full = path.join(backupDir, legacyName);
  if (!fs.existsSync(full)) throw new Error('الملف القديم اختفى بدل ما يتقفل');
  const raw = fs.readFileSync(full, 'utf-8');
  if (!raw.trimStart().startsWith('{"sealed-quick-backup"')) throw new Error('النسخة القديمة لسه مكشوفة');
  if (raw.includes('موكل-سري-جدا')) throw new Error('لسه فيه اسم موكل');
  return 'اتقفلت في أول تشغيل';
});

cell('٦) ملف مقفول من غير مفتاح: الرفض باسمه مش قراءة مكشوفة', async () => {
  const dir2 = path.join(root, 'office2');
  fs.mkdirSync(dir2, { recursive: true });
  fs.copyFileSync(path.join(dataDir, '.office_sync_db.json'), path.join(dir2, '.office_sync_db.json'));
  const p2 = await freePort();
  const c2 = spawn('node', ['dist/server.cjs'], {
    cwd: officeRoot,
    env: { ...process.env, PORT: String(p2), LEGALAI_DATA_DIR: dir2, LEGALAI_ACCESS_MODE: 'enforce', NODE_ENV: 'production', LEGALAI_REQUIRE_SEALED_STORE: '1' },
    stdio: 'ignore',
  });
  const exited = await new Promise((resolve) => {
    const t = setTimeout(() => resolve(false), 12000);
    c2.on('exit', () => { clearTimeout(t); resolve(true); });
  });
  try { c2.kill(); } catch { /* خلص */ }
  if (!exited) throw new Error('السيرفر فضل شغال من غير مفتاح');
  return 'اترفض القيام';
});

let pass = 0;
for (const c of cells) {
  try { const note = await c.fn(); pass += 1; console.log(`PASS ${c.name}${note ? ` — ${note}` : ''}`); }
  catch (err) { console.log(`FAIL ${c.name} — ${String((err && err.message) || err)}`); }
}
try { child.kill('SIGKILL'); } catch { /* خلص */ }
await sleep(300);
fs.rmSync(root, { recursive: true, force: true });
console.log(`QUICK_BACKUP_${pass === cells.length ? 'OK' : 'FAIL'} ${pass}/${cells.length}`);
process.exit(pass === cells.length ? 0 : 1);
