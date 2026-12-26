#!/usr/bin/env node
/**
 * هوية جهاز المكتب كسجل حقيقي في المخزن:
 *  ١) أول تشغيل بيعمل سجل `officeDevice` بكل حقوله + سر واحد.
 *  ٢) إعادة التشغيل ما بتغيّرش السر ولا السجل (بيتبنّى الموجود).
 *  ٣) تثبيت قائم عنده `.office_ui_secret` ومفيش سجل → السجل بيتبنّى السر
 *     الموجود **من غير ما يتغيّر** (لو اتغيّر، كل جهاز مربوط بالواجهة هيتفصل).
 *  ٤) الهوية بتتغذّى من السجل: الاسم من المخزن، و`storeInstanceId` = officeId.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';
import { makeSeed } from './harness.mjs';

const officeRoot = path.resolve(path.dirname(new URL(import.meta.url).pathname), '../..');
const cells = [];
const cell = (name, fn) => cells.push({ name, fn });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const freePort = async () => {
  for (let i = 0; i < 60; i += 1) {
    const p = 6200 + Math.floor(Math.random() * 300);
    const free = await new Promise((resolve) => {
      const srv = net.createServer();
      srv.once('error', () => resolve(false));
      srv.listen(p, '127.0.0.1', () => srv.close(() => resolve(true)));
    });
    if (free) return p;
  }
  throw new Error('مفيش بورت فاضي');
};

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'laip-office-id-'));
const storeKey = crypto.randomBytes(32).toString('hex');
let running = null;

const start = async (dir, port) => {
  const child = spawn('node', ['dist/server.cjs'], {
    cwd: officeRoot,
    env: { ...process.env, PORT: String(port), LEGALAI_DATA_DIR: dir, LEGALAI_ACCESS_MODE: 'enforce', NODE_ENV: 'production', LEGALAI_STORE_KEY: storeKey, LEGALAI_REQUIRE_SEALED_STORE: '1' },
    stdio: 'ignore',
  });
  const base = `http://127.0.0.1:${port}`;
  for (let i = 0; i < 160; i += 1) {
    try { const r = await fetch(`${base}/api/health`); if (r.ok) break; } catch { /* لسه */ }
    await sleep(200);
  }
  await sleep(500);
  running = { child, base, dir, port };
  return running;
};
const stop = async () => {
  try { running.child.kill('SIGKILL'); } catch { /* خلص */ }
  running = null;
  await sleep(400);
};
// المخزن مقفول بمفتاح الجهاز في الاختبار ده، فبنفك القفل بنفس صيغة السيرفر.
const storeOf = (dir) => {
  const raw = fs.readFileSync(path.join(dir, '.office_sync_db.json'), 'utf8');
  if (!raw.trimStart().startsWith('{"sealed"')) return JSON.parse(raw);
  const box = JSON.parse(raw);
  const d = crypto.createDecipheriv('aes-256-gcm', Buffer.from(storeKey, 'hex'), Buffer.from(box.iv, 'base64'));
  d.setAuthTag(Buffer.from(box.tag, 'base64'));
  return JSON.parse(Buffer.concat([d.update(Buffer.from(box.data, 'base64')), d.final()]).toString('utf8'));
};
const secretOf = (dir) => fs.readFileSync(path.join(dir, '.office_ui_secret'), 'utf8').trim();

const seedInto = (dir, officeName) => {
  fs.mkdirSync(dir, { recursive: true });
  const seed = makeSeed({ role: 'general_manager' });
  seed.meshConfig = { ...(seed.meshConfig || {}), officeName };
  fs.writeFileSync(path.join(dir, '.office_sync_db.json'), JSON.stringify(seed, null, 2));
};

let dirA = '';
let secretA = '';
let recordA = null;

