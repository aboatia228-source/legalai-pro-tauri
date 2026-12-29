/**
 * الهب لازم يفضل شغال لما المحرك يقع.
 *
 * اللي حصل على جهاز المكتب: الضغط على «توليد وتنقيح» بيوقّع خدمة المكتب.
 * في الكود القديم (aiService.ts) الرد من المحرك ماكانش عليه مستمعات، والوعد
 * بتاع الطلب ماكانش مضمون إنه يتحلّ. المحرك لما بيموت في نص الرد (ذاكرة
 * خلصت) الرد بيتقطع من غير 'end' ومن غير خطأ بيوصل للطلب، فالوعد بيفضل
 * معلّق للأبد: الطلب ما بيرجعش، الشاشة تقول «خدمة المكتب وقعت»، وكل محاولة
 * إعادة بتسيب طلب معلّق وراها.
 *
 * الاختبار ده بيثبت الفرق على كود حقيقي:
 *   ١) النمط القديم (بدون مستمعات على الرد) = الطلب بيتعلّق للأبد.
 *   ٢) العميل الجديد على نفس السيناريو = رفض مفهوم، صفر استثناءات.
 *   ٣) المحرك يقفل الاتصال بدون رد → رفض، مش تعليق.
 *   ٤) المحرك ما يردّش خالص → مهلة، مش تعليق.
 *   ٥) رد أكبر من الحد → رفض قبل ما يبلع الذاكرة.
 *   ٦) قاطع الفشل: فشلين ورا بعض = رفض مؤقت برسالة، وبعدها بيرجع.
 *   ٧) العملية نفسها عايشة في الآخر ومفيش استثناء غير ملتقط ولا وعد مرفوض.
 */
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'engine-guard-'));
process.env.LEGALAI_DATA_DIR = dataDir;
const engine = require('../../node-services/engineClient.cjs');

let checks = 0;
const ok = (name, cond, detail = '') => {
  checks += 1;
  if (!cond) { console.log(`FAIL  ${name}${detail ? ' — ' + detail : ''}`); process.exitCode = 1; }
  else console.log(`PASS  ${name}${detail ? ' — ' + detail : ''}`);
};

// عدّاد للاستثناءات غير الملتقطة: من غيره العملية كانت هتقع في نص الاختبار.
let uncaught = 0;
let unhandled = 0;
process.on('uncaughtException', () => { uncaught += 1; });
process.on('unhandledRejection', () => { unhandled += 1; });

