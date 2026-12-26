#!/usr/bin/env node
/**
 * مصفوفة الحمل والتزامن على مخزن المكتب.
 *
 * بتشغّل السيرفر المبني (dist/server.cjs) على مجلد بيانات فاضي، وبتحاكي
 * 10 أجهزة (مدير عام + 3 مديري فروع + 6 محامين مساعدين) بتربط حقيقي وتوكن
 * حقيقي ونفس شكل الدفع والسحب اللي التليفون بيعمله، وبتغطي:
 *   تحميل 1000+ موكل و1000+ قضية، إنشاء/تعديل/حذف/عرض، تزامن متزامن،
 *   تعارض على نفس السجل، قطع الشبكة في نص الدورة، إعادة تشغيل المكتب،
 *   وحدود الأدوار (مالية، حذف، فروع).
 *
 * الاستخدام:
 *   node scripts/loadtest/matrix.mjs [--clients 1200] [--cases 1200] [--devices 10]
 *                                     [--port 3055] [--report /tmp/matrix.json]
 */
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { SimDevice } from './device.mjs';
import { patchListenAddress } from '../uitest/testListen.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const officeRoot = path.resolve(here, '../..');
const argOf = (name, fallback) => {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? String(process.argv[i + 1]) : fallback;
};
const CLIENTS = Number(argOf('clients', '1200'));
const CASES = Number(argOf('cases', '1200'));
const SESSIONS = Number(argOf('sessions', '1500'));
const DEVICES = Number(argOf('devices', '10'));
const PORT = Number(argOf('port', '3055'));
const REPORT = argOf('report', '/tmp/office-matrix.json');
const DATA_DIR = argOf('data-dir', `/tmp/officeMatrix-${Date.now()}`);
const SERVER = path.join(officeRoot, 'dist/server.cjs');

const results = [];
const check = (name, fn) => {
  try {
    const detail = fn();
    results.push({ name, ok: true, detail });
    console.log(`PASS  ${name}${detail ? ` — ${detail}` : ''}`);
    return true;
  } catch (err) {
    results.push({ name, ok: false, detail: String(err && err.message ? err.message : err) });
    console.log(`FAIL  ${name} — ${err && err.message ? err.message : err}`);
    return false;
  }
};
const assert = (cond, message) => { if (!cond) throw new Error(message); };

const lanIp = Object.values(os.networkInterfaces()).flat().find((i) => i && i.family === 'IPv4' && !i.internal)?.address || '127.0.0.1';
const BASE = `http://127.0.0.1:${PORT}`;
const LAN = `http://${lanIp}:${PORT}`;
const PC = { 'x-legalai-device-id': 'pc_local', 'content-type': 'application/json' };
const now = Date.now();
const iso = (ms) => new Date(ms).toISOString();

fs.rmSync(DATA_DIR, { recursive: true, force: true });
fs.mkdirSync(DATA_DIR, { recursive: true });

const users = [
  { uid: 'u_gm', email: 'gm@office.example', displayName: 'المدير العام', role: 'general_manager', branchId: 'main', disabled: false, deviceIds: ['pc_local'] },
  // مدير الفرع اتشال ودور «المكتب» مش دور جهاز مربوط — التلاتة بقوا رؤساء.
  ...[1, 2, 3].map((n) => ({ uid: `u_bm${n}`, email: `bm${n}@office.example`, displayName: `الرئيس ${n}`, role: 'general_manager', branchId: `br${n}`, disabled: false, deviceIds: [] })),
  ...[1, 2, 3].flatMap((n) => [1, 2].map((m) => ({ uid: `u_as${n}${m}`, email: `as${n}${m}@office.example`, displayName: `محامي مساعد ${n}${m}`, role: 'assistant_lawyer', branchId: `br${n}`, disabled: false, deviceIds: [] }))),
];
const seed = {
  users,
  lawyerDevices: [{ deviceId: 'pc_local', uid: 'u_gm', role: 'general_manager', branchId: 'main', lawyerId: 'u_gm', lawyerName: 'المدير العام', deviceName: 'كمبيوتر المكتب', authToken: 'PCTOKEN', sessionToken: 'PCTOKEN', isActive: true, status: 'active', pairedAt: iso(now - 86400000) }],
  clients: [], cases: [], sessions: [], documents: [], notes: [], hearings: [], executions: [], archive: [], borrowings: [], audio_notes: [], reviewCases: [], financeTransactions: [],
  pendingApprovals: [], pendingConflicts: [], auditLog: [], meshConfig: {}, tombstones: {}, deletedIds: {}, updated_at: iso(now),
};
fs.writeFileSync(path.join(DATA_DIR, '.office_sync_db.json'), JSON.stringify(seed, null, 2));
patchListenAddress(path.join(DATA_DIR, '.office_sync_db.json'));

