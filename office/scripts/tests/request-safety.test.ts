/**
 * حماية الطلبات: الخطأ بيرجع رد، والطلب ما يعلّقش.
 *
 * القياس من برّه: بنشغّل تطبيق express حقيقي على بورت فاضي، بنسجّل عليه نفس
 * اللي الهب بيسجّله (مسار async بيرمي، مسار متزامن بيرمي، مسار سليم، ومسار
 * بطيء)، وبنضرب عليهم HTTP فعلي. اللي بنثبته:
 *  - مسار async بيرمي بيرد ٥٠٠، مش يعلّق ومش يوقّع العملية.
 *  - مسار متزامن بيرمي بيرد ٥٠٠.
 *  - المسار السليم بيرد ٢٠٠ زي ما هو (اللفّ ما كسرش حاجة).
 *  - الخطأ والطلب البطيء بيتكتبوا في crash.log بنفس الصيغة اللي الشاشة بتقراها.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import express from 'express';
import crashLog from '../../node-services/crashLog.cjs';
import {
  installErrorHandler,
  installRequestSafety,
  requestSafetyStats,
  safe,
} from '../../src/server/requestSafety';

let passed = 0;
const check = (label: string, fn: () => void) => {
  fn();
  passed += 1;
  console.log(`PASS  ${label}`);
};

const freshDir = () => fs.mkdtempSync(path.join(os.tmpdir(), 'request-safety-'));

/** تطبيق زي الهب: حماية أول، مسارات في النص، معالج أخطاء آخر. */
const buildApp = (dataDir: string, slowMs: number) => {
  const app = express();
  installRequestSafety(app, { dataDir, slowMs });

  app.get('/api/ok', (_req, res) => {
    res.json({ success: true });
  });

  // نفس شكل الـ21 مسار async في server.ts: بيرمي من غير try/catch.
  app.get('/api/async-throws', async (_req, res) => {
    await Promise.resolve();
    throw new Error('async boom');
  });

  app.get('/api/sync-throws', (_req, _res) => {
    throw new Error('sync boom');
  });

  app.get('/api/safe-wrapped', safe(async (_req, res) => {
    await Promise.resolve();
    throw new Error('wrapped boom');
  }));

  app.get('/api/slow', async (_req, res) => {
    await new Promise((resolve) => setTimeout(resolve, slowMs + 120));
    res.json({ success: true });
  });

  installErrorHandler(app, { dataDir });
  return app;
};

const listen = (app: express.Express) =>
  new Promise<{ server: http.Server; port: number }>((resolve) => {
    const server = http.createServer(app);
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      const port = typeof address === 'object' && address ? address.port : 0;
      resolve({ server, port });
    });
  });

const main = async () => {
  const dataDir = freshDir();
  const slowMs = 120;
  const app = buildApp(dataDir, slowMs);
  const { server, port } = await listen(app);
  const call = (route: string) => fetch(`http://127.0.0.1:${port}${route}`);

  try {
    const ok = await call('/api/ok');
    check('المسار السليم بيرد ٢٠٠ زي ما هو', () => {
      assert.equal(ok.status, 200);
    });

    const asyncFailed = await call('/api/async-throws');
    const asyncBody: any = await asyncFailed.json();
    check('مسار async بيرمي بيرد ٥٠٠ بدل ما يعلّق', () => {
      assert.equal(asyncFailed.status, 500);
      assert.equal(asyncBody.success, false);
      assert.equal(asyncBody.error, 'INTERNAL_ERROR');
    });

    const syncFailed = await call('/api/sync-throws');
    check('مسار متزامن بيرمي بيرد ٥٠٠', () => {
      assert.equal(syncFailed.status, 500);
    });

    const wrappedFailed = await call('/api/safe-wrapped');
    check('safe() بالاستخدام المباشر بيرد ٥٠٠', () => {
      assert.equal(wrappedFailed.status, 500);
    });

    const slow = await call('/api/slow');
    check('المسار البطيء بيكمّل ويرد ٢٠٠ (التسجيل مش بيقتل الطلب)', () => {
      assert.equal(slow.status, 200);
    });

    // العملية نفسها لازم تكون عايشة بعد الأخطاء دي كلها.
    check('العملية لسه شغالة بعد أربع أخطاء', () => {
      assert.equal(process.exitCode, undefined);
    });

    const log = crashLog.readCrash(dataDir, 200);
    check('الخطأ اتحفظ في crash.log بمسار الطلب', () => {
      assert.match(log, /request failed GET \/api\/async-throws/);
      assert.match(log, /async boom/);
    });

    check('الاستثناء المتزامن اتحفظ كمان', () => {
      assert.match(log, /request failed GET \/api\/sync-throws/);
    });

    check('الطلب البطيء اتسجل بالمدة', () => {
      assert.match(log, /slow request GET \/api\/slow \d+ms status=200/);
    });

    const stats = requestSafetyStats();
    check('أرقام الحماية بتعدّ الأخطاء والطلبات البطيئة', () => {
      assert.ok(stats.errors >= 3, `errors=${stats.errors}`);
      assert.ok(stats.slow >= 1, `slow=${stats.slow}`);
    });
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }

  console.log(`\n${passed} فحص نجحوا`);
};

main().catch((err) => {
  console.error('FAIL', err);
  process.exit(1);
});
