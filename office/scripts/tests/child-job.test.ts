/**
 * العزل في عملية منفصلة: الطفل يموت والهب بيفضل واقف على رجله.
 *
 * القياس من برّه: بنولّد سكربت طفل حقيقي على القرص (نفس نمط
 * node-services/backupChild.cjs: الشغل على stdin، والردود سطور JSON على
 * stdout)، وبنشغّله بأربع حالات: نتيجة سليمة، خطأ مسمّى، موت مفاجئ (SIGKILL،
 * زي ما بيحصل مع نفاد الذاكرة أو انهيار موديول native)، وتعليق.
 * وبعدين بنثبت إن تطبيق express شغال بيستخدم الrunner ده بيرد ٥٠٠ لما الطفل
 * يموت، وبيفضل يخدم الطلبات بعده.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import express from 'express';
import { runChildJob } from '../../src/server/childJob';
import { installRequestSafety, installErrorHandler } from '../../src/server/requestSafety';

let passed = 0;
const check = (label: string, fn: () => void) => {
  fn();
  passed += 1;
  console.log(`PASS  ${label}`);
};

const FIXTURE = [
  "'use strict';",
  "const say = (value) => process.stdout.write(JSON.stringify(value) + '\\n');",
  "let raw = '';",
  "process.stdin.setEncoding('utf8');",
  "process.stdin.on('data', (chunk) => { raw += chunk; });",
  "process.stdin.on('end', () => {",
  "  const job = raw.trim() ? JSON.parse(raw) : {};",
  "  if (job.mode === 'ok') {",
  "    say({ type: 'progress', phase: 'copy', done: 1 });",
  "    say({ type: 'progress', phase: 'verify', done: 2 });",
  "    say({ type: 'result', result: { documents: 3, echoed: job.value || null } });",
  "    return;",
  "  }",
  "  if (job.mode === 'throw') {",
  "    say({ type: 'error', message: 'child refused: bad input' });",
  "    return;",
  "  }",
  "  if (job.mode === 'die') {",
  "    say({ type: 'progress', phase: 'copy', done: 1 });",
  "    process.kill(process.pid, 'SIGKILL');",
  "    return;",
  "  }",
  "  if (job.mode === 'hang') {",
  "    say({ type: 'progress', phase: 'hang' });",
  "    setInterval(() => {}, 1000);",
  "  }",
  "});",
].join('\n');

const fixtureScript = () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'child-job-'));
  const script = path.join(dir, 'fixture-child.cjs');
  fs.writeFileSync(script, FIXTURE, 'utf8');
  return script;
};

const main = async () => {
  const script = fixtureScript();

  const okRun = await runChildJob({ script, job: { mode: 'ok', value: 7 } });
  check('طفل بيرد نتيجة سليمة: النتيجة بتوصل زي ما هي', () => {
    assert.equal(okRun.ok, true);
    assert.equal(okRun.result.documents, 3);
    assert.equal(okRun.result.echoed, 7);
  });

  const progress: any[] = [];
  const progressRun = await runChildJob({ script, job: { mode: 'ok' }, onProgress: (p) => progress.push(p) });
  check('سطور التقدم بتوصل للهب من غير ما تتوه', () => {
    assert.equal(progressRun.ok, true);
    assert.deepEqual(progress.map((p) => p.phase), ['copy', 'verify']);
  });

  const throwRun = await runChildJob({ script, job: { mode: 'throw' } });
  check('طفل بيرفض الشغل: الخطأ بيرجع نص، مش استثناء', () => {
    assert.equal(throwRun.ok, false);
    assert.match(String(throwRun.error), /child refused: bad input/);
  });

  const dieRun = await runChildJob({ script, job: { mode: 'die' } });
  check('طفل اتقتل فجأة: بنرجع فشل بكود الخروج والعملية الأم عايشة', () => {
    assert.equal(dieRun.ok, false);
    assert.equal(dieRun.timedOut, undefined);
    assert.match(String(dieRun.error), /بدون نتيجة/);
    assert.ok(dieRun.signal === 'SIGKILL' || dieRun.exitCode !== 0, `signal=${dieRun.signal} code=${dieRun.exitCode}`);
  });

  const hangStart = Date.now();
  const hangRun = await runChildJob({ script, job: { mode: 'hang' }, timeoutMs: 400 });
  check('طفل علّق: بيتقتل بعد المهلة والاستدعاء بيرجع', () => {
    assert.equal(hangRun.ok, false);
    assert.equal(hangRun.timedOut, true);
    assert.ok(Date.now() - hangStart < 5_000, 'الاستدعاء ما علّقش');
  });

  // الهب نفسه: مسار بيستخدم الطفل ده. الطفل بيموت، المسار بيرد ٥٠٠، والهب
  // بيفضل يخدم طلبات تانية.
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'child-job-hub-'));
  const app = express();
  installRequestSafety(app, { dataDir });
  app.get('/api/ok', (_req, res) => res.json({ success: true }));
  app.get('/api/heavy', async (_req, res) => {
    const outcome = await runChildJob({ script, job: { mode: 'die' } });
    if (!outcome.ok) {
      res.status(500).json({ success: false, error: 'HEAVY_JOB_FAILED', message: outcome.error });
      return;
    }
    res.json({ success: true, result: outcome.result });
  });
  installErrorHandler(app, { dataDir });

  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const address = server.address();
  const port = typeof address === 'object' && address ? address.port : 0;
  try {
    const heavy = await fetch(`http://127.0.0.1:${port}/api/heavy`);
    const heavyBody: any = await heavy.json();
    check('الشغل التقيل اللي الطفل مات فيه بيرد ٥٠٠ مسمّى', () => {
      assert.equal(heavy.status, 500);
      assert.equal(heavyBody.error, 'HEAVY_JOB_FAILED');
    });

    const after = await fetch(`http://127.0.0.1:${port}/api/ok`);
    check('الهب فضل بيخدم طلبات بعد موت الطفل', () => {
      assert.equal(after.status, 200);
    });
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }

  check('العملية الأم لسه عايشة في الآخر', () => {
    assert.equal(process.exitCode, undefined);
  });

  console.log(`\n${passed} فحص نجحوا`);
};

main().catch((err) => {
  console.error('FAIL', err);
  process.exit(1);
});
