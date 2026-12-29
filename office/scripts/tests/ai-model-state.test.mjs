/**
 * «الموديل موجود وسليم» لازم تفضل صح بعد انهيار أو قفل مفاجئ.
 *
 * اللي حصل فعلًا (٢٩ ديسمبر، جهاز المكتب): الموديل نزل مرة، وبعد ما النظام
 * وقع كذا مرة، البرنامج رجع ينزّله من الأول، وكل تشغيل كان بيقعد دقايق
 * «بيتحقق من الملف» — قراية ٢٫٢٥ جيجا كاملة كل مرة.
 *
 * الاختبار ده بيمشي على الكود الحقيقي (aiRuntimeCli.ensureModel) بسيرفر محلي
 * بيدعم Range، وبيغطي:
 *   ١) تنزيل كامل مرة واحدة + بصمة، وما بينزّلش تاني.
 *   ٢) بصمة ضايعة → تحقق بس، صفر طلبات شبكة.
 *   ٣) ملف .part كامل بلا اسم نهائي (انهيار قبل الـrename) → بيتقفل من غير تنزيل.
 *   ٤) اسم نهائي ناقص (انهيار في نص الكتابة) → بيتضمّ ويكمّل بـRange من مكانه.
 *   ٥) ملف كامل محتواه غلط → HASH_MISMATCH والملف بيفضل مكانه.
 *   ٦) ميزانية الذاكرة بتحسب الموديل نفسه + هامش النظام.
 *   ٧) ماركر فيه البصمة + الحجم + وقت التعديل = ثقة من غير قراية الملف.
 *   ٨) الملف اتغيّر (وقت تعديل مختلف) → بصمة كاملة، والملف الغلط بيتمسك.
 *   ٩) ماركر قديم (نص البصمة لوحده) → بيتوثق ويترقّى من غير قراية ٢٫٢٥ جيجا.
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
// الموديل بقى على مستوى الجهاز (بره مجلد المكتب): الاختبار بيمشي على مجلد
// مؤقت خاص بيه، عشان ما يلمسش موديل حقيقي ولا LOCALAPPDATA بتاع المستخدم.
const aiHome = fs.mkdtempSync(path.join(os.tmpdir(), 'ai-home-'));
process.env.LEGALAI_AI_HOME = aiHome;
// مجلد مكاتب وهمي: بيتحط فيه موديل قديم عشان اختبار التبنّي.
const appData = fs.mkdtempSync(path.join(os.tmpdir(), 'ai-appdata-'));
process.env.APPDATA = appData;

// عدّاد للبصمات: بيقيس إن المسار السريع ما بيقراش الملف خالص.
const fileDigest = require('../../node-services/fileDigest.cjs');
let hashCalls = 0;
const realSha256File = fileDigest.sha256File;
fileDigest.sha256File = (file, onProgress) => {
  hashCalls += 1;
  return realSha256File(file, onProgress);
};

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
const reset = () => {
  hashCalls = 0;
  for (const f of [target, marker, part, `${target}.mismatch`]) {
    try { fs.unlinkSync(f); } catch {}
  }
};
/** الماركر بقى JSON (بصمة + حجم + وقت تعديل)؛ ده بيقرا البصمة منه في الحالتين. */
const markerSha = (file = marker) => {
  const raw = String(fs.readFileSync(file, 'utf-8')).trim();
  if (!raw.startsWith('{')) return raw;
  return String(JSON.parse(raw).sha256 || '');
};

let checks = 0;
const ok = (name, cond, detail = '') => {
  checks += 1;
  if (!cond) { console.log(`FAIL  ${name}${detail ? ' — ' + detail : ''}`); process.exitCode = 1; }
  else console.log(`PASS  ${name}${detail ? ' — ' + detail : ''}`);
};

// ١) تنزيل كامل مرة واحدة
reset();
await ensureModel(model);
ok('١ الملف النهائي كامل بالبصمة', fs.statSync(target).size === TOTAL && markerSha() === expected);
ok('١ب طلب شبكة واحد', requests === 1, `requests=${requests}`);
ok('١ج الماركر فيه الحجم ووقت التعديل', (() => {
  const info = JSON.parse(fs.readFileSync(marker, 'utf-8'));
  return info.size === TOTAL && info.mtimeMs > 0 && info.version >= 2;
})());

// ٢) تشغيل تاني: مفيش أي طلب، ومفيش أي قراية للملف
const before2 = requests;
hashCalls = 0;
await ensureModel(model);
ok('٢ موديل موثّق ما بينزّلش تاني', requests === before2, `requests=${requests - before2}`);
ok('٢ب الماركر بيمنع قراية ٢٫٢٥ جيجا تاني', hashCalls === 0, `hashCalls=${hashCalls}`);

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
ok('٤ب الملف اكتمل بالبصمة', fs.statSync(target).size === TOTAL && markerSha() === expected);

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

