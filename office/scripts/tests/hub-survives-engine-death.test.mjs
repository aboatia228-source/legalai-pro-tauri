/**
 * إثبات على كود الهب نفسه (مش على العميل لوحده): generateText الحقيقي بيتكلم
 * مع محرك مزيف بيموت في نص الرد، والهب ما بيقعش ولا بيعلّق.
 *
 * اللي بيحصل في الاختبار:
 *   ١) المحرك بيبعت جزء من الرد وبعدين يقطع المقبس → generateText بيرفض
 *      برسالة مفهومة بدل ما يفضل معلّق (ده اللي كان بيخلي الشاشة تقول
 *      «خدمة المكتب وقعت» والطلب ما يرجعش أبدًا).
 *   ٢) نفس الفشل تاني → القاطع بيفتح، والطلب التالت بيترفض قبل ما يلمس
 *      المحرك خالص (مفيش طلب جديد بيوصل للسيرفر).
 *   ٣) العملية عايشة في الآخر، مفيش استثناء غير ملتقط ولا وعد مرفوض.
 *
 * بيحتاج esbuild (devDependency في office) عشان يبني ملف aiService.ts نفسه.
 * لو مش موجود، الاختبار بيتخطّى نفسه بكود صفر وبيقول السبب.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const officeRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const esbuildBin = [
  path.join(officeRoot, 'node_modules', '.bin', process.platform === 'win32' ? 'esbuild.cmd' : 'esbuild'),
  path.join(officeRoot, '..', 'node_modules', '.bin', process.platform === 'win32' ? 'esbuild.cmd' : 'esbuild'),
].find((candidate) => {
  try { return fs.existsSync(candidate); } catch { return false; }
});

if (!esbuildBin) {
  console.log('HUB_SURVIVES_SKIPPED — esbuild مش موجود (npm install في office)');
  process.exit(0);
}

const work = fs.mkdtempSync(path.join(os.tmpdir(), 'hub-survives-'));
const dataDir = path.join(work, 'data');
fs.mkdirSync(dataDir, { recursive: true });
const bundlePath = path.join(work, 'aiService.cjs');

const build = spawnSync(esbuildBin, [
  path.join(officeRoot, 'src', 'server', 'aiService.ts'),
  '--bundle',
  '--platform=node',
  '--format=cjs',
  '--log-level=warning',
  `--outfile=${bundlePath}`,
], { encoding: 'utf-8' });
if (build.status !== 0) {
  console.log(`HUB_SURVIVES_FAILED — البناء فشل: ${String(build.stderr || '').slice(0, 400)}`);
  process.exit(1);
}

let checks = 0;
const ok = (name, cond, detail = '') => {
  checks += 1;
  if (!cond) { console.log(`FAIL  ${name}${detail ? ' — ' + detail : ''}`); process.exitCode = 1; }
  else console.log(`PASS  ${name}${detail ? ' — ' + detail : ''}`);
};

let uncaught = 0;
let unhandled = 0;
process.on('uncaughtException', () => { uncaught += 1; });
process.on('unhandledRejection', () => { unhandled += 1; });

// محرك مزيف: بيرد رأس 200 وجزء من الجسم، وبعدين يقطع الاتصال.
let hits = 0;
const engineServer = http.createServer((req, res) => {
  hits += 1;
  res.writeHead(200, { 'Content-Type': 'application/json' });
  res.write('{"choices":[{"message":{"content":"المادة ');
  setTimeout(() => req.socket.destroy(), 20);
});
await new Promise((r) => engineServer.listen(0, '127.0.0.1', r));
const port = engineServer.address().port;

process.env.LEGALAI_AI_PROVIDER = 'openai';
process.env.LEGALAI_AI_BASE_URL = `http://127.0.0.1:${port}`;
process.env.LEGALAI_AI_MODEL = 'jais3-3.7b';
process.env.LEGALAI_AI_MANAGED = '1';
process.env.LEGALAI_AI_TIMEOUT_MS = '5000';
process.env.LEGALAI_DATA_DIR = dataDir;

const ai = require(bundlePath);

// ١) موت المحرك في نص الرد
const started = Date.now();
let first = null;
try {
  await ai.generateText({ prompt: 'اكتب عريضة' });
} catch (err) { first = err; }
ok('١ الهب بيرفض بدل ما يعلّق', Boolean(first), `code=${first && first.code} msg=${first && String(first.message).slice(0,120)}`);
ok('١ب الرد جه بسرعة مش بعد مهلة', Date.now() - started < 4000, `ms=${Date.now() - started}`);

// ٢) فشل تاني → القاطع يفتح، والطلب التالت ما بيلمسش المحرك
let second = null;
try { await ai.generateText({ prompt: 'اكتب عريضة' }); } catch (err) { second = err; }
const hitsBeforeThird = hits;
let third = null;
try { await ai.generateText({ prompt: 'اكتب عريضة' }); } catch (err) { third = err; }
ok('٢ فشلين ورا بعض = قاطع مفتوح', Boolean(third) && /البرنامج شغال/.test(String(third && third.message)), `msg=${third && String(third.message).slice(0, 60)}`);
ok('٢ب الطلب المرفوض ما وصلش للمحرك', hits === hitsBeforeThird, `hits=${hits - hitsBeforeThird}`);
ok('٢ج المحرك اتضرب مرتين بس', hitsBeforeThird === 2, `hits=${hitsBeforeThird}`);

// ٣) العملية عايشة
ok('٣ مفيش استثناء غير ملتقط ولا وعد مرفوض', uncaught === 0 && unhandled === 0, `uncaught=${uncaught} unhandled=${unhandled}`);

engineServer.close();
fs.rmSync(work, { recursive: true, force: true });
console.log(`HUB_SURVIVED_ENGINE_DEATH ${checks} checks`);
