#!/usr/bin/env node
/**
 * تعديل جهاز واحد بنسخة أقدم من نسخة المكتب:
 *  - البند بيتفتح في قائمة الاعتماد (مش يتسجل معلّق ومحدش يشوفه).
 *  - بيفضل موجود بعد إعادة تشغيل المكتب.
 *  - الاعتماد بيطبّق القيمة الجديدة ويسجّل القديمة في التدقيق.
 *  - الرفض بيقفل البند «مرفوض» بالسبب والقيمة القديمة زي ما هي.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import { spawn } from 'node:child_process';
import { makeSeed } from './harness.mjs';

const officeRoot = path.resolve(path.dirname(new URL(import.meta.url).pathname), '../..');
const cells = [];
const cell = (name, fn) => cells.push({ name, fn });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const freePort = async () => {
  for (let i = 0; i < 60; i += 1) {
    const p = 5900 + Math.floor(Math.random() * 300);
    const free = await new Promise((resolve) => {
      const srv = net.createServer();
      srv.once('error', () => resolve(false));
      srv.listen(p, '127.0.0.1', () => srv.close(() => resolve(true)));
    });
    if (free) return p;
  }
  throw new Error('مفيش بورت فاضي');
};

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'laip-older-'));
let running = null;

const startServer = async (dir, port) => {
  const child = spawn('node', ['dist/server.cjs'], {
    cwd: officeRoot,
    env: { ...process.env, PORT: String(port), LEGALAI_DATA_DIR: dir, LEGALAI_ACCESS_MODE: 'enforce', NODE_ENV: 'production' },
    stdio: 'ignore',
  });
  const base = `http://127.0.0.1:${port}`;
  for (let i = 0; i < 160; i += 1) {
    try { const r = await fetch(`${base}/api/health`); if (r.ok) break; } catch { /* لسه */ }
    await sleep(250);
  }
  let secret = '';
  for (let i = 0; i < 40 && !secret; i += 1) {
    const f = path.join(dir, '.office_ui_secret');
    if (fs.existsSync(f)) secret = fs.readFileSync(f, 'utf8').trim();
    else await sleep(150);
  }
  running = { child, base, secret, dir, port };
  return running;
};
const stopServer = async () => {
  try { running.child.kill('SIGKILL'); } catch { /* خلص */ }
  running = null;
  await sleep(400);
};

const setup = async (name) => {
  const dir = path.join(root, name);
  fs.mkdirSync(dir, { recursive: true });
  const seed = makeSeed({
    role: 'general_manager',
    clients: [{ id: 'c1', name: 'موكل أول' }],
    cases: [{ id: 'k1', clientId: 'c1', title: 'قضية', version: 3, updatedAt: new Date().toISOString() }],
    // الجلسة هي اللي المحامي بيعدّلها من التليفون — نفس مسار الشكوى الأصلية.
    sessions: [{ id: 's1', caseId: 'k1', at: '2027-01-11T09:00:00.000Z', note: 'موعد المكتب', version: 3, updatedAt: new Date().toISOString(), created_by_uid: 'al9', created_by: 'محامي واحد' }],
    // الحساب لازم يكون موجود قبل إصدار رمز الربط.
    extraUsers: [{ uid: 'al9', email: 'al9@x', displayName: 'محامي واحد', role: 'assistant_lawyer', branchId: 'main', disabled: false, deviceIds: [] }],
  });
  fs.writeFileSync(path.join(dir, '.office_sync_db.json'), JSON.stringify(seed, null, 2));
  const port = await freePort();
  const srv = await startServer(dir, port);
  const OFFICE = { 'Content-Type': 'application/json', 'x-legalai-office-ui': srv.secret };
  // ربط جهاز واحد (محامي) عبر نفس مسار التليفون الحقيقي.
  const t = await (await fetch(`${srv.base}/api/access/pairing-token`, { method: 'POST', headers: OFFICE, body: JSON.stringify({ uid: 'al9', role: 'assistant_lawyer', branchId: 'main', displayName: 'محامي واحد' }) })).json();
  const deviceId = 'dev_al9';
  const p = await (await fetch(`${srv.base}/api/access/pair-device`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ deviceId, code: String(t?.pairing?.code || t?.code || ''), token: t?.payload?.token, deviceName: 'تليفون المحامي' }) })).json();
  const token = String(p?.deviceToken || '');
  if (!token) throw new Error(`الربط فشل: ${JSON.stringify(p).slice(0, 160)}`);
  return { ...srv, OFFICE, deviceId, token };
};