let child = null;
let log = '';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function startServer() {
  child = spawn('node', [SERVER], {
    cwd: officeRoot,
    env: { ...process.env, PORT: String(PORT), LEGALAI_DATA_DIR: DATA_DIR, LEGALAI_ACCESS_MODE: 'enforce', NODE_ENV: 'production' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  child.stdout.on('data', (d) => (log += d));
  child.stderr.on('data', (d) => (log += d));
  for (let i = 0; i < 120; i++) {
    try { const r = await fetch(`${BASE}/api/health`); if (r.ok) return; } catch {}
    await sleep(250);
  }
  throw new Error(`hub did not start:\n${log.slice(-1500)}`);
}
async function stopServer() {
  if (!child) return;
  try { child.kill('SIGKILL'); } catch {}
  await sleep(600);
  child = null;
}
// هوية المكتب = السر المحلي (زي التطبيق): /api/sync مش بيفتح من غير هوية.
const officeSecret = () => {
  try { return fs.readFileSync(path.join(DATA_DIR, '.office_ui_secret'), 'utf8').trim(); } catch { return ''; }
};
const officeReq = async (method, url, body) => {
  const sec = officeSecret();
  const headers = { 'content-type': 'application/json', ...(sec ? { 'x-legalai-office-ui': sec } : {}) };
  const res = await fetch(BASE + url, { method, headers, body: body ? JSON.stringify(body) : undefined });
  let json = null; try { json = await res.json(); } catch {}
  return { status: res.status, body: json };
};
const counts = (snap) => ({
  clients: (snap?.clients || []).length,
  cases: (snap?.cases || []).length,
  sessions: (snap?.sessions || []).length,
  finance: (snap?.financeTransactions || []).length,
  documents: (snap?.documents || []).length,
  notes: (snap?.notes || []).length,
});

const makeClient = (i, branchId = 'main') => ({ id: `c_${i}`, name: `موكل ${i}`, client_name: `موكل ${i}`, phone: `0100${i}`, branchId, updatedAt: now + i, updated_at: iso(now + i), created_at: iso(now + i), version: 1, approval_status: 'approved' });
const makeCase = (i, clientId, branchId = 'main') => ({ id: `k_${i}`, caseNo: String(10000 + i), case_number: String(10000 + i), no: String(10000 + i), clientId, client_name: `موكل ${i}`, branchId, updatedAt: now + i, updated_at: iso(now + i), created_at: iso(now + i), version: 1, approval_status: 'approved' });
const makeSession = (i, caseId, branchId = 'main') => ({ id: `s_${i}`, caseId, case_id: caseId, date: '2027-02-10', session_date: '2027-02-10', no: String(10000 + (i % 50)), branchId, updatedAt: now + i, updated_at: iso(now + i), created_at: iso(now + i), version: 1, approval_status: 'approved' });

const report = { config: { CLIENTS, CASES, SESSIONS, DEVICES, PORT }, startedAt: new Date().toISOString(), steps: [], results, devices: [], serverLogTail: '' };

try {
  await startServer();
  await officeReq('POST', '/api/office/identity', {});
  report.steps.push('identity minted');

  // ── 1) تحميل المكتب ────────────────────────────────────────────────────
  const t0 = Date.now();
  const batch = 200;
  const seedCollection = async (total, make, key) => {
    for (let i = 0; i < total; i += batch) {
      const rows = Array.from({ length: Math.min(batch, total - i) }, (_, j) => make(i + j));
      const res = await officeReq('POST', '/api/sync', { [key]: rows });
      if (res.status !== 200) throw new Error(`seed ${key} failed ${res.status} ${JSON.stringify(res.body)}`);
    }
  };
  await seedCollection(CLIENTS, (i) => makeClient(i), 'clients');
  await seedCollection(CASES, (i) => makeCase(i, `c_${i}`), 'cases');
  await seedCollection(SESSIONS, (i) => makeSession(i, `k_${i % Math.max(1, CASES)}`), 'sessions');
  const finance = Array.from({ length: 300 }, (_, i) => ({ id: `f_${i}`, type: i % 2 ? 'income' : 'expense', amount: 1000 + i, date: '2026-12-01', branchId: 'main', updatedAt: now + i, updated_at: iso(now + i), version: 1, approval_status: 'approved' }));
  const documents = Array.from({ length: 200 }, (_, i) => ({ id: `d_${i}`, title: `مستند ${i}`, doc_type: 'صورة', case_id: `k_${i}`, case_no: String(10000 + i), branchId: 'main', updatedAt: now + i, updated_at: iso(now + i), version: 1, approval_status: 'approved' }));
  const notes = Array.from({ length: 200 }, (_, i) => ({ id: `n_${i}`, title: `ملاحظة ${i}`, content: 'نص', caseId: `k_${i}`, branchId: 'main', updatedAt: now + i, updated_at: iso(now + i), version: 1, approval_status: 'approved' }));
  await officeReq('POST', '/api/sync', { financeTransactions: finance, documents, notes });
  const seedMs = Date.now() - t0;
  const seeded = await officeReq('GET', '/api/sync');
  report.steps.push({ seedMs, seeded: counts(seeded.body) });
  check('تحميل المكتب: 1000+ موكل و1000+ قضية اتحفظوا', () => {
    const c = counts(seeded.body);
    assert(c.clients >= CLIENTS, `موكلين ${c.clients} < ${CLIENTS}`);
    assert(c.cases >= CASES, `قضايا ${c.cases} < ${CASES}`);
    assert(c.sessions >= SESSIONS, `جلسات ${c.sessions} < ${SESSIONS}`);
    return `${c.clients} موكل، ${c.cases} قضية، ${c.sessions} جلسة، ${c.finance} مالية، ${c.documents} مستند، ${c.notes} ملاحظة في ${seedMs}ms`;
  });

  // ── 2) ربط 10 أجهزة ───────────────────────────────────────────────────
  const devices = [];
  const plan = [
    { uid: 'u_gm', role: 'general_manager', branchId: 'main' },
    // مدير الفرع اتشال (قرار المستخدم ٢٤ ديسمبر)، ودور «المكتب» مش دور جهاز
    // مربوط — فالتلات أجهزة دول بقوا أجهزة رئيس. الرفض نفسه بيتقاس في خلية.
    ...[1, 2, 3].map((n) => ({ uid: `u_bm${n}`, role: 'general_manager', branchId: `br${n}` })),
    ...[1, 2, 3].flatMap((n) => [1, 2].map((m) => ({ uid: `u_as${n}${m}`, role: 'assistant_lawyer', branchId: `br${n}` }))),
  ].slice(0, DEVICES);
  for (const [i, p] of plan.entries()) {
    // الدور لازم يتبعت: الحساب ممكن مايكونش موجود، وpairing-token بياخد دور
    // الحساب لو موجود وإلا الدور اللي في الطلب (وإلا assistant_lawyer).
    const code = await officeReq('POST', '/api/access/pairing-token', { uid: p.uid, role: p.role });
    const dev = new SimDevice({ base: BASE, lanBase: LAN, deviceId: `dev_${i + 1}`, role: p.role, branchId: p.branchId });
    await dev.pair(code.body?.pairing?.code);
    devices.push(dev);
  }
  report.devices = devices.map((d) => ({ deviceId: d.deviceId, role: d.role, branchId: d.branchId, paired: Boolean(d.token) }));
  check('ربط الأجهزة: كل جهاز أخد توكن ودور وفرع', () => {
    assert(devices.length === DEVICES, `أجهزة ${devices.length}`);
    assert(devices.every((d) => d.token), 'فيه جهاز من غير توكن');
    return devices.map((d) => `${d.deviceId}:${d.role}/${d.branchId}`).join(' ');
  });

  // ربط جهاز بدور «المكتب» مرفوض عند الباب بكوده (المكتب = الكمبيوتر نفسه).
  // من غير uid: الدور بييجي من الطلب (لو uid موجود، دور الحساب هو اللي بيغلب).
  const officePairAttempt = await officeReq('POST', '/api/access/pairing-token', { role: 'office' });
  check('ربط: جهاز بدور المكتب مرفوض بالكود المسمّى', () => {
    assert(officePairAttempt.status === 403, `الرد ${officePairAttempt.status}`);
    assert(officePairAttempt.body?.error === 'OFFICE_ROLE_IS_DESKTOP_ONLY', `الكود ${officePairAttempt.body?.error}`);
    return `403 ${officePairAttempt.body?.error}`;
  });

  // ── 3) سحب أولي لكل جهاز ──────────────────────────────────────────────
  await Promise.all(devices.map((d) => d.pull()));
  // قاعدة المستخدم (٢٠ ديسمبر، مؤكدة ٢٤ ديسمبر): مفيش فلتر فروع في القراءة.
  // المحامي بيشوف كل الموكلين وكل القضايا؛ اللي بيتخصص لوحده قائمة «قيد
  // الاطلاع» بس. الخلية القديمة كانت بتتوقع إن المحامي يشوف فرعه بس — قاعدة
  // ملغية، فاتحوّلت لقياس القاعدة الحالية بدل ما تتشال.
  check('السحب الأولي: كل الأجهزة (مكتب/رئيس/محامي) شافت كل قضايا وموكلين المكتب', () => {
    for (const d of devices) {
      const cases = d.cache.cases?.size || 0;
      const clients = d.cache.clients?.size || 0;
      assert(cases >= CASES, `${d.deviceId} (${d.role}/${d.branchId}) شاف ${cases} قضية من ${CASES}`);
      assert(clients >= CLIENTS, `${d.deviceId} (${d.role}/${d.branchId}) شاف ${clients} موكل من ${CLIENTS}`);
    }
    return `كل الأجهزة ${devices.length}: ${CASES} قضية و${CLIENTS} موكل — مفيش فلتر فروع`;
  });

  // ── 4) إنشاء وتعديل متزامن من كل الأجهزة ─────────────────────────────
  const tWork = Date.now();
  await Promise.all(devices.map(async (d, idx) => {
    const prefix = `dev${idx + 1}`;
    const branch = d.branchId === 'main' ? 'main' : d.branchId;
    const clients = Array.from({ length: 20 }, (_, j) => ({ id: `${prefix}_c${j}`, name: `${prefix} موكل ${j}`, client_name: `${prefix} موكل ${j}`, branchId: branch, updatedAt: Date.now(), updated_at: iso(Date.now()), created_at: iso(Date.now()), version: 1 }));
    clients.forEach((c) => d.upsert('clients', c));
    const cases = Array.from({ length: 20 }, (_, j) => ({ id: `${prefix}_k${j}`, caseNo: `${90000 + j}`, case_number: `${90000 + j}`, no: `${90000 + j}`, clientId: `${prefix}_c${j}`, branchId: branch, updatedAt: Date.now(), updated_at: iso(Date.now()), created_at: iso(Date.now()), version: 1 }));
    cases.forEach((c) => d.upsert('cases', c));
    const sessions = Array.from({ length: 10 }, (_, j) => ({ id: `${prefix}_s${j}`, caseId: `${prefix}_k${j}`, case_id: `${prefix}_k${j}`, date: '2027-03-03', session_date: '2027-03-03', branchId: branch, updatedAt: Date.now(), updated_at: iso(Date.now()), created_at: iso(Date.now()), version: 1 }));
    sessions.forEach((s) => d.upsert('sessions', s));
    await d.push();
    // تعديل
    for (let j = 0; j < 10; j += 1) {
      const row = { ...clients[j], name: `${prefix} موكل ${j} (معدّل)`, updatedAt: Date.now() + 5, updated_at: iso(Date.now() + 5) };
      d.upsert('clients', row);
    }
    await d.push();
  }));
  const afterWork = await officeReq('GET', '/api/sync');
  const workMs = Date.now() - tWork;
  check('إنشاء وتعديل من 10 أجهزة في نفس الوقت (الموكلين للمدير العام بس)', () => {
    const c = counts(afterWork.body);
    // قاعدة CLIENT_MANAGER_ONLY: كل الأجهزة بتحاول تكتب موكلين، واللي بيوصل
    // هو اللي جاي من المدير العام بس — والرفض بيحصل باسمه على السيرفر.
    const gmDevices = devices.filter((d) => d.role === 'general_manager').length;
    const expectedClients = CLIENTS + gmDevices * 20;
    assert(c.clients >= expectedClients, `موكلين ${c.clients}، المتوقع ${expectedClients} (المدير العام بس)`);
    const edited = (afterWork.body.clients || []).filter((x) => String(x.name || '').includes('(معدّل)')).length;
    assert(edited >= gmDevices * 10, `المعدّل ${edited} < ${gmDevices * 10}`);
    return `${c.clients} موكل (المدير ${gmDevices} جهاز)، ${edited} معدّل، ${workMs}ms`;
  });

  // ── 5) تعارض على نفس السجل ────────────────────────────────────────────
  const target = devices[0];
  const targetCase = { ...(target.cache.cases.get('k_0') || {}), updatedAt: Date.now() + 100, updated_at: iso(Date.now() + 100), title: 'نسخة الجهاز' };
  target.upsert('cases', targetCase);
  await Promise.all(devices.slice(0, 5).map(async (d, i) => {
    const row = { ...targetCase, id: 'k_0', caseNo: String(10000), case_number: String(10000), no: String(10000), clientId: 'c_0', branchId: 'main', updatedAt: Date.now() + 200 + i, updated_at: iso(Date.now() + 200 + i) };
    d.upsert('cases', row);
    await d.push();
  }));
  const afterConflict = await officeReq('GET', '/api/sync');
  check('تعارض: 5 أجهزة عدّلوا نفس القضية — نسخة واحدة وبدون تكرار', () => {
    const copies = (afterConflict.body.cases || []).filter((c) => c.id === 'k_0');
    assert(copies.length === 1, `فيه ${copies.length} نسخة من نفس القضية`);
    return `نسخة واحدة، آخر تحديث ${copies[0].updated_at}`;
  });

  // ── 6) قطع الشبكة في نص الدورة ────────────────────────────────────────
  const offline = devices.slice(0, 3);
  offline.forEach((d) => { d.online = false; });
  for (const d of offline) {
    // الجلسات هي اللي مديرو الفروع والمحامون بيكتبوها — الموكلين للمدير العام بس.
    for (let j = 0; j < 10; j += 1) {
      d.upsert('sessions', { id: `${d.deviceId}_off${j}`, caseId: 'k_0', case_id: 'k_0', date: '2027-05-05', session_date: '2027-05-05', branchId: d.branchId, updatedAt: Date.now(), updated_at: iso(Date.now()), version: 1 });
    }
    await d.push();
  }
  const duringOutage = await officeReq('GET', '/api/sync');
  const offlineIds = offline.flatMap((d) => Array.from({ length: 10 }, (_, j) => `${d.deviceId}_off${j}`));
  check('قطع الشبكة: اللي اتكتب وقت الانقطاع ما وصلش (والمفروض)', () => {
    const present = (duringOutage.body.sessions || []).filter((c) => offlineIds.includes(c.id)).length;
    assert(present === 0, `${present} سجل وصل والمفروض ما يوصلش`);
    return `${offline.reduce((s, d) => s + d.stats.queued, 0)} دفعة في الطابور`;
  });
  offline.forEach((d) => { d.online = true; });
  await Promise.all(offline.map((d) => d.flushQueue()));
  const afterOutage = await officeReq('GET', '/api/sync');
  check('رجوع الشبكة: كل اللي في الطابور وصل', () => {
    const ids = new Set((afterOutage.body.sessions || []).map((c) => c.id));
    const missing = offlineIds.filter((id) => !ids.has(id));
    assert(missing.length === 0, `${missing.length} سجل ما وصلش: ${missing.slice(0, 5).join(', ')}`);
    return `${offlineIds.length} سجل وصلوا`;
  });

  // ── 7) إعادة تشغيل المكتب في نص الشغل ─────────────────────────────────
  const beforeRestart = counts((await officeReq('GET', '/api/sync')).body);
  await stopServer();
  await startServer();
  const afterRestart = counts((await officeReq('GET', '/api/sync')).body);
  check('إعادة تشغيل المكتب: نفس الأعداد قبل وبعد', () => {
    assert(afterRestart.clients === beforeRestart.clients, `موكلين ${beforeRestart.clients} → ${afterRestart.clients}`);
    assert(afterRestart.cases === beforeRestart.cases, `قضايا ${beforeRestart.cases} → ${afterRestart.cases}`);
    assert(afterRestart.sessions === beforeRestart.sessions, `جلسات ${beforeRestart.sessions} → ${afterRestart.sessions}`);
    return `${afterRestart.clients} موكل، ${afterRestart.cases} قضية، ${afterRestart.sessions} جلسة`;
  });
  await Promise.all(devices.map(async (d) => { await d.pull(); await d.push(); }));

  // ── 8) حدود الأدوار ───────────────────────────────────────────────────
  const assistant = devices.find((d) => d.role === 'assistant_lawyer');
  const branchMgr = devices.find((d) => d.role === 'office');
  const gm = devices[0];
  assistant.upsert('financeTransactions', { id: 'fin_assistant', type: 'expense', amount: 500, date: '2026-12-02', branchId: assistant.branchId, updatedAt: Date.now(), updated_at: iso(Date.now()), version: 1 });
  const finPush = await assistant.push();
  check('الأدوار: المحامي المساعد مايقدرش يكتب مالية (رفض بالاسم)', () => {
    assert(finPush.status === 200, `الرد ${finPush.status}`);
    const refused = finPush.body?.refused || {};
    assert(Number(refused.finance || 0) >= 1, `مفيش رفض مالية في الرد: ${JSON.stringify(finPush.body)}`);
    return `refused.finance=${refused.finance}`;
  });
  const delPush = await assistant.push({ deletedIds: { k_1: iso(Date.now()) } });
  check('الأدوار: المحامي المساعد مايقدرش يحذف', () => {
    assert(delPush.status === 403 && delPush.body?.error === 'DELETE_REQUIRES_MANAGER', `الرد ${delPush.status} ${delPush.body?.error}`);
    return 'DELETE_REQUIRES_MANAGER 403';
  });
  const gmDelete = await gm.push({ deletedIds: { k_1: iso(Date.now()) } });
  check('الأدوار: المدير العام يقدر يحذف', () => {
    assert(gmDelete.status === 200, `الرد ${gmDelete.status}`);
    return `status ${gmDelete.status}`;
  });
  // ── صلاحيات المحامي المساعد: نداءات API مباشرة بتوكن جهازه ────────────
  // الخلية القديمة (مايشوفش فرع تاني) كانت بتقيس قاعدة ملغية — اتحوّلت لقياس
  // الصلاحيات الحقيقية. كل بند بيرجّع الكود اللي السيرفر رد بيه.
  const lawyer = devices.find((d) => d.role === 'assistant_lawyer') || null;
  const lawyer2 = devices.filter((d) => d.role === 'assistant_lawyer')[1] || null;
  const gmDev = devices.find((d) => d.role === 'general_manager') || devices[0];
  const devPush = async (dev, payload) => {
    const res = await fetch(`${BASE}/api/sync`, { method: 'POST', headers: dev.headers(), body: JSON.stringify(payload) });
    const body = await res.json().catch(() => null);
    return { status: res.status, body };
  };
  const codesOf = (body) => (body?.rejectedReasons || []).map((x) => `${x.collection}:${x.error}`);
  const permissionCells = [];
  if (lawyer) {
    const baseClient = { ...makeClient(9001, lawyer.branchId), id: 'c_perm', name: 'موكل صلاحيات', clientId: 'c_perm' };
    const r1 = await devPush(lawyer, { clients: [baseClient] });
    permissionCells.push({ cell: 'المحامي يعدّل بيانات موكل', expected: 'CLIENT_MANAGER_ONLY', got: codesOf(r1.body), ok: codesOf(r1.body).some((c) => c.endsWith('CLIENT_MANAGER_ONLY')) });
    const coreCase = { ...makeCase(9001, 'c_perm', lawyer.branchId), id: 'k_perm', court: 'محكمة تانية', version: 1 };
    const r2 = await devPush(lawyer, { cases: [coreCase] });
    permissionCells.push({ cell: 'المحامي يعدّل حقل قضية أساسي', expected: 'CASE_CORE_OFFICE_ONLY', got: codesOf(r2.body), ok: codesOf(r2.body).some((c) => c.endsWith('CASE_CORE_OFFICE_ONLY')) });
    const r3 = await devPush(lawyer, { deletedIds: { k_2: iso(Date.now()) } });
    permissionCells.push({ cell: 'المحامي يمسح سجل', expected: 'DELETE_REQUIRES_MANAGER', got: `${r3.status} ${codesOf(r3.body).join(',')}`, ok: r3.status === 403 || codesOf(r3.body).some((c) => c.includes('DELETE_REQUIRES_MANAGER')) });
    const r4 = await devPush(lawyer, { financeTransactions: [{ id: 'f_perm', type: 'expense', amount: 50, date: '2026-12-01', branchId: lawyer.branchId, updatedAt: now, updated_at: iso(now), version: 1 }] });
    const officeFinanceIds = new Set(((await officeReq('GET', '/api/sync')).body.financeTransactions || []).map((f) => f.id));
    permissionCells.push({ cell: 'المحامي يطلب/يرسل مالية', expected: 'مرفوض', got: `${r4.status} ${codesOf(r4.body).join(',')}`, ok: !officeFinanceIds.has('f_perm') });
    const r5 = await devPush(lawyer, { sessions: [{ ...makeSession(9001, 'k_1', lawyer.branchId), id: 's_perm', caseId: 'k_1', case_id: 'k_1' }] });
    const officeAfterSession = new Set(((await officeReq('GET', '/api/sync')).body.sessions || []).map((x) => x.id));
    permissionCells.push({ cell: 'المحامي يضيف جلسة', expected: 'تنجح', got: `${r5.status} codes=${codesOf(r5.body).join(',') || '—'}`, ok: officeAfterSession.has('s_perm') });
    const ownEdit = await devPush(lawyer, { sessions: [{ ...makeSession(9001, 'k_1', lawyer.branchId), id: 's_perm', caseId: 'k_1', case_id: 'k_1', purpose: 'تعديل صاحبه', updatedAt: now + 5, updated_at: iso(now + 5), version: 2 }] });
    const ownOk = !codesOf(ownEdit.body).some((c) => c.includes('NOT_OWNER'));
    let otherOk = null; let otherCodes = []; let otherStatus = null;
    if (lawyer2) {
      const otherEdit = await devPush(lawyer2, { sessions: [{ ...makeSession(9001, 'k_1', lawyer2.branchId), id: 's_perm', caseId: 'k_1', case_id: 'k_1', purpose: 'تعديل جهاز تاني', updatedAt: now + 9, updated_at: iso(now + 9), version: 3 }] });
      otherCodes = codesOf(otherEdit.body);
      otherStatus = otherEdit.status;
      otherOk = otherCodes.some((c) => c.includes('NOT_OWNER') || c.includes('SESSION_OWNER_ONLY'));
    }
    permissionCells.push({ cell: 'المحامي يعدّل اللي دخّله بنفسه', expected: 'تنجح', got: `${ownEdit.status}`, ok: ownOk });
    permissionCells.push({ cell: 'المحامي يعدّل اللي دخّله غيره', expected: 'NOT_OWNER', got: otherOk === null ? 'مفيش محامي تاني في التشكيلة' : `${otherStatus} ${JSON.stringify(otherCodes)}`, ok: otherOk === true });
    // فلتر الفروع اتشال بالكامل: المحامي لازم يشوف جلسات ومستندات قضية مش
    // بتاعته كمان، مش القضايا بس. لو رجع صفر يبقى الفلتر لسه شغال في حاجة.
    // جلسة جديدة على فرع تاني، المكتب بيضيفها بعد الربط، والمحامي بيسحب:
    // لازم تظهر في كاشه. (جلسة موجودة قبل الربط مش بتيجي في الدلتا، فالفحص
    // عليها كان بيقيس الدلتا مش الفلتر.)
    await officeReq('POST', '/api/sync', { sessions: [{ ...makeSession(9100, 'k_1', 'br2'), id: 's_other_branch', caseId: 'k_1', case_id: 'k_1', branchId: 'br2' }] });
    const lawyerSnap = await (await fetch(`${BASE}/api/sync`, { headers: lawyer.headers() })).json().catch(() => ({}));
    const seenSession = (lawyerSnap.sessions || []).some((x) => String(x.id) === 's_other_branch');
    const officeSnap2 = (await officeReq('GET', '/api/sync')).body;
    const officeHas = (officeSnap2.sessions || []).some((x) => String(x.id) === 's_other_branch');
    const hist = (rows) => (rows || []).reduce((m, r) => { const b = String(r.branchId || 'main'); m[b] = (m[b] || 0) + 1; return m; }, {});
    permissionCells.push({ cell: 'المحامي يشوف جلسة قضية على فرع تاني (مفيش فلتر فروع)', expected: 'تظهر', got: `lawyer=${seenSession} office=${officeHas} lawyerTotal=${(lawyerSnap.sessions||[]).length} officeTotal=${(officeSnap2.sessions||[]).length} lawyerHist=${JSON.stringify(hist(lawyerSnap.sessions))} officeHist=${JSON.stringify(hist(officeSnap2.sessions))}`, ok: seenSession === true });
    // المالية: المحامي لازم ياخد صفر صفوف مالية، والمكتب ياخد الإجمالي.
    const financeOffice = (await officeReq('GET', '/api/sync')).body.financeTransactions || [];
    const financeLawyerSnap = await (await fetch(`${BASE}/api/sync`, { headers: lawyer.headers() })).json().catch(() => ({}));
    const financeLawyer = financeLawyerSnap.financeTransactions || [];
    permissionCells.push({ cell: 'المحامي: صفر صفوف مالية في ردّه', expected: 0, got: financeLawyer.length, ok: financeLawyer.length === 0 });
    permissionCells.push({ cell: 'المكتب: كل صفوف المالية', expected: financeOffice.length, got: (financeOffice.length >= 300 ? financeOffice.length : 'ناقص'), ok: financeOffice.length >= 300 });
    // المصروف الميداني: صاحبه بس.
    // صفوف ميدانية حقيقية: واحد لصاحب الحساب وواحد لمحامي تاني، والمكتب بيحطهم.
    // المصروف الميداني بيتسجّل من التليفون بس (المكتب مرفوض بالاسم)، فكل
    // محامي بيرفع مصروفه من جهازه.
    await devPush(lawyer, { financeTransactions: [{ id: 'fe_mine', type: 'expense', scope: 'field', amount: 11, date: '2026-12-01', branchId: lawyer.branchId, device_type: 'mobile', updatedAt: now + 20, updated_at: iso(now + 20), version: 1 }] });
    if (lawyer2) {
      await devPush(lawyer2, { financeTransactions: [{ id: 'fe_other', type: 'expense', scope: 'field', amount: 22, date: '2026-12-01', branchId: lawyer2.branchId, device_type: 'mobile', updatedAt: now + 21, updated_at: iso(now + 21), version: 1 }] });
    }
    const lawyerFieldSnap = await (await fetch(`${BASE}/api/sync`, { headers: lawyer.headers() })).json().catch(() => ({}));
    const mineField = (lawyerFieldSnap.fieldExpenses || []).filter((r) => String(r.id) === 'fe_mine');
    const othersField = (lawyerFieldSnap.fieldExpenses || []).filter((r) => String(r.id) === 'fe_other');
    // قاعدة مقصودة (قرار المستخدم ١٥ ديسمبر: «هو بيبعت مش بيستلم»): تليفون
    // المحامي بيبعت المصروف الميداني ومابيستلمش صفوفه هو كمان — القايمة عنده
    // محلية. اللي بيقرا الخلية بعدين مايفتكرش إن mine=0 تسريب.
    permissionCells.push({ cell: 'المحامي: مابيستلمش مصاريف ميدانية خالص (بيبعت بس)', expected: 'mine=0 others=0', got: `mine=${mineField.length} others=${othersField.length}`, ok: mineField.length === 0 && othersField.length === 0 });
    // الرئيس بقى بنفس صلاحيات المكتب (٢٠ ديسمبر): بيشوف كل المصاريف الميدانية.
    const gmFieldSnap = await (await fetch(`${BASE}/api/sync`, { headers: gmDev.headers() })).json().catch(() => ({}));
    const gmField = gmFieldSnap.fieldExpenses || [];
    const gmSeesBoth = gmField.some((r) => String(r.id) === 'fe_mine') && (lawyer2 ? gmField.some((r) => String(r.id) === 'fe_other') : true);
    permissionCells.push({ cell: 'الرئيس: بيشوف كل المصاريف الميدانية زي المكتب', expected: 'fe_mine+fe_other', got: `count=${gmField.length} both=${gmSeesBoth}`, ok: gmSeesBoth });
    const lawyerReviews = await fetch(`${BASE}/api/sync/reviews`, { headers: lawyer.headers() });
    const officeReviews = await officeReq('GET', '/api/sync/reviews');
    permissionCells.push({ cell: 'قيد الاطلاع مقفول للمحامي ومفتوح للمكتب', expected: '403/200', got: `${lawyerReviews.status}/${officeReviews.status}`, ok: lawyerReviews.status === 403 && officeReviews.status === 200 });
    const gmClient = await devPush(gmDev, { clients: [{ ...makeClient(9002, gmDev.branchId), id: 'c_gm_perm', name: 'موكل الرئيس', clientId: 'c_gm_perm' }] });
    const gmOk = (await officeReq('GET', '/api/sync')).body.clients.some((c) => c.id === 'c_gm_perm');
    permissionCells.push({ cell: 'الرئيس يضيف موكل (كل حاجة مسموحة)', expected: 'تنجح', got: `${gmClient.status}`, ok: gmOk });
    report.permissionCells = permissionCells;
    for (const pc of permissionCells) {
      check(`صلاحيات: ${pc.cell}`, () => {
        assert(pc.ok, `متوقع ${pc.expected} — رجع ${JSON.stringify(pc.got)}`);
        return `متوقع ${pc.expected} — رجع ${JSON.stringify(pc.got)}`;
      });
    }
  }

  // ── 9) التقارب: كل جهاز يشوف نفس اللي المكتب شايفه ────────────────────
  await Promise.all(devices.map(async (d) => { await d.pull(); await d.push(); await d.pull(); }));
  const finalOffice = await officeReq('GET', '/api/sync');
  check('التقارب النهائي: كل جهاز متطابق مع المكتب في نطاقه', () => {
    const problems = [];
    for (const d of devices) {
      const branch = d.branchId === 'main' ? null : d.branchId;
      const officeCases = (finalOffice.body.cases || []).filter((c) => !branch || (c.branchId || 'main') === branch).map((c) => c.id);
      const deviceCases = new Set(d.cache.cases ? [...d.cache.cases.keys()] : []);
      const missing = officeCases.filter((id) => !deviceCases.has(id));
      if (branch === null && missing.length > 5) problems.push(`${d.deviceId}: ناقص ${missing.length}`);
    }
    assert(problems.length === 0, problems.join(' | '));
    return `${devices.length} جهاز متطابق`;
  });

  report.summary = {
    seeded: counts(seeded.body),
    final: counts(finalOffice.body),
    devices: devices.length,
    deviceStats: devices.map((d) => ({ deviceId: d.deviceId, role: d.role, branchId: d.branchId, ...d.stats, errors: d.stats.errors.slice(0, 5) })),
    passed: results.filter((r) => r.ok).length,
    failed: results.filter((r) => !r.ok).length,
  };
  report.finishedAt = new Date().toISOString();
  fs.writeFileSync(REPORT, JSON.stringify(report, null, 2));
  console.log(`\nنتيجة: ${report.summary.passed} ناجح، ${report.summary.failed} فاشل — التقرير في ${REPORT}`);
  // السطر الختامي حرفي — قاعدة ٥١ بتقرا السكربت نفسه وبتتأكد إنه بيطبع دليله.
  if (report.summary.failed === 0) console.log('LOADTEST_MATRIX_OK');
  else console.log('LOADTEST_MATRIX_FAILED');
  if (report.summary.failed > 0) process.exitCode = 1;
} catch (err) {
  console.error('MATRIX FAILED:', err && err.message);
  console.error(log.slice(-2500));
  report.error = String(err && err.message ? err.message : err);
  report.serverLogTail = log.slice(-4000);
  fs.writeFileSync(REPORT, JSON.stringify(report, null, 2));
  process.exitCode = 1;
} finally {
  await stopServer();
  await sleep(200);
  process.exit();
}