// ٧) ماركر سليم (بصمة + حجم + وقت تعديل) = صفر قراية، حتى لو الملف كبير
reset();
fs.writeFileSync(target, payload);
const st = fs.statSync(target);
fs.writeFileSync(marker, JSON.stringify({
  version: 2, sha256: expected, size: st.size, mtimeMs: st.mtimeMs, verifiedAt: new Date().toISOString(),
}));
const before7 = requests;
hashCalls = 0;
await ensureModel(model);
ok('٧ الماركر السليم = ثقة من غير بصمة', hashCalls === 0 && requests === before7, `hashCalls=${hashCalls} requests=${requests - before7}`);

// ٨) الملف اتغيّر بعد الماركر (وقت تعديل مختلف) → بصمة كاملة، والمحتوى الغلط بيتمسك
const later = new Date(st.mtimeMs + 60000);
fs.utimesSync(target, later, later);
fs.writeFileSync(target, Buffer.alloc(TOTAL, 9));
hashCalls = 0;
let threw8 = '';
try { await ensureModel(model); } catch (err) { threw8 = String(err?.message || err); }
ok('٨ تغيّر الملف → بصمة كاملة والملف الغلط بيتمسك', hashCalls === 1 && threw8 === 'HASH_MISMATCH', `hashCalls=${hashCalls} threw=${threw8}`);

// ٩) ماركر قديم (نص البصمة لوحده): بيتوثق ويترقّى، مفيش قراية للملف
reset();
fs.writeFileSync(target, payload);
fs.writeFileSync(marker, expected);
hashCalls = 0;
await ensureModel(model);
const upgraded = JSON.parse(fs.readFileSync(marker, 'utf-8'));
ok('٩ الماركر القديم بيتوثق ويترقّى بدون بصمة', hashCalls === 0 && upgraded.version === 2 && upgraded.sha256 === expected, `hashCalls=${hashCalls}`);

// ١٠) ميزانية الذاكرة بتحسب الموديل
const geometry = { blockCount: 32, kvHeads: 8, keyLength: 128, valueLength: 128 };
const need = requiredBytes(geometry, 2048);
const modelPart = residentModelBytes();
ok('١٠ الميزانية فيها الموديل نفسه', modelPart >= MODEL.sizeBytes * 0.99, `model=${Math.round(modelPart / 1048576)}MB`);
ok('١٠ب الميزانية فيها هامش النظام', need >= modelPart + SETTINGS.osReserveBytes, `need=${Math.round(need / 1048576)}MB reserve=${Math.round(SETTINGS.osReserveBytes / 1048576)}MB`);

// ١١) الموديل في مكان واحد للجهاز، مش جوه مجلد المكتب
ok('١١ الموديل بره مجلد بيانات المكتب', path.resolve(path.dirname(target)) === path.resolve(path.join(aiHome, 'models')), target);
ok('١١ب مجلد المكتب مالوش علاقة بمسار الموديل', !target.startsWith(dataDir));

// ١٢) موديل كامل موجود في مجلد مكتب قديم: بيتنقل، مفيش تنزيل ومفيش بصمة
reset();
const oldOffice = path.join(appData, 'LegalAIPro-Offices', 'office-1798306048451', 'ai', 'models');
fs.mkdirSync(oldOffice, { recursive: true });
fs.writeFileSync(path.join(oldOffice, model.fileName), payload);
const oldStat = fs.statSync(path.join(oldOffice, model.fileName));
fs.writeFileSync(path.join(oldOffice, `${model.fileName}.sha256`), JSON.stringify({
  version: 2, sha256: expected, size: oldStat.size, mtimeMs: oldStat.mtimeMs, verifiedAt: new Date().toISOString(),
}));
const before12 = requests;
hashCalls = 0;
await ensureModel(model);
ok('١٢ موديل مكتب قديم اتنقل بدون طلب شبكة', requests === before12 && fs.statSync(target).size === TOTAL, `requests=${requests - before12}`);
ok('١٢ب الماركر اتنقل مع الملف فمفيش بصمة تانية', hashCalls === 0 && markerSha() === expected, `hashCalls=${hashCalls}`);
ok('١٢ج الملف القديم اتشال من مجلد المكتب القديم', !fs.existsSync(path.join(oldOffice, model.fileName)));

// ١٣) ملف جزء كبير في مجلد قديم: التنزيل بيكمّل منه بدل ما يبدأ من صفر
reset();
const oldPartialOffice = path.join(appData, 'LegalAIPro-Offices', 'office-1798306093076', 'ai', 'models');
fs.mkdirSync(oldPartialOffice, { recursive: true });
fs.writeFileSync(path.join(oldPartialOffice, `${model.fileName}.part`), payload.subarray(0, Math.floor(TOTAL / 4)));
const rangesBefore13 = rangeRequests;
await ensureModel(model);
ok('١٣ تنزيل مكمّل من ملف الجزء القديم', rangeRequests > rangesBefore13 && fs.statSync(target).size === TOTAL, `ranges=${rangeRequests - rangesBefore13}`);

reset();
server.close();
fs.rmSync(dataDir, { recursive: true, force: true });
fs.rmSync(aiHome, { recursive: true, force: true });
fs.rmSync(appData, { recursive: true, force: true });
console.log(`AI_MODEL_STATE_OK ${checks} checks`);