const pushOlder = async (srv) => fetch(`${srv.base}/api/sync`, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json', 'x-legalai-device-id': srv.deviceId, 'x-device-id': srv.deviceId, Authorization: `Bearer ${srv.token}` },
  body: JSON.stringify({ deviceId: srv.deviceId, sessions: [{ id: 's1', caseId: 'k1', at: '2027-01-11T09:00:00.000Z', note: 'موعد الجهاز القديم', version: 2, updatedAt: new Date().toISOString(), created_by_uid: 'al9', created_by: 'محامي واحد' }] }),
});

const reviewsOf = async (srv) => {
  const r = await fetch(`${srv.base}/api/sync/reviews`, { headers: srv.OFFICE });
  return { status: r.status, body: await r.json().catch(() => ({})) };
};

const auditOf = (dir) => {
  try { return JSON.stringify(JSON.parse(fs.readFileSync(path.join(dir, '.office_sync_db.json'), 'utf8')).cases || []); } catch { return ''; }
};

let srv = null;

cell('١) جهاز واحد يبعت نسخة أقدم: البند بيتفتح في قائمة الاعتماد', async () => {
  srv = await setup('a');
  const res = await pushOlder(srv);
  const body = await res.json().catch(() => ({}));
  if (res.status !== 200) throw new Error(`الدفع رد ${res.status}`);
  const { status, body: list } = await reviewsOf(srv);
  if (status !== 200) throw new Error(`القائمة ردت ${status}`);
  const item = (list.reviews || []).find((r) => r.collection === 'sessions' && r.id === 's1');
  if (!item) {
    const disk = JSON.parse(fs.readFileSync(path.join(srv.dir, '.office_sync_db.json'), 'utf8'));
    throw new Error(`البند مش في القائمة: push=${JSON.stringify(body).slice(0, 300)} pending=${(disk.pendingApprovals || []).length} reviews=${(disk.reviews || []).length} session=${JSON.stringify(disk.sessions?.[0] || {}).slice(0, 160)}`);
  }
  const cand = (item.candidates || [])[0] || {};
  if (String(cand.deviceId) !== srv.deviceId) throw new Error(`جهاز المرشح غلط: ${cand.deviceId}`);
  const fields = cand.fields || item.fields || [];
  const titleField = fields.find((f) => f.field === 'note');
  if (!titleField) throw new Error(`مفيش فروق حقول: ${JSON.stringify(fields).slice(0, 160)}`);
  if (String(titleField.oldValue) !== 'موعد المكتب' || String(titleField.newValue) !== 'موعد الجهاز القديم') {
    throw new Error(`الفروق غلط: ${JSON.stringify(titleField)}`);
  }
  return `open · device=${cand.deviceId} · note: ${titleField.oldValue} ← ${titleField.newValue} · rejectedReasons=${JSON.stringify(body.rejectedReasons || []).slice(0, 120)}`;
});

cell('٢) البند لسه موجود بعد إعادة تشغيل المكتب', async () => {
  await stopServer();
  // بنحتفظ ببيانات الربط (deviceId/token) من قبل إعادة التشغيل — السيرفر
  // الجديد بيرجّع قاعدة ومسار وسر بس.
  const restarted = await startServer(srv.dir, await freePort());
  srv = { ...srv, ...restarted, OFFICE: { 'Content-Type': 'application/json', 'x-legalai-office-ui': restarted.secret } };
  const { body } = await reviewsOf(srv);
  const item = (body.reviews || []).find((r) => r.collection === 'sessions' && r.id === 's1');
  if (!item) throw new Error('البند اختفى بعد إعادة التشغيل');
  const pending = JSON.parse(fs.readFileSync(path.join(srv.dir, '.office_sync_db.json'), 'utf8')).pendingApprovals || [];
  // الصف إما لسه pending_review أو اتحوّل in_review وقت ما البند اتفتح — الاتنين
  // معناهم إنه محفوظ على القرص ومش ضايع.
  const stillPending = pending.filter((p) => p && ['pending_review', 'in_review'].includes(String(p.status)) && p.recordId === 's1');
  if (!stillPending.length) throw new Error('صف الاعتماد المعلّق اختفى');
  return `open بعد إعادة التشغيل · pending=${stillPending.length}`;
});

