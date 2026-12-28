/**
 * «الموديل موجود وسليم» لازم تفضل صح بعد انهيار أو قفل مفاجئ.
 *
 * اللي حصل فعلًا (٢٩ ديسمبر، جهاز المكتب): الموديل نزل مرة، وبعد ما النظام
 * وقع كذا مرة، البرنامج رجع ينزّله من الأول. الاختبار ده بيمشي على الكود
 * الحقيقي (aiRuntimeCli.ensureModel) بسيرفر محلي بيدعم Range، وبيغطي:
 *   ١) تنزيل كامل مرة واحدة + بصمة، وما بينزّلش تاني.
 *   ٢) بصمة ضايعة → تحقق بس، صفر طلبات شبكة.
 *   ٣) ملف .part كامل بلا اسم نهائي (انهيار قبل الـrename) → بيتقفل من غير تنزيل.
 *   ٤) اسم نهائي ناقص (انهيار في نص الكتابة) → بيتضمّ ويكمّل بـRange من مكانه.
 *   ٥) ملف كامل محتواه غلط → HASH_MISMATCH والملف بيفضل مكانه.
 *   ٦) ميزانية الذاكرة بتحسب الموديل نفسه + هامش النظام.
 */
import assert from 'node:assert';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ai-model-state-'));
process.env.LEGALAI_DATA_DIR = dataDir;
const runtime = require('../../node-services/aiRuntimeCli.cjs');
const { ensureModel, requiredBytes, residentModelBytes } = runtime;
const { SETTINGS, MODEL } = require('../../node-services/aiModel.cjs');

const TOTAL = 4 * 1024 * 1024;
const payload = crypto.randomBytes(TOTAL);
const expected = crypto.createHash('sha256').update(payload).digest('hex');

let requests = 0;
let rangeRequests = 0;
const server = http.createServer((req, res) => {
  requests += 1;
  const match = /bytes=(\d+)-/.exec(String(req.headers.range || ''));
  if (match) rangeRequests += 1;
  const start = match ? Number(match[1]) : 0;
  const body = payload.subarray(start);
  res.writeHead(match ? 206 : 200, {
    'Content-Length': String(body.length),
    'Content-Type': 'application/octet-stream',
    ...(match ? { 'Content-Range': `bytes ${start}-${TOTAL - 1}/${TOTAL}` } : {}),
  });
  res.end(body);
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const url = `http://127.0.0.1:${server.address().port}/test.gguf`;

const model = { id: 'test-model', fileName: 'test-model.gguf', url, sizeBytes: TOTAL, sha256: expected };
const target = runtime.modelPath(model);
const marker = `${target}.sha256`;
const part = `${target}.part`;
const reset = () => { for (const f of [target, marker, part, `${target}.mismatch`]) { try { fs.unlinkSync(f); } catch {} } };

let checks = 0;
const ok = (name, cond, detail = '') => {
  checks += 1;
  if (!cond) { console.log(`FAIL  ${name}${detail ? ' — ' + detail : ''}`); process.exitCode = 1; }
  else console.log(`PASS  ${name}${detail ? ' — ' + detail : ''}`);
};

// ١) تنزيل كامل مرة واحدة
reset();
await ensureModel(model);
ok('١ الملف النهائي كامل بالبصمة', fs.statSync(target).size === TOTAL && fs.readFileSync(marker, 'utf-8').trim() === expected);
ok('١ب طلب شبكة واحد', requests === 1, `requests=${requests}`);

// ٢) تشغيل تاني: مفيش أي طلب
const before2 = requests;
await ensureModel(model);
ok('٢ موديل موثّق ما بينزّلش تاني', requests === before2, `requests=${requests - before2}`);

// ٣) بصمة ضايعة (انهيار قبل ما تتكتب): تحقق بس، مفيش تنزيل
fs.unlinkSync(marker);
const before3 = requests;
await ensureModel(model);
ok('٣ بصمة ضايعة → تحقق بدون تنزيل', requests === before3 && fs.existsSync(marker), `requests=${requests - before3}`);

// ٤) انهيار بعد الـrename وقبل اكتمال الكتابة: اسم نهائي ناقص
reset();
fs.writeFileSync(target, payload.subarray(0, Math.floor(TOTAL / 2)));
const before4 = requests;
const rangesBefore4 = rangeRequests;
await ensureModel(model);
ok('٤ اسم ناقص → بيكمّل بـRange مش من الأول', rangeRequests > rangesBefore4, `ranges=${rangeRequests - rangesBefore4}`);
ok('٤ب الملف اكتمل بالبصمة', fs.statSync(target).size === TOTAL && fs.readFileSync(marker, 'utf-8').trim() === expected);

// ٥) انهيار قبل الـrename: ملف جزء كامل بلا اسم نهائي
reset();
fs.writeFileSync(part, payload);
const before5 = requests;
await ensureModel(model);
ok('٥ ملف جزء كامل → بيتقفل بدون تنزيل', requests === before5 && fs.statSync(target).size === TOTAL, `requests=${requests - before5}`);

// ٦) ملف كامل الحجم ومحتواه غلط: ما بيتشالش وما بيتنزّلش تلقائي
reset();
fs.writeFileSync(target, Buffer.alloc(TOTAL, 7));
const before6 = requests;
let threw = '';
try { await ensureModel(model); } catch (err) { threw = String(err?.message || err); }
const state = JSON.parse(fs.readFileSync(runtime.statePath(), 'utf-8'));
ok('٦ بصمة غلط → HASH_MISMATCH والملف بيفضل', threw === 'HASH_MISMATCH' && fs.existsSync(target) && state.code === 'HASH_MISMATCH', `threw=${threw} requests=${requests - before6}`);
reset();

// ٧) ميزانية الذاكرة بتحسب الموديل
const geometry = { blockCount: 32, kvHeads: 8, keyLength: 128, valueLength: 128 };
const need = requiredBytes(geometry, 2048);
const modelPart = residentModelBytes();
ok('٧ الميزانية فيها الموديل نفسه', modelPart >= MODEL.sizeBytes * 0.99, `model=${Math.round(modelPart / 1048576)}MB`);
ok('٧ب الميزانية فيها هامش النظام', need >= modelPart + SETTINGS.osReserveBytes, `need=${Math.round(need / 1048576)}MB reserve=${Math.round(SETTINGS.osReserveBytes / 1048576)}MB`);

server.close();
console.log(`AI_MODEL_STATE_OK ${checks} checks`);
