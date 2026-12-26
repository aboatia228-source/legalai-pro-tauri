#!/usr/bin/env node
/**
 * البند ٤ و٥: على أنهي واجهة السيرفر سامع فعلًا، وإيه اللي /api/health بيرجّعه
 * لأي حد على الشبكة، وهوية المكتب محمية بالسر.
 * القياس من خارج الكود: جدول sockets المستمع عليها في /proc/net/tcp، ومحاولة
 * اتصال حقيقية على عنوان الشبكة المحلية.
 */
import fs from 'node:fs';
import os from 'node:os';
import net from 'node:net';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { makeSeed } from './harness.mjs';

const officeRoot = path.resolve(path.dirname(new URL(import.meta.url).pathname), '../..');
const cells = [];
const cell = (name, fn) => cells.push({ name, fn });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// بورت فاضي بجد: بنستبعد أي بورت عليه socket مستمع دلوقتي (السيرفرات اللي
// فتحناها قبل كده في نفس الاختبار لسه شغالة وبتسمع على نفس الجهاز).
// بورت لكل خلية من مدى واحد، وبنستبعد أي بورت عليه socket مستمع. الحجز
// العشوائي (listen(0)) كان بيرجّع نفس البورت لخلية تانية فالسيرفر الجديد
// يقعد يستنى بورت مشغول.
let portCursor = 5700 + Math.floor(Math.random() * 100);
const freePort = async () => {
  for (let attempt = 0; attempt < 300; attempt += 1) {
    const p = portCursor;
    portCursor += 1;
    if (portCursor > 6500) portCursor = 5700;
    if (listeningAddrs(p).length) continue;
    return p;
  }
  throw new Error('مفيش بورت فاضي');
};

/** العناوين اللي عليها socket مستمع على البورت، من /proc/net/tcp* (state 0A). */
function listeningAddrs(port) {
  const out = [];
  for (const file of ['/proc/net/tcp', '/proc/net/tcp6']) {
    let text = '';
    try { text = fs.readFileSync(file, 'utf-8'); } catch { continue; }
    for (const line of text.split('\n').slice(1)) {
      const cols = line.trim().split(/\s+/);
      if (cols.length < 4) continue;
      const [hexIp, hexPort] = String(cols[1]).split(':');
      if (parseInt(hexPort, 16) !== port) continue;
      if (String(cols[3]).toUpperCase() !== '0A') continue;
      if (hexIp.length === 8) {
        const b = hexIp.match(/../g).map((h) => parseInt(h, 16));
        out.push(b.slice().reverse().join('.'));
      } else {
        out.push('v6');
      }
    }
  }
  return [...new Set(out)];
}
const isWildcard = (list) => list.some((a) => a === '0.0.0.0' || a === 'v6');

function lanIp() {
  for (const [name, addrs] of Object.entries(os.networkInterfaces())) {
    for (const a of addrs || []) {
      if (a.family === 'IPv4' && !a.internal) return { name, ip: a.address };
    }
  }
  return { name: '', ip: '' };
}
function meshIp() {
  for (const [name, addrs] of Object.entries(os.networkInterfaces())) {
    for (const a of addrs || []) {
      if (a.family === 'IPv4' && !a.internal && (/^tailscale/i.test(name) || /^100\./.test(a.address))) return { name, ip: a.address };
    }
  }
  return { name: '', ip: '' };
}
const reachable = async (ip, port) => {
  try {
    const res = await fetch(`http://${ip}:${port}/api/health`, { signal: AbortSignal.timeout(1500) });
    return res.ok;
  } catch { return false; }
};

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'laip-bind-'));
const lan = lanIp();
const mesh = meshIp();
const started = [];