/** سيرفر بيمثّل المحرك: بيرد حسب الوضع المطلوب. */
let mode = 'mid-answer';
const server = http.createServer((req, res) => {
  if (mode === 'mid-answer') {
    // بيرد رأس 200 وينزل جزء من الرد، وبعدها يقطع المقبس (محرك ذاكرته خلصت).
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.write('{"choices":[{"message":{"content":"المادة ');
    setTimeout(() => req.socket.destroy(), 20);
    return;
  }
  if (mode === 'close') {
    req.socket.destroy();
    return;
  }
  if (mode === 'silent') return; // مش بيرد خالص
  if (mode === 'huge') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    const chunk = Buffer.alloc(64 * 1024, 0x20);
    for (let i = 0; i < 400; i += 1) res.write(chunk);
    res.end();
    return;
  }
  res.writeHead(200, { 'Content-Type': 'application/json' });
  res.end('{"ok":true}');
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const base = `http://127.0.0.1:${server.address().port}`;

// ١) النمط القديم: طلب بـ node:http زي ما كان في aiService.ts — بيثبت العيب.
const oldPattern = await new Promise((resolve) => {
  const req = http.request(`${base}/v1/chat/completions`, { method: 'POST', headers: { 'Content-Type': 'application/json' } }, (res) => {
    const chunks = [];
    res.on('data', (c) => chunks.push(c));
    res.on('end', () => resolve('end'));
  });
  req.on('error', () => resolve('error'));
  req.end('{}');
  setTimeout(() => resolve('hung'), 600);
});
ok('١ النمط القديم بيسيب الطلب معلّق للأبد', oldPattern === 'hung', `outcome=${oldPattern}`);
uncaught = 0;

// ٢) العميل الجديد على نفس السيناريو: رفض مفهوم، صفر استثناءات.
mode = 'mid-answer';
let err2 = null;
try {
  await engine.engineRequestJson({ url: `${base}/v1/chat/completions`, method: 'POST', body: '{}', timeoutMs: 3000, label: 'chat' });
} catch (err) { err2 = err; }
ok('٢ العميل الجديد بيرفض بدل ما يعلّق', Boolean(err2) && /ENGINE_DIED_MID_ANSWER|ENGINE_DOWN/.test(String(err2 && err2.code)), `code=${err2 && err2.code}`);
ok('٢ب العملية ما اتأثرتش', uncaught === 0 && unhandled === 0, `uncaught=${uncaught} unhandled=${unhandled}`);

// ٣) المحرك يقفل الاتصال بدون أي رد
mode = 'close';
let err3 = null;
try {
  await engine.engineRequestJson({ url: `${base}/v1/models`, method: 'GET', timeoutMs: 3000, label: 'health' });
} catch (err) { err3 = err; }
ok('٣ قفل الاتصال → رفض مفهوم', Boolean(err3) && Boolean(err3.code), `code=${err3 && err3.code}`);

// ٤) المحرك ما يردّش خالص → مهلة
mode = 'silent';
const t4 = Date.now();
let err4 = null;
try {
  await engine.engineRequestJson({ url: `${base}/v1/models`, method: 'GET', timeoutMs: 300, label: 'health' });
} catch (err) { err4 = err; }
ok('٤ المحرك الساكت → مهلة مش تعليق', Boolean(err4) && err4.code === 'ENGINE_TIMEOUT' && Date.now() - t4 < 3000, `code=${err4 && err4.code} ms=${Date.now() - t4}`);

// ٥) رد أكبر من الحد
mode = 'huge';
let err5 = null;
try {
  await engine.engineRequestJson({ url: `${base}/v1/models`, method: 'GET', timeoutMs: 5000, maxBytes: 1024 * 1024, label: 'health' });
} catch (err) { err5 = err; }
ok('٥ الرد الضخم بيترفض قبل ما يبلع الذاكرة', Boolean(err5) && err5.code === 'ENGINE_RESPONSE_TOO_LARGE', `code=${err5 && err5.code}`);

// ٦) قاطع الفشل: فشلين ورا بعض = رفض مؤقت برسالة مفهومة
mode = 'close';
engine.noteFailure('ENGINE_DOWN', 'test 1');
engine.noteFailure('ENGINE_DOWN', 'test 2');
const blocked = engine.preflight();
ok('٦ فشلين ورا بعض → قاطع مفتوح', blocked.ok === false && blocked.code === 'ENGINE_BREAKER', `code=${blocked.code}`);
ok('٦ب الرسالة بتقول للمستخدم إن البرنامج شغال', /البرنامج شغال/.test(String(blocked.message)));
engine.noteSuccess();
const unblocked = engine.preflight();
ok('٦ج بعد النجاح القاطع اتقفل', unblocked.ok === true, `code=${unblocked.code || 'ok'}`);

// ٧) المحرك لسه بيجهّز: رفض فوري بالحالة بدل طلب معلّق ٥ دقايق
const stateFile = path.join(dataDir, 'ai-runtime-state.json');
fs.writeFileSync(stateFile, JSON.stringify({ state: 'downloading', progress: 42, updatedAt: new Date().toISOString() }));
const notReady = engine.preflight();
ok('٧ المحرك اللي بيجهّز بيرفض فورًا', notReady.ok === false && notReady.code === 'ENGINE_NOT_READY' && /42%/.test(String(notReady.message)), `code=${notReady.code}`);

// ٨) ملف حالة قديم من عملية ماتت مش دليل على حاجة
fs.writeFileSync(stateFile, JSON.stringify({ state: 'downloading', progress: 42, updatedAt: new Date(Date.now() - 30 * 60 * 1000).toISOString() }));
const stale = engine.preflight();
ok('٨ ملف الحالة القديم مش بيمنع التوليد', stale.ok === true, `code=${stale.code || 'ok'}`);
try { fs.unlinkSync(stateFile); } catch {}

// ٩) النهاية: العملية عايشة
ok('٩ مفيش استثناء غير ملتقط في الآخر', uncaught === 0 && unhandled === 0, `uncaught=${uncaught} unhandled=${unhandled}`);

server.close();
fs.rmSync(dataDir, { recursive: true, force: true });
console.log(`ENGINE_FAILURE_SURVIVED ${checks} checks`);
