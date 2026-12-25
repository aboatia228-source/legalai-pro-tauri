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

async function startServer({ dir, mode, port, withKey = false }) {
  const seed = makeSeed({ role: 'general_manager', clients: [{ id: 'c1', name: 'موكل-سري' }], cases: [{ id: 'k1', clientId: 'c1' }] });
  seed.meshConfig = { ...(seed.meshConfig || {}), bindMode: mode };
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, '.office_sync_db.json'), JSON.stringify(seed, null, 2));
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
cell('١) «الشبكة المحلية»: بيسمع على واجهة الشبكة المحلية + loopback، ومش على الكل', async () => {
  if (!lan.ip) return 'SKIP: مفيش واجهة شبكة محلية على الجهاز ده';
  const dir = path.join(root, 'lan');
  const port = await freePort();
  await startServer({ dir, mode: 'lan', port });
  const addrs = listeningAddrs(port);
  lanCase = { dir, port };
  if (!addrs.includes('127.0.0.1')) throw new Error(`مفيش loopback: ${addrs.join(',') || 'مفيش حاجة'}`);
  if (!addrs.includes(lan.ip)) throw new Error(`مش سامع على ${lan.ip}: ${addrs.join(',')}`);
  if (isWildcard(addrs)) throw new Error(`سامع على الكل: ${addrs.join(',')}`);
  if (!(await reachable(lan.ip, port))) throw new Error('الاتصال من عنوان الشبكة المحلية فشل');
  return `${lan.name} ${lan.ip} + 127.0.0.1 · ${addrs.join(', ')}`;
});

// ٢) وضع VPN بس، والواجهة المطلوبة مش موجودة على الجهاز
cell('٢) «VPN بس» من غير واجهة Tailscale: loopback بس، مفيش رجوع للكل، والسبب مكتوب', async () => {
  if (mesh.ip) return `SKIP: الجهاز فيه واجهة mesh (${mesh.ip}) — الحالة دي مش قابلة للقياس هنا`;
  const dir = path.join(root, 'vpn');
  const port = await freePort();
  const { log } = await startServer({ dir, mode: 'vpn', port });
  const addrs = listeningAddrs(port);
  if (isWildcard(addrs)) throw new Error(`وقع على الكل كبديل: ${addrs.join(',')}`);
  if (lan.ip && addrs.includes(lan.ip)) throw new Error(`سامع على الشبكة المحلية في وضع VPN: ${addrs.join(',')}`);
  if (!addrs.includes('127.0.0.1')) throw new Error('مفيش loopback');
  if (lan.ip && await reachable(lan.ip, port)) throw new Error('البورت بيرد من الشبكة المحلية');
  // السبب بيتقاس من سجل السيرفر نفسه: البايند فشل بواجهة مطلوبة مش موجودة.
  const out = log();
  if (!/BIND_INTERFACE_MISSING/.test(out)) throw new Error(`مفيش سبب في السجل: ${out.slice(0, 200)}`);
  return `loopback بس · ${(out.match(/BIND_INTERFACE_MISSING[^\n]*/) || [''])[0].slice(0, 70)}`;
});

// ٣) وضع «الاتنين»
cell('٣) «الاتنين»: كل واجهات الجهاز + loopback', async () => {
  const dir = path.join(root, 'all');
  const port = await freePort();
  await startServer({ dir, mode: 'all', port });
  const addrs = listeningAddrs(port);
  if (!isWildcard(addrs)) throw new Error(`مش سامع على الكل: ${addrs.join(',')}`);
  if (!(await reachable('127.0.0.1', port))) throw new Error('loopback مش شغال');
  if (lan.ip && !(await reachable(lan.ip, port))) throw new Error('الشبكة المحلية مش شغالة');
  return addrs.join(', ');
});

// ٤) /api/health لأي حد
cell('٤) /api/health من غير سر: مفيش مسار مخزن ولا أعداد ولا واجهات', async () => {
  const { dir, port } = lanCase || { dir: path.join(root, 'lan'), port: 0 };
  if (!port) return 'SKIP: مفيش سيرفر من الخلية ١';
  const res = await fetch(`http://127.0.0.1:${port}/api/health`);
  const raw = await res.text();
  const body = JSON.parse(raw);
  for (const banned of ['storePath', '"clients"', '"cases"', '"interfaces"', dir, '.office_sync_db.json']) {
    if (raw.includes(banned)) throw new Error(`الرد العام فيه ${banned}`);
  }
  if (!body.service || body.ready !== true) throw new Error('الرد العام ناقص حالة عامة');
  return `keys=${Object.keys(body).join(',')}`;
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

let pass = 0;
for (const c of cells) {
  try { const note = await c.fn(); pass += 1; console.log(`PASS ${c.name}${note ? ` — ${note}` : ''}`); }
  catch (err) { console.log(`FAIL ${c.name} — ${String((err && err.message) || err)}`); }
}
for (const child of started) { try { child.kill('SIGKILL'); } catch { /* خلص */ } }
await sleep(300);
fs.rmSync(root, { recursive: true, force: true });
console.log(`BIND_AND_HEALTH_${pass === cells.length ? 'OK' : 'FAIL'} ${pass}/${cells.length}`);
process.exit(pass === cells.length ? 0 : 1);