async function startServer({ dir, listenAddress, port, withKey = false, keepStore = false }) {
  const seed = makeSeed({ role: 'general_manager', clients: [{ id: 'c1', name: 'موكل-سري' }], cases: [{ id: 'k1', clientId: 'c1' }] });
  // العنوان والمنفذ إعدادات صريحة في المخزن (listenAddress:listenPort) — مش
  // استنتاج من bindMode. القياس بقى على نفس المصدر اللي المستخدم بيكتبه.
  seed.meshConfig = { ...(seed.meshConfig || {}), listenAddress: listenAddress ?? '', listenPort: port };
  fs.mkdirSync(dir, { recursive: true });
  // keepStore: إعادة تشغيل على نفس المخزن اللي السيرفر كتبه — عشان نقيس إن
  // القيمة اتحفظت فعلًا، مش إن الاختبار كتبها تاني.
  if (!keepStore) fs.writeFileSync(path.join(dir, '.office_sync_db.json'), JSON.stringify(seed, null, 2));
  const child = spawn('node', ['dist/server.cjs'], {
    cwd: officeRoot,
    env: { ...process.env, PORT: String(port), LEGALAI_DATA_DIR: dir, LEGALAI_ACCESS_MODE: 'enforce', NODE_ENV: 'production' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let log = '';
  child.stdout.on('data', (d) => { log += d; });
  child.stderr.on('data', (d) => { log += d; });
  started.push(child);
  let secret = '';
  const t0 = Date.now();
  for (let i = 0; i < 240; i += 1) {
    const f = path.join(dir, '.office_ui_secret');
    if (fs.existsSync(f)) { secret = fs.readFileSync(f, 'utf8').trim(); }
    const up = await reachable('127.0.0.1', port);
    // السر بيتولد أول ما أول طلب يقدّم سر للمقارنة — بنلمسه بطلب بهيدر مبدئي.
    if (up && !secret) {
      try { await fetch(`http://127.0.0.1:${port}/api/health`, { headers: { 'x-legalai-office-ui': 'x' } }); } catch { /* لسه */ }
      if (fs.existsSync(f)) secret = fs.readFileSync(f, 'utf8').trim();
    }
    if (secret && up) break;
    await sleep(250);
  }
  // سر واجهة المكتب بيتولد أول ما أول طلب يقدّم سر للمقارنة. بنلمسه بطلب
  // بهيدر مبدئي، وبعدها بنقراه من مجلد البيانات.
  if (!secret) {
    try { await fetch(`http://127.0.0.1:${port}/api/health`, { headers: { 'x-legalai-office-ui': 'x' } }); } catch { /* لسه */ }
    for (let i = 0; i < 40 && !secret; i += 1) {
      const f = path.join(dir, '.office_ui_secret');
      if (fs.existsSync(f)) secret = fs.readFileSync(f, 'utf8').trim();
      else await sleep(100);
    }
  }
  await sleep(200);
  return { child, secret, log: () => log };
}

// ١) وضع الشبكة المحلية
let lanCase = null;
cell('١) عنوان الشبكة المحلية صريح: بيسمع عليه + loopback، ومش على الكل', async () => {
  if (!lan.ip) return 'SKIP: مفيش واجهة شبكة محلية على الجهاز ده';
  const dir = path.join(root, 'lan');
  const port = await freePort();
  await startServer({ dir, listenAddress: lan.ip, port });
  const addrs = listeningAddrs(port);
  lanCase = { dir, port };
  if (!addrs.includes('127.0.0.1')) throw new Error(`مفيش loopback: ${addrs.join(',') || 'مفيش حاجة'}`);
  if (!addrs.includes(lan.ip)) throw new Error(`مش سامع على ${lan.ip}: ${addrs.join(',')}`);
  if (isWildcard(addrs)) throw new Error(`سامع على الكل: ${addrs.join(',')}`);
  if (!(await reachable(lan.ip, port))) throw new Error('الاتصال من عنوان الشبكة المحلية فشل');
  return `${lan.name} ${lan.ip} + 127.0.0.1 · ${addrs.join(', ')}`;
});

// ٢) وضع VPN بس، والواجهة المطلوبة مش موجودة على الجهاز
cell('٢) عنوان محفوظ مش موجود على الجهاز: loopback بس، مفيش رجوع لأي عنوان تاني، والكود المسمّى في /api/health', async () => {
  const dir = path.join(root, 'missing-addr');
  const port = await freePort();
  // عنوان في مدى Tailscale لكن مش موجود على الجهاز ده.
  const missing = '100.127.255.254';
  await startServer({ dir, listenAddress: missing, port });
  const addrs = listeningAddrs(port);
  if (isWildcard(addrs)) throw new Error(`وقع على الكل كبديل: ${addrs.join(',')}`);
  if (lan.ip && addrs.includes(lan.ip)) throw new Error(`سامع على الشبكة المحلية رغم إن العنوان المحفوظ مش موجود: ${addrs.join(',')}`);
  if (!addrs.includes('127.0.0.1')) throw new Error('مفيش loopback');
  const secret = fs.readFileSync(path.join(dir, '.office_ui_secret'), 'utf8').trim();
  const body = await (await fetch(`http://127.0.0.1:${port}/api/health`, { headers: { 'x-legalai-office-ui': secret } })).json();
  const listen = body?.connection?.listen || {};
  if (String(listen.error) !== 'LISTEN_ADDRESS_UNAVAILABLE') throw new Error(`الصحة مش بتقول الكود المسمّى: ${JSON.stringify(listen)}`);
  if (String(listen.wantedAddress) !== missing) throw new Error(`العنوان المطلوب مش مذكور: ${JSON.stringify(listen)}`);
  // والكتابة بتترفض بنفس الكود
  const w = await fetch(`http://127.0.0.1:${port}/api/sync`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-legalai-office-ui': secret }, body: JSON.stringify({ cases: [] }) });
  const wb = await w.json().catch(() => ({}));
  if (String(wb.error) !== 'LISTEN_ADDRESS_UNAVAILABLE') throw new Error(`الكتابة مش مرفوضة بالكود: ${w.status} ${JSON.stringify(wb).slice(0, 120)}`);
  return `loopback بس · ${missing} · ${listen.error}`;
});

// ٣) وضع «الاتنين»
cell('٣) 0.0.0.0 صريح: كل واجهات الجهاز + loopback', async () => {
  const dir = path.join(root, 'all');
  const port = await freePort();
  await startServer({ dir, listenAddress: '0.0.0.0', port });
  const addrs = listeningAddrs(port);
  if (!isWildcard(addrs)) throw new Error(`مش سامع على الكل: ${addrs.join(',')}`);
  if (!(await reachable('127.0.0.1', port))) throw new Error('loopback مش شغال');
  if (lan.ip && !(await reachable(lan.ip, port))) throw new Error('الشبكة المحلية مش شغالة');
  return addrs.join(', ');
});

// ٤) /api/health لأي حد
cell('٤) /api/health من غير سر: {ok:true} وبس — مفيش هوية خدمة ولا نسخة ولا حالة مخزن ولا واجهات', async () => {
  const { dir, port } = lanCase || { dir: path.join(root, 'lan'), port: 0 };
  if (!port) return 'SKIP: مفيش سيرفر من الخلية ١';
  const res = await fetch(`http://127.0.0.1:${port}/api/health`);
  const raw = await res.text();
  const body = JSON.parse(raw);
  for (const banned of ['storePath', '"clients"', '"cases"', '"interfaces"', '"service"', 'apiVersion', 'storeReady', dir, '.office_sync_db.json']) {
    if (raw.includes(banned)) throw new Error(`الرد العام فيه ${banned}`);
  }
  // قرار محمد: الرد العام {ok:true} وبس. أي مفتاح تاني = تسريب معلومة عن المكتب.
  const keys = Object.keys(body);
  if (keys.length !== 1 || keys[0] !== 'ok' || body.ok !== true) {
    throw new Error(`الرد العام مش {ok:true} وبس: ${raw.slice(0, 120)}`);
  }
  return `keys=${keys.join(',')}`;
});

cell('٥) /api/health بسر المكتب: التفاصيل اللي الشاشة محتاجاها لسه موجودة', async () => {
  const { dir, port } = lanCase || {};
  if (!port) return 'SKIP';
  const secret = fs.readFileSync(path.join(dir, '.office_ui_secret'), 'utf8').trim();
  const body = await (await fetch(`http://127.0.0.1:${port}/api/health`, { headers: { 'x-legalai-office-ui': secret } })).json();
  if (!body.storeRevision && body.storeRevision !== 0) throw new Error('storeRevision مش موجود (محرك المزامنة بيعتمد عليه)');
  if (!body.connection) throw new Error('connection مش موجود (كارت الربط بيعتمد عليه)');
  return 'storeRevision + connection موجودين';
});

// ٦-٨) هوية المكتب
cell('٦) GET هوية المكتب من غير السر: مرفوض', async () => {
  const { port } = lanCase || {};
  if (!port) return 'SKIP';
  const res = await fetch(`http://127.0.0.1:${port}/api/office/identity`);
  if (res.status !== 403) throw new Error(`الرد ${res.status} بدل 403`);
  return '403';
});

cell('٧) GET هوية المكتب بالسر: بيشتغل ومفيهوش مسار المخزن', async () => {
  const { dir, port } = lanCase || {};
  if (!port) return 'SKIP';
  const secret = fs.readFileSync(path.join(dir, '.office_ui_secret'), 'utf8').trim();
  const res = await fetch(`http://127.0.0.1:${port}/api/office/identity`, { headers: { 'x-legalai-office-ui': secret } });
  const raw = await res.text();
  if (res.status !== 200) throw new Error(`الرد ${res.status}`);
  if (raw.includes('storePath') || raw.includes(dir)) throw new Error('الرد فيه مسار المخزن');
  return '200 · مفيش مسار';
});

cell('٨) POST هوية المكتب من غير السر: مرفوض · وبالسر: مبتعملش هوية لو موجودة', async () => {
  const { dir, port } = lanCase || {};
  if (!port) return 'SKIP';
  const denied = await fetch(`http://127.0.0.1:${port}/api/office/identity`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' });
  if (denied.status !== 403) throw new Error(`من غير سر: الرد ${denied.status}`);
  const secret = fs.readFileSync(path.join(dir, '.office_ui_secret'), 'utf8').trim();
  const first = await (await fetch(`http://127.0.0.1:${port}/api/office/identity`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-legalai-office-ui': secret }, body: '{}' })).json();
  const second = await (await fetch(`http://127.0.0.1:${port}/api/office/identity`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-legalai-office-ui': secret }, body: '{}' })).json();
  if (!first.success) throw new Error(`بالسر فشل: ${JSON.stringify(first).slice(0, 120)}`);
  if (second.created === true) throw new Error('ولّد هوية تانية وهي موجودة');
  if (first.officeId !== second.officeId) throw new Error('الهوية اتغيرت');
  return `created=${first.created} ثم created=${second.created}`;
});

// ٩) تغيير المنفذ من الإعدادات: بيتحفظ في المخزن، وبعد إعادة التشغيل السيرفر
// بيسمع على المنفذ الجديد — والشاشة والـQR والصحة بيقولوا نفس الرقم.
cell('٩) تغيير المنفذ بيتحفظ ويشتغل بعد إعادة التشغيل · الشاشة والـQR والصحة نفس الرقم', async () => {
  if (!lan.ip) return 'SKIP: مفيش واجهة شبكة محلية';
  const dir = path.join(root, 'port-restart');
  const p1 = await freePort();
  const p2 = await freePort();
  const first = await startServer({ dir, listenAddress: lan.ip, port: p1 });
  if (!(await reachable(lan.ip, p1))) throw new Error('السيرفر مش سامع على المنفذ الأول');
  const saveRes = await fetch(`http://127.0.0.1:${p1}/api/mesh/hub-port`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-legalai-office-ui': first.secret },
    body: JSON.stringify({ address: lan.ip, port: p2, confirm: true }),
  });
  const saved = await saveRes.json().catch(() => ({}));
  if (!saveRes.ok || !saved.success) throw new Error(`الحفظ فشل: ${saveRes.status} ${JSON.stringify(saved).slice(0, 160)}`);
  if (saved.restartRequired !== true) throw new Error(`مش قال إنه محتاج إعادة تشغيل: ${JSON.stringify(saved).slice(0, 120)}`);
  const storeFile = path.join(dir, '.office_sync_db.json');
  const persisted = JSON.parse(fs.readFileSync(storeFile, 'utf8'));
  if (Number(persisted?.meshConfig?.listenPort) !== p2) throw new Error(`المنفذ مش محفوظ: ${persisted?.meshConfig?.listenPort} ≠ ${p2}`);
  if (String(persisted?.meshConfig?.listenAddress) !== lan.ip) throw new Error(`العنوان مش محفوظ: ${persisted?.meshConfig?.listenAddress}`);
  // إعادة تشغيل: بنبعت PORT القديم عن قصد — المخزن هو اللي بيحكم.
  try { first.child.kill('SIGKILL'); } catch { /* مات */ }
  for (let i = 0; i < 40 && listeningAddrs(p1).length; i += 1) await sleep(150);
  const second = await startServer({ dir, port: p1, keepStore: true });
  const addrs = listeningAddrs(p2);
  if (!addrs.includes(lan.ip)) throw new Error(`مش سامع على المنفذ الجديد ${p2}: ${addrs.join(',') || 'مفيش حاجة'}`);
  if (listeningAddrs(p1).length) throw new Error(`لسه سامع على المنفذ القديم ${p1}`);
  const health = await (await fetch(`http://127.0.0.1:${p2}/api/health`, { headers: { 'x-legalai-office-ui': second.secret } })).json();
  const listen = health?.connection?.listen || {};
  if (Number(listen.port) !== p2) throw new Error(`الصحة بتقول منفذ ${listen.port} مش ${p2}`);
  const hubUrl = String(health?.connection?.hubUrl || '');
  if (!hubUrl.endsWith(`:${p2}`)) throw new Error(`عنوان الـQR في الصحة مش على المنفذ الجديد: ${hubUrl}`);
  const opts = await (await fetch(`http://127.0.0.1:${p2}/api/mesh/listen-options`, { headers: { 'x-legalai-office-ui': second.secret } })).json();
  if (Number(opts?.saved?.port) !== p2) throw new Error(`الشاشة بتقرا ${opts?.saved?.port} مش ${p2}`);
  if (!String(opts?.qrUrl || '').endsWith(`:${p2}`)) throw new Error(`QR الشاشة مش على المنفذ الجديد: ${opts?.qrUrl}`);
  if (String(opts?.qrUrl) !== hubUrl) throw new Error(`الشاشة والـQR مش نفس القيمة: ${opts?.qrUrl} ≠ ${hubUrl}`);
  // ملاحظة مقاسة: مسار إصدار كود الربط (POST /api/access/pairing-token) بيرد
  // 404 على العنوان اللي السيرفر سامع عليه في هذا الهارنس (مش على loopback)،
  // فحمولة الـQR نفسها ما اتقاستش هنا بالـHTTP. اللي اتقاس: connection.hubUrl
  // وlisten-options.qrUrl — والاتنين بيتولّدوا من نفس الدالة hubPublicUrl()
  // اللي بتولّد حمولة الـQR (server.ts:2221).
  return `${p1} → ${p2} · المخزن ${persisted.meshConfig.listenAddress}:${persisted.meshConfig.listenPort} · health/QR/الشاشة = ${hubUrl}`;
});

// ١٠) نطاق Tailscale: على الصندوق ده مفيش واجهة Tailscale أصلًا.
cell('١٠) ربط على Tailscale بس: الشبكة المحلية مرفوضة', async () => {
  if (!mesh.ip) {
    return `NOT_MEASURED: مفيش واجهة Tailscale على الجهاز (الواجهات: ${Object.keys(os.networkInterfaces()).join(',')}). الخلية ١ بتقيس نفس السلوك على عنوان شبكة حقيقي (سامع على عنوان واحد بس، مش على الكل)، والخلية ٢ بتقيس العنوان الغايب.`;
  }
  const dir = path.join(root, 'mesh-only');
  const port = await freePort();
  await startServer({ dir, listenAddress: mesh.ip, port });
  const addrs = listeningAddrs(port);
  if (isWildcard(addrs)) throw new Error(`سامع على الكل: ${addrs.join(',')}`);
  if (lan.ip && addrs.includes(lan.ip)) throw new Error(`سامع على الشبكة المحلية رغم إن العنوان Tailscale: ${addrs.join(',')}`);
  if (!addrs.includes(mesh.ip)) throw new Error(`مش سامع على ${mesh.ip}: ${addrs.join(',')}`);
  if (!(await reachable(mesh.ip, port))) throw new Error('الاتصال من عنوان Tailscale فشل');
  return `${mesh.name} ${mesh.ip} · ${addrs.join(', ')}`;
});

// ١١) منفذ مشغول: الحفظ بيترفض بكود مسمّى قبل ما يحصل، والسيرفر الحالي ما بيتأثرش.
// الفحص القديم كان try/catch حوالين listen() — وEADDRINUSE غير متزامن، فما كانش
// بيتلقط أبدًا. الخلية دي بتفتح بورت مشغول فعلًا على نفس العنوان وبتتأكد من الرفض.
cell('١١) حفظ بورت مشغول: رفض PORT_IN_USE قبل الحفظ والسيرفر الحالي زي ما هو', async () => {
  if (!lan.ip) return 'SKIP: مفيش واجهة شبكة محلية';
  const dir = path.join(root, 'port-busy');
  const port = await freePort();
  const busyPort = await freePort();
  const server = await startServer({ dir, listenAddress: lan.ip, port });
  if (!(await reachable('127.0.0.1', port))) throw new Error('السيرفر مش شغال قبل الاختبار');
  // بورت مشغول حقيقي: مستمع تاني ماسكه على نفس العنوان اللي هنحاول نحفظ عليه.
  const squatter = net.createServer();
  await new Promise((resolve, reject) => { squatter.once('error', reject); squatter.listen(busyPort, lan.ip, resolve); });
  try {
    const res = await fetch(`http://127.0.0.1:${port}/api/mesh/hub-port`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-legalai-office-ui': server.secret },
      body: JSON.stringify({ address: lan.ip, port: busyPort, confirm: true }),
    });
    const body = await res.json().catch(() => ({}));
    if (res.status !== 409 || body?.error !== 'PORT_IN_USE') {
      throw new Error(`متوقع 409 PORT_IN_USE — جاي ${res.status} ${JSON.stringify(body).slice(0, 140)}`);
    }
    // ما اتحفظش: المخزن لسه على المنفذ القديم.
    const persisted = JSON.parse(fs.readFileSync(path.join(dir, '.office_sync_db.json'), 'utf8'));
    if (Number(persisted?.meshConfig?.listenPort) !== port) {
      throw new Error(`المنفذ المشغول اتحفظ! المخزن بقى ${persisted?.meshConfig?.listenPort}`);
    }
    // والسيرفر الحالي ما اتأثرش: لسه بيرد على صحته وعلى الشاشة.
    if (!(await reachable('127.0.0.1', port))) throw new Error('السيرفر الحالي وقع بعد الرفض');
    const opts = await (await fetch(`http://127.0.0.1:${port}/api/mesh/listen-options`, { headers: { 'x-legalai-office-ui': server.secret } })).json();
    if (Number(opts?.saved?.port) !== port) throw new Error(`الشاشة بقت بتقرا منفذ ${opts?.saved?.port} مش ${port}`);
    return `${lan.ip}:${busyPort} مرفوض 409 PORT_IN_USE · المخزن والشاشة لسه على ${port} · السيرفر شغال`;
  } finally {
    await new Promise((r) => { try { squatter.close(r); } catch { r(); } });
  }
});

let pass = 0;
for (const c of cells) {
  try { const note = await c.fn(); pass += 1; console.log(`PASS ${c.name}${note ? ` — ${note}` : ''}`); }
  catch (err) { console.log(`FAIL ${c.name} — ${String((err && err.message) || err)}`); }
}
for (const child of started) { try { child.kill('SIGKILL'); } catch { /* خلص */ } }
await sleep(300);
fs.rmSync(root, { recursive: true, force: true });
// السطر الختامي مكتوب حرفيًا (مش template) — قاعدة ٥١ بتقرا السكربت نفسه
// وبتتأكد إن كل قاعدة بتطبع دليلها بنفسها.
if (pass === cells.length) console.log(`BIND_AND_HEALTH_OK ${pass}/${cells.length}`);
else console.log(`BIND_AND_HEALTH_FAILED ${pass}/${cells.length}`);
process.exit(pass === cells.length ? 0 : 1);
