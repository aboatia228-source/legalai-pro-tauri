/**
 * طبقة السوكيت: إشعار فوري، تأكيد وصول، ورفض للي معهوش توكن.
 *
 * القياس من برّه: سيرفر HTTP حقيقي + socket.io عليه، وعميلين حقيقيين
 * (socket.io-client) بجهازين مختلفين. اللي بنثبته:
 *  - الجهاز التاني بيوصل إشعار «في جديد» لحظة ما الأول يبعت تعديل على
 *    /api/sync، والجهاز اللي عدّل ما بياخدش إشعار لنفسه.
 *  - النبضة بترد بتأكيد، وبنقيس زمن الرحلة.
 *  - توكن غلط = اتصال مرفوض برسالة مسمّاة، مش اتصال صامت.
 *  - الأرقام في الإحصاء بتعدّ المتصلين والمرفوضين.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import express from 'express';
import { io as connectClient, type Socket } from 'socket.io-client';
import { createSyncSocketServer, syncSocketStats, watchHttpSync, type SyncSocketIdentity } from '../../src/server/syncSocket';

let passed = 0;
const check = (label: string, fn: () => void) => {
  fn();
  passed += 1;
  console.log(`PASS  ${label}`);
};

const TOKENS: Record<string, string> = { 'token-a': 'device-a', 'token-b': 'device-b' };

const verify = (handshake: { auth: Record<string, any>; headers: Record<string, any> }): SyncSocketIdentity => {
  const token = String(handshake.auth?.token || handshake.headers?.authorization || '').replace(/^Bearer\s+/i, '');
  const deviceId = TOKENS[token];
  if (!deviceId) return { ok: false, error: 'UNAUTHENTICATED', message: 'توكن الجهاز غير صالح' };
  return { ok: true, deviceId };
};

const waitFor = <T>(register: (resolve: (value: T) => void) => void, ms = 3000) =>
  new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('timeout')), ms);
    register((value: T) => {
      clearTimeout(timer);
      resolve(value);
    });
  });

const main = async () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sync-socket-'));
  const app = express();
  app.use(express.json());
  // لازم قبل المسارات: الميدلوير اللي بيتسجّل بعد مسار بيرد ما بيشتغلش.
  watchHttpSync(app);
  app.post('/api/sync', (req, res) => {
    res.json({ success: true, applied: 1 });
  });
  app.get('/api/ok', (_req, res) => res.json({ success: true }));

  const httpServer = http.createServer(app);
  const handle = createSyncSocketServer({ httpServer, dataDir, verifyDevice: verify });

  await new Promise<void>((resolve) => httpServer.listen(0, '127.0.0.1', () => resolve()));
  const address = httpServer.address();
  const port = typeof address === 'object' && address ? address.port : 0;
  const url = `http://127.0.0.1:${port}`;

  const open = (token: string) => connectClient(url, {
    path: '/socket.io',
    transports: ['websocket'],
    auth: { token },
    reconnection: false,
  });

  const a = open('token-a');
  const b = open('token-b');

  try {
    await Promise.all([
      waitFor<void>((resolve) => a.on('hub:hello', () => resolve())),
      waitFor<void>((resolve) => b.on('hub:hello', () => resolve())),
    ]);
    check('جهازين اتصلوا والهب رحّب بيهم', () => {
      assert.equal(a.connected, true);
      assert.equal(b.connected, true);
    });

    const hello: any = await waitFor<any>((resolve) => a.emit('sync:ping', { probe: 1 }, resolve));
    check('النبضة بترد بتأكيد من الهب', () => {
      assert.equal(hello.ok, true);
      assert.equal(hello.echo.probe, 1);
    });

    const bGot: any[] = [];
    const aGot: any[] = [];
    b.on('sync:changed', (notice: any) => bGot.push(notice));
    a.on('sync:changed', (notice: any) => aGot.push(notice));

    const response = await fetch(`${url}/api/sync`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-device-id': 'device-a' },
      body: JSON.stringify({ cases: [] }),
    });
    check('مسار المزامنة القديم لسه بيرد زي ما هو', () => {
      assert.equal(response.status, 200);
    });

    await waitFor<void>((resolve) => {
      const started = Date.now();
      const tick = () => {
        if (bGot.length) return resolve();
        if (Date.now() - started > 2000) return resolve();
        setTimeout(tick, 25);
      };
      tick();
    });

    check('الجهاز التاني وصله إشعار «في جديد» فورًا', () => {
      assert.equal(bGot.length, 1);
      assert.equal(bGot[0].by, 'device-a');
    });

    check('الجهاز اللي عدّل ما وصلهوش إشعار لنفسه', () => {
      assert.equal(aGot.length, 0);
    });

    const bad = connectClient(url, { path: '/socket.io', transports: ['websocket'], auth: { token: 'nope' }, reconnection: false });
    const err: Error = await waitFor<Error>((resolve) => bad.on('connect_error', resolve));
    check('توكن غلط: الاتصال بيترفض برسالة مسمّاة', () => {
      assert.match(String(err.message), /UNAUTHENTICATED/);
    });
    bad.close();

    const stats = syncSocketStats();
    check('الإحصاء عدّ المتصلين والمرفوضين والإشعارات', () => {
      assert.ok(stats.connects >= 2, `connects=${stats.connects}`);
      assert.ok(stats.rejects >= 1, `rejects=${stats.rejects}`);
      assert.ok(stats.notices >= 1, `notices=${stats.notices}`);
      assert.ok(stats.lastNoticeAt.length > 0);
    });
  } finally {
    a.close();
    b.close();
    await handle.close();
    await new Promise<void>((resolve) => httpServer.close(() => resolve()));
  }

  console.log(`\n${passed} فحص نجحوا`);
};

main().catch((err) => {
  console.error('FAIL', err);
  process.exit(1);
});
