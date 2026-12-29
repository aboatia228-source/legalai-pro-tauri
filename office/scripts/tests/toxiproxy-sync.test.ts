/**
 * شبكة سيئة فعلًا: toxiproxy بين التليفون والهب.
 *
 * اللي بنقيسه (مش بنفترضه):
 *  ١) تأخير 1500ms على الوصلة: الإشعار بيوصل متأخر بس بيوصل، والعميل ما بيسيبش.
 *  ٢) قطع مفاجئ في نص الشغل (reset_peer): العميل بيرجع يتصل لوحده.
 *  ٣) قطع كامل (البروكسي مقفول) والتعديلات بتتكتب على الهب من بره:
 *     بعد ما الشبكة ترجع، كل تعديل بيوصل إشعار واحد بس — مفيش ضياع ولا تكرار.
 *
 * التشغيل: toxiproxy-server لازم يكون على 127.0.0.1:8474
 *   toxiproxy-server -host 127.0.0.1 -port 8474
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import express from 'express';
import { io as connectClient, type Socket } from 'socket.io-client';
import { createSyncSocketServer, watchHttpSync, type SyncSocketIdentity } from '../../src/server/syncSocket';

const TOXIPROXY = process.env.TOXIPROXY_URL || 'http://127.0.0.1:8474';
const PROXY = 'hub';
let passed = 0;
let failed = 0;
const check = (ok: boolean, label: string, detail = '') => {
  if (ok) { passed += 1; console.log(`PASS  ${label}`); }
  else { failed += 1; console.log(`FAIL  ${label}${detail ? ' — ' + detail : ''}`); }
};

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function tox(method: string, route: string, body?: any) {
  const res = await fetch(TOXIPROXY + route, {
    method,
    headers: { 'content-type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  if (res.status >= 400 && res.status !== 409) throw new Error(`toxiproxy ${method} ${route} → ${res.status} ${text}`);
  try { return JSON.parse(text || '{}'); } catch { return {}; }
}

const verify = (handshake: { auth: Record<string, any>; headers: Record<string, any> }): SyncSocketIdentity => {
  const token = String(handshake.auth?.token || '').replace(/^Bearer\s+/i, '');
  if (token !== 'phone-token') return { ok: false, error: 'UNAUTHENTICATED', message: 'توكن غير صالح' };
  return { ok: true, deviceId: 'phone-1' };
};

const waitFor = <T>(register: (resolve: (v: T) => void) => void, ms = 8000, label = 'timeout') =>
  new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(label)), ms);
    register((v: T) => { clearTimeout(timer); resolve(v); });
  });

const main = async () => {
  // ── الهب: نفس طبقة السوكيت اللي في السيرفر الحقيقي ───────────────
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'toxiproxy-'));
  const app = express();
  app.use(express.json());
  watchHttpSync(app);
  app.post('/api/sync', (_req, res) => res.json({ success: true, applied: 1 }));
  const httpServer = http.createServer(app);
  createSyncSocketServer({ httpServer, dataDir, verifyDevice: verify });
  await new Promise<void>((resolve) => httpServer.listen(0, '127.0.0.1', () => resolve()));
  const hubPort = (httpServer.address() as any).port;

  // ── البروكسي: التليفون بيدخل من هنا بس ───────────────────────────
  await tox('DELETE', `/proxies/${PROXY}`).catch(() => {});
  const listen = await freePort();
  await tox('POST', '/proxies', { name: PROXY, listen: `127.0.0.1:${listen}`, upstream: `127.0.0.1:${hubPort}`, enabled: true });
  console.log(`proxy 127.0.0.1:${listen} → 127.0.0.1:${hubPort}`);

  const notices: string[] = [];
  const states: string[] = [];
  const recoveredFlags: boolean[] = [];
  const client: Socket = connectClient(`http://127.0.0.1:${listen}`, {
    path: '/socket.io',
    transports: ['websocket'],
    auth: { token: 'phone-token' },
    reconnection: true,
    reconnectionDelay: 200,
    reconnectionDelayMax: 500,
    reconnectionAttempts: Infinity,
  });
  client.on('sync:changed', (notice: any) => notices.push(String(notice?.at || '')));
  client.on('connect', () => { states.push('connected'); recoveredFlags.push(Boolean((client as any).recovered)); });
  client.on('disconnect', () => states.push('disconnected'));

  /** تعديل بيتكتب على الهب مباشرة (زي جهاز المكتب) — مش من التليفون. */
  const officeWrite = async () => {
    const res = await fetch(`http://127.0.0.1:${hubPort}/api/sync`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ batch: Math.random().toString(36).slice(2) }),
    });
    assert.equal(res.status, 200);
    await sleep(120); // الإشعار بيتولد بعد رد المسار
    return notices.length;
  };

  try {
    await waitFor<void>((resolve) => client.on('hub:hello', () => resolve()), 8000, 'العميل ما اتصلش');
    check(true, 'التليفون اتصل بالهب من ورا البروكسي');

    // ── ١) تأخير 1500ms ──────────────────────────────────────────
    await tox('POST', `/proxies/${PROXY}/toxics`, { name: 'lag', type: 'latency', attributes: { latency: 1500, jitter: 200 } });
    const beforeLag = notices.length;
    const started = Date.now();
    await officeWrite();
    let arrived = false;
    try {
      await waitFor<void>((resolve) => {
        const timer = setInterval(() => {
          if (notices.length > beforeLag) { clearInterval(timer); resolve(); }
        }, 50);
      }, 12000, 'الإشعار ما وصلش تحت التأخير');
      arrived = true;
    } catch { arrived = false; }
    check(arrived, 'الإشعار وصل تحت تأخير 1500ms', `${Date.now() - started}ms`);
    check(client.connected, 'الاتصال فضل قايم تحت التأخير');
    await tox('DELETE', `/proxies/${PROXY}/toxics/lag`);

    // ── ٢) قطع مفاجئ قصير في نص الشغل ───────────────────────────
    // reset_peer في toxiproxy بيأثر على الاتصالات الجديدة، مش على سوكيت شغال،
    // فالقطع الحقيقي هنا هو إقفال البروكسي لجزء من الثانية — ده اللي بيحصل
    // لما الشبكة تقع فجأة وترجع.
    states.length = 0;
    recoveredFlags.length = 0;
    await tox('POST', `/proxies/${PROXY}`, { enabled: false });
    let cutSeen = false;
    try {
      await waitFor<void>((resolve) => {
        const timer = setInterval(() => {
          if (!client.connected) { clearInterval(timer); resolve(); }
        }, 50);
      }, 5000, 'القطع ما اتفهمش');
      cutSeen = true;
    } catch { cutSeen = false; }
    check(cutSeen, 'القطع اتفهم: العميل سجّل انقطاع', states.join(','));
    await tox('POST', `/proxies/${PROXY}`, { enabled: true });
    let back = false;
    try {
      await waitFor<void>((resolve) => {
        const timer = setInterval(() => {
          if (client.connected) { clearInterval(timer); resolve(); }
        }, 100);
      }, 15000, 'العميل ما رجعش');
      back = true;
    } catch { back = false; }
    check(back, 'العميل رجع يتصل لوحده بعد القطع');
    check(recoveredFlags.includes(true), 'الاسترجاع شغال: الرسايل الفايتة بتتعوّض', recoveredFlags.join(','));
    await sleep(500);

    // ── ٣) قطع كامل + تعديلات بتتكتب في الوقت الضايع ─────────────
    notices.length = 0;
    await tox('POST', `/proxies/${PROXY}`, { enabled: false });
    await sleep(600);
    const dropped = client.connected === false;
    check(dropped, 'القطع الكامل فصل الاتصال');
    const writes = 3;
    for (let i = 0; i < writes; i += 1) await officeWrite();
    check(notices.length === 0, 'مفيش إشعار وصل والتليفون مقطوع', `وصل ${notices.length}`);
    await tox('POST', `/proxies/${PROXY}`, { enabled: true });
    let recoveredCount = -1;
    try {
      await waitFor<void>((resolve) => {
        const timer = setInterval(() => {
          if (client.connected && notices.length >= writes) { clearInterval(timer); resolve(); }
        }, 100);
      }, 20000, 'الإشعارات الفايتة ما وصلتش بعد الرجوع');
      recoveredCount = notices.length;
    } catch { recoveredCount = notices.length; }
    check(recoveredCount === writes, `كل تعديل وصل مرة واحدة بالظبط بعد الرجوع`, `وصل ${recoveredCount} من ${writes}`);
    const unique = new Set(notices.filter(Boolean));
    check(unique.size === notices.length && notices.length > 0, 'مفيش إشعار مكرر', `${unique.size} فريد من ${notices.length}`);
  } finally {
    client.close();
    await tox('POST', `/proxies/${PROXY}`, { enabled: true }).catch(() => {});
    await tox('DELETE', `/proxies/${PROXY}`).catch(() => {});
    httpServer.close();
  }
};

async function freePort(): Promise<number> {
  return new Promise((resolve) => {
    const srv = http.createServer();
    srv.listen(0, '127.0.0.1', () => {
      const port = (srv.address() as any).port;
      srv.close(() => resolve(port));
    });
  });
}

main()
  .then(() => {
    console.log(`\n${failed === 0 ? 'TOXIPROXY_SUITE_OK' : 'TOXIPROXY_SUITE_FAILED'} passed=${passed} failed=${failed}`);
    process.exit(failed === 0 ? 0 : 1);
  })
  .catch((err) => {
    console.error('TOXIPROXY_SUITE_ERROR', err?.message || err);
    process.exit(1);
  });