cell('٣) المكتب يعتمد: القيمة الجديدة تتطبق والقديمة في التدقيق', async () => {
  const res = await fetch(`${srv.base}/api/sync/reviews/decide`, {
    method: 'POST',
    headers: srv.OFFICE,
    body: JSON.stringify({ collection: 'sessions', id: 's1', approveDeviceId: srv.deviceId }),
  });
  const body = await res.json().catch(() => ({}));
  if (res.status !== 200 || body.status !== 'approved') {
    const item = ((await reviewsOf(srv)).body.reviews || []).find((r) => r.id === 's1');
    throw new Error(`الاعتماد فشل: ${res.status} ${JSON.stringify(body).slice(0, 120)} · item=${JSON.stringify(item || null).slice(0, 300)} · approveDeviceId=${srv.deviceId}`);
  }
  const stored = JSON.parse(fs.readFileSync(path.join(srv.dir, '.office_sync_db.json'), 'utf8'));
  const row = (stored.sessions || []).find((c) => c.id === 's1');
  if (String(row?.note) !== 'موعد الجهاز القديم') throw new Error(`القيمة ما اتطبقتش: ${row?.note}`);
  if (Number(row?.version) !== 4) throw new Error(`الإصدار ${row?.version} بدل 4`);
  const history = JSON.stringify(row?.history || row?.audit || []);
  if (!history.includes('موعد المكتب')) {
    const review = (stored.reviews || []).find((r) => r.id === 's1');
    throw new Error(`القيمة القديمة مش في التدقيق: hist=${history.slice(0, 220)} keys=${Object.keys(row || {}).join(',')} fields=${JSON.stringify(review?.fields || null).slice(0, 160)} cand=${JSON.stringify((review?.candidates || [])[0]?.row || null).slice(0, 160)}`);
  }
  const after = (await reviewsOf(srv)).body;
  if ((after.reviews || []).some((r) => r.id === 's1')) throw new Error('البند لسه مفتوح بعد الاعتماد');
  return `note=${row.note} · version=${row.version} · القديمة في التدقيق`;
});

cell('٤) الرفض: البند يتقفل «مرفوض» بالسبب والقيمة القديمة زي ما هي', async () => {
  await stopServer();
  srv = await setup('b');
  await pushOlder(srv);
  const before = JSON.parse(fs.readFileSync(path.join(srv.dir, '.office_sync_db.json'), 'utf8')).sessions.find((c) => c.id === 's1');
  const res = await fetch(`${srv.base}/api/sync/reviews/decide`, {
    method: 'POST',
    headers: srv.OFFICE,
    body: JSON.stringify({ collection: 'sessions', id: 's1', rejectBoth: true, reason: 'نسخة الجهاز أقدم من نسخة المكتب' }),
  });
  const body = await res.json().catch(() => ({}));
  if (res.status !== 200 || body.status !== 'rejected') throw new Error(`الرفض فشل: ${res.status} ${JSON.stringify(body).slice(0, 160)}`);
  const stored = JSON.parse(fs.readFileSync(path.join(srv.dir, '.office_sync_db.json'), 'utf8'));
  const row = stored.sessions.find((c) => c.id === 's1');
  if (String(row?.note) !== String(before?.note)) throw new Error(`القيمة اتغيرت بعد الرفض: ${row?.note}`);
  const decided = (stored.reviews || []).find((r) => r.id === 's1' && r.status === 'rejected');
  if (!decided) throw new Error('البند مش مقفول «مرفوض»');
  if (!String(decided.reason || '').includes('أقدم')) throw new Error(`مفيش سبب للرفض: ${decided.reason}`);
  const open = (await reviewsOf(srv)).body.reviews || [];
  if (open.some((r) => r.id === 's1')) throw new Error('البند المرفوض لسه في القائمة المفتوحة');
  return `مرفوض · السبب: ${decided.reason} · القيمة: ${row.note}`;
});

let pass = 0;
for (const c of cells) {
  try { const note = await c.fn(); pass += 1; console.log(`PASS ${c.name}${note ? ` — ${note}` : ''}`); }
  catch (err) { console.log(`FAIL ${c.name} — ${String((err && err.message) || err)}`); }
}
await stopServer();
fs.rmSync(root, { recursive: true, force: true });
console.log(`OLDER_VERSION_SINGLE_DEVICE_${pass === cells.length ? 'OK' : 'FAIL'} ${pass}/${cells.length}`);
process.exit(pass === cells.length ? 0 : 1);
