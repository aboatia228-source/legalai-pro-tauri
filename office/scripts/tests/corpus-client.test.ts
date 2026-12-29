/**
 * الموسوعة في عملية منفصلة: الطفل يموت والسؤال اللي بعده بيرجع يشتغل.
 *
 * ملاحظة أمانة: الاختبار ده بيستخدم طفل تجريبي على القرص، مش فهرس الموسوعة
 * الحقيقي (ملف الـ18.7 ميجا مش في الريبو، هو في resources وقت البناء). اللي
 * بنثبته هو السلوك: الأسئلة بتترد، الطفل لو مات الطلبات المعلّقة بترجع فشل
 * مسمّى، والسؤال اللي بعده بيقوم الطفل من جديد ويشتغل، والهب بيفضل شغال.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import express from 'express';
import { createCorpusClient } from '../../src/server/corpusClient';
import { installRequestSafety, installErrorHandler } from '../../src/server/requestSafety';

let passed = 0;
const check = (label: string, fn: () => void) => {
  fn();
  passed += 1;
  console.log(`PASS  ${label}`);
};

const FIXTURE = [
  "'use strict';",
  "let buffer = '';",
  "process.stdin.setEncoding('utf8');",
  "process.stdin.on('data', (chunk) => {",
  "  buffer += chunk;",
  "  let index = buffer.indexOf('\\n');",
  "  while (index >= 0) {",
  "    const line = buffer.slice(0, index).trim();",
  "    buffer = buffer.slice(index + 1);",
  "    if (line) {",
  "      const message = JSON.parse(line);",
  "      if (message.type === 'warm') {",
  "        process.stdout.write(JSON.stringify({ id: message.id, ok: true, result: { ok: true, ms: 5, documents: 3 } }) + '\\n');",
  "      } else if (message.question === 'die') {",
  "        process.kill(process.pid, 'SIGKILL');",
  "      } else if (message.question === 'hang') {",
  "        setInterval(() => {}, 1000);",
  "      } else {",
  "        process.stdout.write(JSON.stringify({ id: message.id, ok: true, result: { question: message.question, found: true } }) + '\\n');",
  "      }",
  "    }",
  "    index = buffer.indexOf('\\n');",
  "  }",
  "});",
].join('\n');

const fixtureScript = () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'corpus-child-'));
  const script = path.join(dir, 'corpus-child.cjs');
  fs.writeFileSync(script, FIXTURE, 'utf8');
  return script;
};

const main = async () => {
  const script = fixtureScript();
  const logs: string[] = [];
  const client = createCorpusClient({ scriptPath: script, timeoutMs: 600, onLog: (line) => logs.push(line) });

  const first = await client.ask({ question: 'تعويض عن الضرر' });
  check('سؤال عادي: الطفل بيرد بالنتيجة', () => {
    assert.equal(first.ok, true);
    assert.equal(first.result.found, true);
    assert.equal(first.result.question, 'تعويض عن الضرر');
  });

  const warm = await client.ask({ type: 'warm' });
  check('طلب التجهيز بيرجّع نفس شكل warmCorpus', () => {
    assert.equal(warm.ok, true);
    assert.equal(warm.result.documents, 3);
  });

  const died = await client.ask({ question: 'die' });
  check('طفل مات في نص السؤال: الطلب بيرجع فشل مسمّى مش بيعلّق', () => {
    assert.equal(died.ok, false);
    assert.match(String(died.error), /وقفت/);
  });

  const afterDeath = await client.ask({ question: 'جديد' });
  check('السؤال اللي بعده بيقوم الطفل تاني ويرد', () => {
    assert.equal(afterDeath.ok, true);
    assert.equal(afterDeath.result.question, 'جديد');
  });

  const stats = client.stats();
  check('الإحصاء عدّ الموت وإعادة التشغيل', () => {
    assert.ok(stats.deaths >= 1, `deaths=${stats.deaths}`);
    assert.ok(stats.restarts >= 1, `restarts=${stats.restarts}`);
    assert.ok(stats.failures >= 1, `failures=${stats.failures}`);
  });

  const hung = await client.ask({ question: 'hang' });
  check('سؤال علّق: بيتقفل بالمهلة ويرجع فشل', () => {
    assert.equal(hung.ok, false);
    assert.match(String(hung.error), /أكتر من/);
  });

  const afterHang = await client.ask({ question: 'بعد التعليق' });
  check('وبعد التعليق الطفل بيرجع يشتغل', () => {
    assert.equal(afterHang.ok, true);
  });

  // الهب: مسار بيستخدم العميل ده. الطفل بيموت، المسار بيرد ٥٠٣، والهب بيفضل يخدم.
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'corpus-hub-'));
  const app = express();
  installRequestSafety(app, { dataDir });
  app.get('/api/ok', (_req, res) => res.json({ success: true }));
  app.get('/api/ask', async (req, res) => {
    const answer = await client.ask({ question: String(req.query.q || '') });
    if (!answer.ok) {
      res.status(503).json({ success: false, error: 'CORPUS_UNAVAILABLE', message: answer.error });
      return;
    }
    res.json({ success: true, result: answer.result });
  });
  installErrorHandler(app, { dataDir });

  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const address = server.address();
  const port = typeof address === 'object' && address ? address.port : 0;
  try {
    const dieResponse = await fetch(`http://127.0.0.1:${port}/api/ask?q=die`);
    const dieBody: any = await dieResponse.json();
    check('مسألة الموسوعة والطفل ميت: رد ٥٠٣ مسمّى', () => {
      assert.equal(dieResponse.status, 503);
      assert.equal(dieBody.error, 'CORPUS_UNAVAILABLE');
    });

    const after = await fetch(`http://127.0.0.1:${port}/api/ok`);
    check('والهب لسه بيخدم طلبات عادية', () => {
      assert.equal(after.status, 200);
    });
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    client.close();
  }

  console.log(`\n${passed} فحص نجحوا`);
};

main().catch((err) => {
  console.error('FAIL', err);
  process.exit(1);
});