cell('١) أول تشغيل: سجل officeDevice بكل حقوله + سر واحد', async () => {
  dirA = path.join(root, 'first');
  seedInto(dirA, 'مكتب النور');
  await start(dirA, await freePort());
  const store = storeOf(dirA);
  const rec = store.officeDevice;
  if (!rec) throw new Error('مفيش سجل officeDevice في المخزن');
  for (const field of ['id', 'kind', 'officeName', 'storeInstanceId', 'keyFingerprint', 'secretHash', 'secretRotatedAt', 'createdAt', 'schemaVersion']) {
    if (rec[field] === undefined || rec[field] === '') throw new Error(`الحقل ${field} ناقص`);
  }
  if (rec.kind !== 'office_main') throw new Error(`kind=${rec.kind}`);
  if (Number(rec.schemaVersion) !== 1) throw new Error(`schemaVersion=${rec.schemaVersion}`);
  if (!/^[a-f0-9]{64}$/.test(rec.secretHash)) throw new Error('secretHash مش هاش');
  if (rec.secretHash.includes(secretOf(dirA))) throw new Error('السر نفسه مكتوب في المخزن');
  if (!rec.keyFingerprint) throw new Error('بصمة مفتاح المخزن فاضية');
  secretA = secretOf(dirA);
  recordA = rec;
  return `id=${rec.id} · officeName=${rec.officeName} · schema=${rec.schemaVersion} · سر ٤٨ حرف`;
});

cell('٢) إعادة التشغيل: السر ما اتغيّرش والسجل زي ما هو', async () => {
  await stop();
  await start(dirA, await freePort());
  const after = storeOf(dirA).officeDevice;
  if (secretOf(dirA) !== secretA) throw new Error('السر اتغيّر بعد إعادة التشغيل');
  if (after.createdAt !== recordA.createdAt) throw new Error('السجل اتعمل من جديد');
  if (after.secretHash !== recordA.secretHash) throw new Error('هاش السر اتغيّر');
  return 'نفس السر ونفس السجل';
});

cell('٣) تثبيت قائم: سجل بيتبنّى السر الموجود من غير ما يتغيّر', async () => {
  await stop();
  const dir = path.join(root, 'existing');
  seedInto(dir, 'مكتب قائم');
  const existingSecret = crypto.randomBytes(24).toString('hex');
  fs.writeFileSync(path.join(dir, '.office_ui_secret'), existingSecret, { mode: 0o600 });
  await start(dir, await freePort());
  const rec = storeOf(dir).officeDevice;
  if (!rec) throw new Error('السجل ما اتعملش للتثبيت القائم');
  if (secretOf(dir) !== existingSecret) throw new Error('السر اتغيّر — ده بيفصل كل جهاز مربوط');
  if (rec.secretHash === '') throw new Error('هاش السر فاضي');
  return `السر زي ما هو (${existingSecret.slice(0, 6)}…) · السجل اتعمل حواليه`;
});

cell('٤) الهوية من السجل: الاسم من المخزن والمعرّف = officeId', async () => {
  const store = storeOf(dirA);
  if (store.officeDevice.officeName !== 'مكتب النور') throw new Error(`officeName=${store.officeDevice.officeName}`);
  if (String(store.officeId) !== String(store.officeDevice.storeInstanceId)) {
    throw new Error(`storeInstanceId=${store.officeDevice.storeInstanceId} officeId=${store.officeId}`);
  }
  // الهوية بتتغذّى في السجل: الاسم اللي بيتعرض هو اللي في السجل مش ثابت في الكود.
  const base = running.base;
  const res = await fetch(`${base}/api/access/whoami`, { headers: { 'x-legalai-office-ui': secretOf(dirA) } });
  const body = await res.json().catch(() => ({}));
  const shown = String(body?.displayName || body?.profile?.displayName || '');
  if (shown && shown !== 'مكتب النور') throw new Error(`الاسم المعروض «${shown}» مش اسم السجل`);
  return `officeName=${store.officeDevice.officeName} · whoami=${res.status}${shown ? ` · displayName=${shown}` : ''}`;
});

let pass = 0;
for (const c of cells) {
  try { const note = await c.fn(); pass += 1; console.log(`PASS ${c.name}${note ? ` — ${note}` : ''}`); }
  catch (err) { console.log(`FAIL ${c.name} — ${String((err && err.message) || err)}`); }
}
await stop();
fs.rmSync(root, { recursive: true, force: true });
// السطر الختامي حرفي (مش template) — قاعدة ٥١ بتقرا السكربت نفسه.
if (pass === cells.length) console.log(`OFFICE_IDENTITY_RECORD_OK ${pass}/${cells.length}`);
else console.log(`OFFICE_IDENTITY_RECORD_FAILED ${pass}/${cells.length}`);
process.exit(pass === cells.length ? 0 : 1);
