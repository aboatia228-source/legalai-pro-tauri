'use strict';
/**
 * محرك الذكاء المحلي لنسخة Tauri — من غير إلكترون.
 *
 * نفس اللي aiRuntime.cjs بيعمله في غلاف إلكترون: بينزّل الموديل لو ناقص،
 * بيتأكد من بصمته، بيشغّل llama-server من موارد الحزمة، بيكتب الحالة في
 * ai-runtime-state.json، وبيستقبل طلب إعادة المحاولة من الواجهة بملف.
 *
 * بيتشغّل بـnode الـsidecar اللي جوه الحزمة، من هوك التثبيت أو أول تشغيل.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const { spawn } = require('child_process');
const { MODEL, SETTINGS, MIB, OBSOLETE_MODEL_FILES } = require('./aiModel.cjs');
const { downloadFile, partialBytes, partPath, flushFile } = require('./aiDownload.cjs');
const { sha256File } = require('./fileDigest.cjs');
const { appendCrash, installCrashHandlers } = require('./crashLog.cjs');
const { toMb } = require('./sysMem.cjs');
const { writeFileAtomic } = require('./backupSnapshot.cjs');

const SERVER_HOST = '127.0.0.1';
const SERVER_PORT = 11435;
const SERVER_BASE = `http://${SERVER_HOST}:${SERVER_PORT}`;
const MIN_FREE_BYTES = MODEL.sizeBytes + 512 * 1024 * 1024; // الموديل + هامش

function dataDir() {
  const fromEnv = String(process.env.LEGALAI_DATA_DIR || '').trim();
  if (fromEnv) return fromEnv;
  const base = String(process.env.LOCALAPPDATA || '').trim() || path.join(os.homedir(), 'AppData', 'Local');
  return path.join(base, 'LegalAIPro-Main');
}

function partialBytesOf(target) {
  return partialBytes(target);
}

/**
 * مكان الموديل: على مستوى الجهاز، بره مجلدات المكاتب.
 *
 * قبل كده الموديل كان بيتنزّل جوه مجلد المكتب نفسه (`<office>/ai/models`)،
 * ولما البرنامج يفتح مكتب جديد (مجلد تاني) الموديل ما بيكونش جواه — فينزّل
 * 2.36 جيجا من الأول تاني. الموديل واحد للجهاز كله، فأي مكتب بيفتحه بيلاقيه.
 * `LEGALAI_AI_HOME` للاختبارات أو لمكان مخصص.
 */
function aiHome() {
  const fromEnv = String(process.env.LEGALAI_AI_HOME || '').trim();
  if (fromEnv) return fromEnv;
  const base = String(process.env.LOCALAPPDATA || '').trim() || path.join(os.homedir(), 'AppData', 'Local');
  return path.join(base, 'LegalAIPro-AI');
}

function runtimeRoot() {
  return aiHome();
}

function modelPath(model = MODEL) {
  return path.join(runtimeRoot(), 'models', model.fileName);
}

function statePath() {
  return path.join(dataDir(), 'ai-runtime-state.json');
}

/** مكان المحرك: موارد الحزمة، أو متغير بيئة للتطوير. */
function serverDir() {
  const fromEnv = String(process.env.LEGALAI_AI_RUNTIME_DIR || '').trim();
  const candidates = [fromEnv, path.join(__dirname, '..', 'ai-runtime'), path.join(__dirname, '..', 'build', 'ai-runtime')].filter(Boolean);
  for (const dir of candidates) {
    try {
      if (fs.existsSync(path.join(dir, 'llama-server.exe'))) return dir;
    } catch {}
  }
  return '';
}

/** سطر واضح في hub.log لكل خطوة مصيرية في تنزيل الموديل. */
function hubLog(line) {
  try {
    fs.mkdirSync(dataDir(), { recursive: true });
    fs.appendFileSync(path.join(dataDir(), 'hub.log'), `[${new Date().toISOString()}] ${line}\n`);
  } catch {}
}

/** حقائق الملف على القرص: الحجم الفعلي والبصمة المحفوظة — بتظهر في الشاشة. */
function modelFacts(model = MODEL) {
  const file = modelPath(model);
  let bytes = 0;
  try { bytes = fs.statSync(file).size; } catch {}
  const marker = readMarkerInfo(`${file}.sha256`);
  const actual = marker ? marker.sha256 : '';
  // وقت التحقق = اللي مكتوب في البصمة نفسها (بس لما البصمة مطابقة للموديل).
  const verifiedAt = marker && marker.sha256 === model.sha256 ? String(marker.verifiedAt || '') : '';
  return {
    modelBytes: bytes,
    expectedSha256: model.sha256,
    actualSha256: actual,
    verifiedAt,
    modelSizeOnDisk: marker ? marker.size : 0,
    modelMtimeMs: marker ? marker.mtimeMs : 0,
  };
}

function readState() {
  try { return JSON.parse(fs.readFileSync(statePath(), 'utf-8')) || {}; } catch { return {}; }
}

function writeState(patch) {
  // دمج مع الحالة السابقة: قبل كده كل كتابة كانت بتبدّل الكائن كله، فأي دورة
  // جديدة (أو إعادة تشغيل المحرك) كانت بتمسح downloadedBytes/totalBytes —
  // والشاشة تنط لـ«0%» و«بيحسب الحجم…» كأن التنزيل بدأ من الأول.
  const next = { ...readState(), code: '', ...modelFacts(), ...patch, model: MODEL.id, baseUrl: SERVER_BASE, updatedAt: new Date().toISOString() };
  try {
    fs.mkdirSync(dataDir(), { recursive: true });
    fs.writeFileSync(statePath(), JSON.stringify(next), 'utf-8');
  } catch {}
  return next;
}

function diskFreeBytes(dir) {
  try {
    const stat = fs.statfsSync(dir);
    return Number(stat.bavail) * Number(stat.bsize);
  } catch {
    return -1;
  }
}

function probeHealth(timeoutMs) {
  return new Promise((resolve) => {
    const req = http.get({ host: SERVER_HOST, port: SERVER_PORT, path: '/health', timeout: timeoutMs || 1500 }, (res) => {
      res.resume();
      resolve(res.statusCode === 200);
    });
    req.on('error', () => resolve(false));
    req.on('timeout', () => {
      req.destroy();
      resolve(false);
    });
  });
}

async function waitHealth(totalMs) {
  const started = Date.now();
  while (Date.now() - started < totalMs) {
    if (await probeHealth(1500)) return true;
    await new Promise((r) => setTimeout(r, 1000));
  }
  return false;
}

/**
 * قفل المحرك: عملية واحدة بس. الغلاف بيشغّل المحرك مع كل مرة الهب يقوم، وماكانش
 * فيه أي حاجة بتمنع نسخة تانية — فكل فتح للبرنامج كان بيضيف عملية تنزيل تانية
 * على نفس ملف الـ.part، والملف يتخرّب والحلقة ما بتخلصش.
 */
function runtimeLockPath() {
  return path.join(dataDir(), 'ai-runtime.lock');
}

function pidAlive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return Boolean(err && err.code === 'EPERM');
  }
}

function takeRuntimeLock() {
  const file = runtimeLockPath();
  try {
    const held = JSON.parse(fs.readFileSync(file, 'utf-8'));
    if (held && Number(held.pid) > 0 && pidAlive(Number(held.pid))) {
      hubLog(`ai runtime already running (pid ${held.pid}) — this copy exits`);
      return false;
    }
    hubLog('ai runtime lock was stale — taking it over');
  } catch { /* مفيش قفل */ }
  try {
    fs.mkdirSync(dataDir(), { recursive: true });
    fs.writeFileSync(file, JSON.stringify({ pid: process.pid, startedAt: new Date().toISOString() }), 'utf-8');
  } catch { /* best effort */ }
  const release = () => {
    try {
      const held = JSON.parse(fs.readFileSync(file, 'utf-8'));
      if (Number(held.pid) === process.pid) fs.unlinkSync(file);
    } catch { /* ignore */ }
  };
  process.on('exit', release);
  process.on('SIGINT', () => { release(); process.exit(0); });
  process.on('SIGTERM', () => { release(); process.exit(0); });
  return true;
}

/** بصمة مش مطابقة اتسجلت — ما نعيدش حساب 3 جيجا كل دورة، وما نمسحش الملف. */
function mismatchMarkerPath(model = MODEL) {
  return `${modelPath(model)}.mismatch`;
}

function knownMismatch(target, model = MODEL) {
  try {
    const marker = JSON.parse(fs.readFileSync(mismatchMarkerPath(model), 'utf-8'));
    const stat = fs.statSync(target);
    return marker && marker.size === stat.size && marker.mtimeMs === stat.mtimeMs ? marker : null;
  } catch {
    return null;
  }
}

function rememberMismatch(target, actual, model = MODEL) {
  try {
    const stat = fs.statSync(target);
    writeFileAtomic(mismatchMarkerPath(model), JSON.stringify({ size: stat.size, mtimeMs: stat.mtimeMs, actual, expected: model.sha256, at: new Date().toISOString() }));
  } catch { /* ignore */ }
}

function hashMismatchState(actual, model = MODEL) {
  // قرار المستخدم: إعادة تنزيل 3 جيجا ما بتحصلش لوحدها. الملف بيفضل مكانه،
  // والشاشة بتقول الحقيقة، والتنزيل التاني بيبدأ بضغطة «إعادة التنزيل» بس.
  const detail = 'ملف الموديل اللي على الجهاز بصمته مش مطابقة. الملف ما اتشالش — دوس «إعادة التنزيل» عشان ينزّل نسخة سليمة.';
  writeState({ state: 'error', code: 'HASH_MISMATCH', progress: 100, detail, actualSha256: actual });
  hubLog(`ai model hash mismatch: ${actual} != ${model.sha256} (file kept, waiting for an explicit retry)`);
}

/**
 * ملف البصمة (الماركر) — النسخة التانية بتحمل حقيقة الملف اللي اتحسبت عليه:
 * البصمة + الحجم + وقت آخر تعديل. التلاتة مع بعض كفاية لإننا نثق في الملف
 * من غير ما نقراه: لو أي واحد فيهم اتغيّر يبقى الملف اتغيّر ولازم بصمة كاملة.
 * النسخة القديمة (نص البصمة لوحده) بتتقري وتترقّى مرة واحدة، مش بتترمي.
 */
const MARKER_VERSION = 2;
const MTIME_TOLERANCE_MS = 2;

function statOf(file) {
  try {
    const st = fs.statSync(file);
    return { size: st.size, mtimeMs: st.mtimeMs };
  } catch {
    return null;
  }
}

function readMarkerInfo(marker) {
  let raw = '';
  try {
    raw = String(fs.readFileSync(marker, 'utf-8')).trim();
  } catch {
    return null;
  }
  if (!raw) return null;
  if (raw.startsWith('{')) {
    try {
      const parsed = JSON.parse(raw);
      const sha256 = String(parsed && parsed.sha256 || '').trim();
      if (!sha256) return null;
      return {
        version: Number(parsed.version) || MARKER_VERSION,
        sha256,
        size: Number(parsed.size) || 0,
        mtimeMs: Number(parsed.mtimeMs) || 0,
        verifiedAt: String(parsed.verifiedAt || ''),
        trusted: parsed.trusted !== false,
      };
    } catch {
      return null;
    }
  }
  // ماركر قديم: نص البصمة بس، من غير حجم ولا وقت تعديل.
  return { version: 1, sha256: raw, size: 0, mtimeMs: 0, verifiedAt: '', trusted: true };
}

/** كتابة الماركر: ذرّية، ومصفّرة على القرص، وبعدها تصريف تاني بعد الـrename. */
function writeMarker(target, model = MODEL) {
  const stat = statOf(target);
  if (!stat) return false;
  const body = JSON.stringify({
    version: MARKER_VERSION,
    sha256: model.sha256,
    size: stat.size,
    mtimeMs: stat.mtimeMs,
    verifiedAt: new Date().toISOString(),
    model: model.id,
  });
  const marker = `${target}.sha256`;
  try {
    writeFileAtomic(marker, body);
    flushFile(marker);
    return true;
  } catch {
    return false;
  }
}

/**
 * قرار الثقة: الماركر بيغطي الملف اللي على القرص فعلًا؟
 * بيرجع { trusted, upgrade, reason } — upgrade معناها «البصمة صح بس محتاجة
 * تتكتب بالشكل الجديد» (ماركر قديم)، مش إعادة بصمة.
 */
function trustFromMarker(target, model = MODEL) {
  const stat = statOf(target);
  if (!stat) return { trusted: false, upgrade: false, reason: 'missing-file' };
  if (stat.size !== model.sizeBytes) return { trusted: false, upgrade: false, reason: 'size-changed' };
  const marker = readMarkerInfo(`${target}.sha256`);
  if (!marker) return { trusted: false, upgrade: false, reason: 'no-marker' };
  if (marker.sha256 !== model.sha256) return { trusted: false, upgrade: false, reason: 'marker-for-another-model' };
  if (marker.version < MARKER_VERSION || !marker.size || !marker.mtimeMs) {
    // ماركر قديم: البصمة دي اتحسبت للملف ده مرة، بس مش معروف على أي نسخة
    // منه. بنثق فيها وبنرقّيها، عشان ما نقراش 2٫25 جيجا تاني على الفاضي.
    return { trusted: true, upgrade: true, reason: 'legacy-marker' };
  }
  if (marker.size !== stat.size) return { trusted: false, upgrade: false, reason: 'size-changed' };
  if (Math.abs(marker.mtimeMs - stat.mtimeMs) > MTIME_TOLERANCE_MS) {
    return { trusted: false, upgrade: false, reason: 'mtime-changed' };
  }
  return { trusted: true, upgrade: false, reason: 'marker' };
}

function statSize(file) {
  try { return fs.statSync(file).size; } catch { return 0; }
}

/**
 * التحقق الكامل بيتشغّل مرة واحدة في الخلفية: اللي بيستناه هو تشغيل المحرك بس
 * (مفيش محرك بيشتغل على ملف مش متحقق منه)، وكل حاجة تانية — الهب، الشاشة،
 * حالة المكتب، وطلبات «إعادة المحاولة» — شغالة عادي وهو ماشي.
 */
let verificationTask = null;

function verifyModelOnce(target, model = MODEL) {
  if (verificationTask) return verificationTask;
  const task = (async () => {
    hubLog(`ai model verifying in background: ${model.id} (${statSize(target)} بايت)`);
    const hash = await sha256File(target, ({ progress }) => {
      writeState({ state: 'verifying', progress, detail: `التحقق من ملف الموديل: ${progress}%` });
      // ضغطة «إعادة المحاولة» أو «تحقق من الملف» من الشاشة بتوقف البصمة
      // الجارية بدل ما تستنى دقايق. الطلب نفسه ما بيتشالش هنا — الحلقة اللي
      // برّه هي اللي بتاخده وتنفّذه.
      if (fs.existsSync(retryRequestPath()) || fs.existsSync(verifyRequestPath())) {
        throw new Error('VERIFY_CANCELLED_BY_REQUEST');
      }
    });
    return hash;
  })();
  verificationTask = task;
  task.catch(() => {}).finally(() => {
    if (verificationTask === task) verificationTask = null;
  });
  return task;
}

/**
 * مجلدات الموديل القديمة على الجهاز: كل مكتب فتح قبل الفصل كان بينزّل الموديل
 * جوه مجلده، ومجلد النسخة القديمة (Electron)، ومجلدات الأعطال اللي اتنقلت بره
 * جذر المكاتب. الغرض منها تبنّي الملف الموجود بدل تنزيل 2.36 جيجا تاني.
 */
function legacyModelDirs(baseDataDir = dataDir()) {
  const dirs = [];
  const push = (dir) => {
    if (!dir) return;
    const resolved = path.resolve(dir);
    if (!dirs.some((d) => path.resolve(d) === resolved)) dirs.push(dir);
  };
  // مجلد بيانات المكتب الحالي (قبل الفصل كان الموديل جواه)
  push(path.join(baseDataDir, 'ai', 'models'));
  const local = String(process.env.LOCALAPPDATA || '').trim() || path.join(os.homedir(), 'AppData', 'Local');
  push(path.join(local, 'LegalAIPro-Main', 'ai', 'models'));
  // كل مجلدات المكاتب على الجهاز (ومجلدات الأعطال اللي اتنقلت بره الجذر)
  const appData = String(process.env.APPDATA || '').trim();
  if (appData) {
    for (const rootName of ['LegalAIPro-Offices', 'LegalAIPro-Orphans']) {
      const root = path.join(appData, rootName);
      let entries = [];
      try { entries = fs.readdirSync(root, { withFileTypes: true }); } catch { continue; }
      for (const entry of entries) {
        if (!entry.isDirectory()) continue;
        push(path.join(root, entry.name, 'ai', 'models'));
      }
    }
  }
  return dirs;
}

/** نقل ملف كبير: rename الأول (نفس القرص، فوري)، ولو فشل بننسخ ونشيل. */
function moveFile(from, to) {
  try {
    fs.renameSync(from, to);
    return true;
  } catch { /* أقراص مختلفة أو الملف مشغول */ }
  try {
    fs.copyFileSync(from, to);
    fs.unlinkSync(from);
    return true;
  } catch {
    return false;
  }
}

/**
 * تبنّي موديل موجود في مجلد قديم بدل ما يتنزّل من الشبكة تاني.
 *
 * الترتيب: ملف كامل بحجم الموديل الأول، وبعده أكبر ملف `.part` (عشان التنزيل
 * يكمّل من مكانه). البصمة المحفوظة جانبه بتتنقل معاه — الملف هو نفسه اللي
 * اتحسبت له — وبنكتب ماركر جديد على الحجم ووقت التعديل الجديدين، فمفيش بصمة
 * 2٫25 جيجا تتحسب تاني. لو مفيش بصمة صالحة، التحقق العادي هو اللي بيشتغل.
 * بيرجع 'full' أو 'partial' أو '' لو مفيش حاجة صالحة.
 */
function adoptExistingModel(target = modelPath(), model = MODEL) {
  const currentDir = path.resolve(path.dirname(target));
  const currentPart = statSize(`${target}.part`);
  const candidates = [];
  for (const dir of legacyModelDirs()) {
    if (path.resolve(dir) === currentDir) continue;
    const file = path.join(dir, model.fileName);
    const size = statSize(file);
    if (size === model.sizeBytes) {
      candidates.push({ file, size, marker: `${file}.sha256`, kind: 'full' });
      continue;
    }
    const partSize = statSize(`${file}.part`);
    if (partSize > currentPart) candidates.push({ file: `${file}.part`, size: partSize, marker: '', kind: 'partial' });
  }
  if (!candidates.length) return '';
  candidates.sort((a, b) => (a.kind === b.kind ? b.size - a.size : a.kind === 'full' ? -1 : 1));
  const best = candidates[0];
  const dest = best.kind === 'full' ? target : `${target}.part`;
  try { fs.mkdirSync(path.dirname(dest), { recursive: true }); } catch {}
  if (!moveFile(best.file, dest)) return '';
  if (best.kind === 'full') {
    let saved = null;
    try { saved = readMarkerInfo(best.marker); } catch { saved = null; }
    if (saved && saved.sha256 === model.sha256) writeMarker(target, model);
    hubLog(`ai model adopted from an old folder: ${best.file} (${Math.round(best.size / MIB)} MB)`);
    return 'full';
  }
  hubLog(`ai model partial adopted from an old folder: ${best.file} (${Math.round(best.size / MIB)} MB) — download resumes from it`);
  return 'partial';
}

async function ensureModel(model = MODEL) {
  const target = modelPath(model);
  fs.mkdirSync(path.dirname(target), { recursive: true });

  // 0) الموديلات القديمة بتتشال قبل أي تنزيل: بتفضّي 3 جيجا على القرص، وبتمنع
  // إنها تدخل في النسخة الاحتياطية الكاملة (اللي كانت بتفشل فوق 2 جيجا).
  removeObsoleteModels(model);

  // 0.5) موديل موجود في مجلد مكتب قديم (قبل ما الموديل يبقى على مستوى الجهاز):
  // بيتنقل هنا بدل ما يتنزّل من الشبكة تاني.
  if (!(statSize(target) === model.sizeBytes && trustFromMarker(target, model).trusted)) {
    if (adoptExistingModel(target, model)) {
      writeState({ state: 'starting', progress: 0, detail: 'الموديل الموجود على الجهاز بيتنقل لمكانه الجديد' });
    }
  }

  // 1) الماركر بيغطي الملف ده؟ (بصمة + حجم + وقت تعديل) — صفر قراية للملف.
  // ده المسار العادي: كل تشغيل كان بيقرا 2٫25 جيجا ويحسب البصمة من الأول.
  let size = statSize(target);
  const trust = trustFromMarker(target, model);
  if (size === model.sizeBytes && trust.trusted) {
    if (trust.upgrade) {
      writeMarker(target, model);
      hubLog('ai model marker upgraded to size+mtime (no hash needed)');
    }
    writeState({ state: 'starting', progress: 100, modelTrusted: true, verifiedBy: 'marker' });
    hubLog(`ai model ready: ${model.id} (${size} بايت) — بصمة محفوظة، مفيش فحص كامل`);
    return target;
  }
  if (size === model.sizeBytes) {
    hubLog(`ai model marker not enough (${trust.reason}) — full hash needed`);
  }

  // 2) الملف موجود بحجمه الصح بس من غير بصمة: بنتحقق منه (بتقدّم).
  if (size === model.sizeBytes && fs.existsSync(mismatchMarkerPath(model))) {
    const known = knownMismatch(target, model);
    if (known) {
      hashMismatchState(String(known.actual || ''), model);
      throw new Error('HASH_MISMATCH');
    }
  }
  if (size === model.sizeBytes) {
    let hash = '';
    try {
      hash = await verifyModelOnce(target, model);
    } catch (err) {
      if (String((err && err.message) || err) === 'VERIFY_CANCELLED_BY_REQUEST') {
        writeState({ state: 'retrying', progress: 0, detail: 'التحقق اتوقف بطلب منك، وبيرجع من أوله.' });
      }
      throw err;
    }
    if (hash === model.sha256) {
      writeMarker(target, model);
      try { fs.unlinkSync(mismatchMarkerPath(model)); } catch {}
      writeState({ state: 'starting', progress: 100, modelTrusted: true, verifiedBy: 'hash', verifiedAt: new Date().toISOString() });
      hubLog('ai model verified: بصمة الملف مطابقة (اتحفظت بالحجم ووقت التعديل)');
      return target;
    }
    rememberMismatch(target, hash, model);
    hashMismatchState(hash, model);
    throw new Error('HASH_MISMATCH');
  }

  // 3) ملف ناقص على القرص: بنضمّه للـ.part بدل ما نرميه وننزّل من الأول.
  // ده اللي بيحصل بعد وقوع النظام في نص الكتابة: الاسم النهائي موجود بحجم
  // أقل من المطلوب، والـ.part مفقود أو أصغر — فالتنزيل كان بيبدأ من صفر.
  if (size > 0) {
    const part = partPath(target);
    const partSize = statSize(part);
    if (size > partSize) {
      try {
        fs.renameSync(target, part);
        hubLog(`ai model partial target adopted: ${size} بايت بقت في ملف الجزء (بدل ما تتنزّل من الأول)`);
      } catch { /* ignore */ }
    } else {
      try { fs.unlinkSync(target); } catch {}
    }
  }

  // 4) مساحة كافية قبل ما نبدأ.
  const free = diskFreeBytes(runtimeRoot());
  if (free >= 0 && free < MIN_FREE_BYTES) {
    const need = (model.sizeBytes / 1073741824).toFixed(2);
    const detail = `مساحة القرص مش كافية: محتاج ${need} جيجا فاضية عشان ينزّل الموديل. فضّي مساحة وحاول تاني.`;
    writeState({ state: 'error', progress: 0, detail });
    hubLog(`ai model download blocked: ${detail}`);
    throw new Error('NOT_ENOUGH_DISK_SPACE');
  }

  // 5) التنزيل: محاولات متتالية بتكمل من نفس المكان (Range) بدل ما تقف.
  const delaysMs = [0, 5000, 15000, 45000, 120000, 300000];
  let lastError = '';
  let speedProbe = { at: 0, bytes: 0 };
  for (let attempt = 0; attempt < delaysMs.length; attempt += 1) {
    if (delaysMs[attempt] > 0) {
      const waitSec = Math.round(delaysMs[attempt] / 1000);
      writeState({
        state: 'retrying',
        progress: 0,
        attempt: attempt + 1,
        maxAttempts: delaysMs.length,
        nextRetryAt: new Date(Date.now() + delaysMs[attempt]).toISOString(),
        detail: `هيكمل التنزيل بعد ${waitSec} ثانية (محاولة ${attempt + 1} من ${delaysMs.length})`,
      });
      hubLog(`ai model retry ${attempt + 1} after ${waitSec}s: ${lastError}`);
      await new Promise((r) => setTimeout(r, delaysMs[attempt]));
    }
    const already = partialBytesOf(target);
    hubLog(`ai model download attempt ${attempt + 1}: starting at ${already} من ${model.sizeBytes} بايت`);
    try {
      await downloadFile(model.url, target, {
        totalBytes: model.sizeBytes,
        timeoutMs: 180000,
        onEvent: (e) => {
          if (e.kind === 'response') hubLog(`ai model response: status=${e.status} startAt=${e.startAt} content-range=${e.contentRange || '-'} accept-ranges=${e.acceptRanges || '-'}`);
          if (e.kind === 'restart') hubLog(`ai model resume unsupported: ${e.reason}`);
        },
        onProgress: ({ downloadedBytes, totalBytes, progress }) => {
          const now = Date.now();
          const prev = speedProbe;
          const bytesPerSec = prev.at && now > prev.at ? Math.round(((downloadedBytes - prev.bytes) * 1000) / (now - prev.at)) : 0;
          speedProbe = { at: now, bytes: downloadedBytes };
          writeState({
            state: 'downloading',
            progress,
            downloadedBytes,
            totalBytes,
            bytesPerSec,
            attempt: attempt + 1,
            maxAttempts: delaysMs.length,
            detail: `تنزيل موديل ${model.id}: ${progress}% (محاولة ${attempt + 1} من ${delaysMs.length})`,
          });
        },
      });
      lastError = '';
      break;
    } catch (err) {
      lastError = String((err && err.message) || err);
      hubLog(`ai model download attempt ${attempt + 1} failed: ${lastError}`);
      writeState({ state: 'downloading', progress: 0, detail: `التنزيل وقف: ${lastError} — بيكمّل تلقائيًا` });
    }
  }
  if (lastError) {
    const detail = `تنزيل الموديل فشل بعد ${delaysMs.length} محاولات: ${lastError}`;
    writeState({ state: 'error', progress: 0, detail });
    hubLog(`ai model download gave up: ${detail}`);
    throw new Error(detail);
  }

  // 6) البصمة بعد التنزيل — بتقدّم، ولو مختلفة الملف بيفضل مكانه بقرار المستخدم.
  const hash = await verifyModelOnce(target, model);
  if (hash !== model.sha256) {
    rememberMismatch(target, hash, model);
    hashMismatchState(hash, model);
    throw new Error('HASH_MISMATCH');
  }
  try { fs.unlinkSync(mismatchMarkerPath(model)); } catch {}
  writeMarker(target, model);
  writeState({ state: 'starting', progress: 100, modelTrusted: true, verifiedBy: 'hash', verifiedAt: new Date().toISOString() });
  hubLog(`ai model downloaded and verified: ${model.id} (${model.sizeBytes} بايت)`);
  return target;
}

const MEMORY_ERROR = /failed to allocate|out of memory|cannot allocate|not enough memory|bad_alloc|ggml_backend_alloc|insufficient memory/i;

/** تشغيل المحرك مع تجميع اللي بيتكتب في اللوج، عشان نعرف سبب الفشل بالظبط. */
function spawnServer(exe, args, cwd, ctxLabel) {
  const child = spawn(exe, args, { cwd, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
  const record = { memoryError: false, lastLines: [], exitCode: undefined };
  let markExited = () => {};
  record.exited = new Promise((resolve) => { markExited = resolve; });
  const onData = (chunk) => {
    for (const raw of String(chunk).split(/\r?\n/)) {
      const line = raw.trim();
      if (!line) continue;
      if (MEMORY_ERROR.test(line)) record.memoryError = true;
      if (/kv self size|model size|n_ctx|error|failed|abort/i.test(line)) {
        record.lastLines.push(line.slice(0, 200));
        if (record.lastLines.length > 12) record.lastLines.shift();
        hubLog(`engine[ctx=${ctxLabel}] ${line.slice(0, 200)}`);
      }
    }
  };
  // فشل التشغيل نفسه (الملف مش موجود، صلاحية، أو ذاكرة): من غير المستمع ده
  // العملية بترمي 'error' من غير مستمع، ووعد الخروج ما بيتحلّش أبدًا.
  child.on('error', (err) => {
    record.memoryError = record.memoryError || MEMORY_ERROR.test(String(err && err.message));
    record.spawnError = String((err && err.code) || (err && err.message) || err);
    appendCrash(dataDir(), 'ai-engine', `llama-server spawn failed ctx=${ctxLabel}: ${record.spawnError}`);
    hubLog(`ai engine spawn failed: ${record.spawnError}`);
    markExited(undefined);
  });
  child.stdout.on('data', onData);
  child.stderr.on('data', onData);
  child.on('exit', (code, signal) => {
    record.exitCode = code;
    // كود خروج المحرك سبب رئيسي لوقوع البرنامج: لازم يبقى مكتوب بالكود.
    appendCrash(dataDir(), 'ai-engine', `llama-server exit code=${code} signal=${signal || '-'} ctx=${ctxLabel}`);
    markExited(code);
  });
  return { child, record };
}

/**
 * هندسة الموديل من رأس ملف GGUF: عدد الطبقات ورؤوس الـKV وأطوال المفاتيح.
 * بنقرا أول ميجا بس وبنقف أول ما نلاقي المفاتيح المطلوبة، قبل مصفوفات
 * التوكنيزر الكبيرة. لو فشلنا، بنرجع صفر — والحساب بيقع على الحد الأدنى.
 */
function readModelGeometry(file) {
  const empty = { blockCount: 0, kvHeads: 0, keyLength: 0, valueLength: 0, source: 'none' };
  let fd = null;
  try {
    fd = fs.openSync(file, 'r');
    const buf = Buffer.alloc(1 << 20);
    const read = fs.readSync(fd, buf, 0, buf.length, 0);
    const data = buf.subarray(0, read);
    if (data.length < 24 || data.toString('utf-8', 0, 4) !== 'GGUF') return empty;
    let off = 24;
    let blockCount = 0;
    let kvHeads = 0;
    let headCount = 0;
    let keyLength = 0;
    let valueLength = 0;
    let embed = 0;
    const readString = () => {
      const len = Number(data.readBigUInt64LE(off));
      off += 8;
      if (off + len > data.length) throw new Error('short');
      const text = data.toString('utf-8', off, off + len);
      off += len;
      return text;
    };
    const sizes = { 0: 1, 1: 1, 2: 2, 3: 2, 4: 4, 5: 4, 6: 4, 7: 1, 10: 8, 11: 8, 12: 8 };
    const kvCount = Number(data.readBigUInt64LE(16));
    for (let i = 0; i < kvCount; i++) {
      const key = readString();
      const type = data.readUInt32LE(off);
      off += 4;
      if (type === 8) { readString(); continue; }
      if (type === 9) {
        const itemType = data.readUInt32LE(off);
        off += 4;
        const count = Number(data.readBigUInt64LE(off));
        off += 8;
        if (itemType === 8) {
          for (let j = 0; j < count; j++) readString();
        } else {
          off += (sizes[itemType] || 1) * count;
        }
        continue;
      }
      const size = sizes[type] || 1;
      if (key.endsWith('block_count')) blockCount = data.readUInt32LE(off);
      else if (key.endsWith('attention.head_count_kv')) kvHeads = data.readUInt32LE(off);
      else if (key.endsWith('attention.head_count')) headCount = data.readUInt32LE(off);
      else if (key.endsWith('attention.key_length')) keyLength = data.readUInt32LE(off);
      else if (key.endsWith('attention.value_length')) valueLength = data.readUInt32LE(off);
      else if (key.endsWith('embedding_length')) embed = data.readUInt32LE(off);
      off += size;
      if (blockCount && kvHeads && keyLength && valueLength) break;
    }
    if (!keyLength) keyLength = headCount && embed ? Math.round(embed / headCount) : 128;
    if (!valueLength) valueLength = keyLength;
    return {
      blockCount,
      kvHeads,
      keyLength,
      valueLength,
      source: blockCount && kvHeads ? 'gguf' : 'none',
    };
  } catch {
    return empty;
  } finally {
    try { if (fd !== null) fs.closeSync(fd); } catch {}
  }
}

/** حجم الـKV بالبايت لسياق معين — f16 افتراضي، والقياس من هندسة الموديل. */
function kvBytes(geometry, contextSize) {
  const { blockCount, kvHeads, keyLength, valueLength } = geometry;
  if (!blockCount || !kvHeads) return 0;
  return blockCount * kvHeads * (keyLength + valueLength) * contextSize * 2;
}

/**
 * المطلوب فعليًا في الرام: صفحات الموديل المحمّلة + KV + تجهيز المحرك + هامش
 * العملية + هامش النظام. الموديل كان مستثنى بحجة mmap، وده اللي كان بيسمح
 * للمحرك يبدأ على 736 ميجا فاضية ويرمي الجهاز كله في الـpagefile أول توليد.
 */
function residentModelBytes(model = MODEL) {
  const ratio = Number(SETTINGS.modelResidentRatio);
  return Math.round(model.sizeBytes * (Number.isFinite(ratio) && ratio > 0 ? ratio : 1));
}

function requiredBytes(geometry, contextSize, model = MODEL) {
  return (
    residentModelBytes(model) +
    kvBytes(geometry, contextSize) +
    Number(SETTINGS.computeReserveBytes || 0) +
    Number(SETTINGS.engineOverheadBytes || 0) +
    Number(SETTINGS.osReserveBytes || 0)
  );
}

/** قمة الاستهلاك الحقيقية للمحرك: VmHWM على لينكس، PeakWorkingSet64 على ويندوز. */
function peakRssMb(pid) {
  if (!pid) return Promise.resolve(0);
  if (process.platform === 'linux') {
    try {
      const status = fs.readFileSync(`/proc/${pid}/status`, 'utf-8');
      const match = status.match(/VmHWM:\s+(\d+) kB/);
      if (match) return Promise.resolve(Math.round(Number(match[1]) / 1024));
    } catch {}
    return Promise.resolve(0);
  }
  if (process.platform !== 'win32') return Promise.resolve(0);
  return new Promise((resolve) => {
    const ps = spawn(
      'powershell',
      ['-NoProfile', '-NonInteractive', '-Command', `try { (Get-Process -Id ${pid} -ErrorAction Stop).PeakWorkingSet64 } catch { 0 }`],
      { windowsHide: true }
    );
    let out = '';
    ps.stdout.on('data', (chunk) => { out += String(chunk); });
    ps.on('error', () => resolve(0));
    ps.on('close', () => {
      const value = Number(String(out).trim());
      resolve(Number.isFinite(value) && value > 0 ? Math.round(value / MIB) : 0);
    });
  });
}

function serverArgs(modelFile, contextSize = SETTINGS.contextSize) {
  const args = [
    '--model', modelFile,
    '--host', SERVER_HOST,
    '--port', String(SERVER_PORT),
    '--ctx-size', String(contextSize),
    '--threads', String(Math.min(4, Math.max(2, (os.cpus() || []).length || 4))),
    '--threads-batch', String(Math.min(4, Math.max(2, (os.cpus() || []).length || 4))),
    '--parallel', String(SETTINGS.parallel),
    ...(SETTINGS.batchSize ? ['--batch-size', String(SETTINGS.batchSize)] : []),
    ...(SETTINGS.ubatchSize ? ['--ubatch-size', String(SETTINGS.ubatchSize)] : []),
    '--jinja',
    '--reasoning', 'off',
    '--reasoning-budget', '0',
    '--alias', MODEL.id,
    '--no-ui',
  ];
  if (SETTINGS.loadMode) args.push('--load-mode', SETTINGS.loadMode);
  if (SETTINGS.kvCacheType) args.push('--cache-type-k', SETTINGS.kvCacheType, '--cache-type-v', SETTINGS.kvCacheType);
  return args;
}

/** محاولة تشغيل واحدة بسياق محدد، وبترجع قمة الاستهلاك وسبب الفشل لو فشلت. */
async function tryStart(modelFile, dir, contextSize) {
  const { child, record } = spawnServer(path.join(dir, 'llama-server.exe'), serverArgs(modelFile, contextSize), dir, contextSize);
  hubLog(`ai engine starting: ctx=${contextSize} load-mode=${SETTINGS.loadMode || 'auto'} pid=${child.pid || '?'}`);
  const loadStart = Date.now();
  let peak = 0;
  const sampler = setInterval(async () => {
    const sample = await peakRssMb(child.pid);
    if (sample > peak) peak = sample;
  }, 3000);
  const ticker = setInterval(() => {
    const mins = Math.floor((Date.now() - loadStart) / 60000);
    writeState({
      state: 'loading',
      progress: 100,
      contextSize,
      peakRssMb: peak,
      detail: `بيجهّز الموديل في الذاكرة… (${mins} دقيقة)`,
    });
  }, 30000);
  // لو المحرك مات (ذاكرة مش كفاية مثلًا) منستناش 15 دقيقة: بنفشل فورًا
  // ونجرب السياق الأصغر.
  const ok = await Promise.race([
    waitHealth(900000),
    record.exited.then(() => false),
  ]);
  clearInterval(sampler);
  clearInterval(ticker);
  const finalPeak = Math.max(peak, await peakRssMb(child.pid));
  if (!ok) {
    try { child.kill(); } catch {}
  }
  hubLog(`ai engine attempt ctx=${contextSize} ${ok ? 'ready' : 'failed'} peakRss=${finalPeak} MB exit=${record.exitCode === undefined ? 'running' : record.exitCode}`);
  return { ok, peakRssMb: finalPeak, memoryError: record.memoryError, exitCode: record.exitCode };
}

/** طلب إعادة محاولة من الواجهة: ملف في مجلد البيانات — القناة الوحيدة المتاحة. */
/**
 * بعد ما الموديل الجديد يتحقق، بنشيل الملفات القديمة من القرص (Q4_K_M 3.16 جيجا)
 * عشان مساحة الجهاز ما تتاكلش مرتين.
 */
function removeObsoleteModels(model = MODEL) {
  let freed = 0;
  for (const name of OBSOLETE_MODEL_FILES || []) {
    if (!name || name === model.fileName) continue;
    const file = path.join(runtimeRoot(), 'models', name);
    for (const target of [file, `${file}.sha256`, `${file}.part`]) {
      try {
        freed += fs.statSync(target).size;
        fs.unlinkSync(target);
      } catch {}
    }
  }
  if (freed > 0) hubLog(`ai obsolete model files removed: ${toMb(freed)} MB freed`);
  return freed;
}

function retryRequestPath() {
  return path.join(dataDir(), 'ai-retry-request');
}

function verifyRequestPath() {
  return path.join(dataDir(), 'ai-verify-request');
}

function takeRequest(file) {
  try {
    if (fs.existsSync(file)) {
      fs.unlinkSync(file);
      return true;
    }
  } catch {}
  return false;
}

/** دورة واحدة: فحص → تنزيل/تحقق → تشغيل → انتظار الجاهزية. */
async function runOnce() {
  writeState({ state: 'starting', progress: 0, detail: 'تجهيز محرك الذكاء المحلي' });
  if (await probeHealth(1200)) {
    writeState({ state: 'ready', progress: 100, detail: `${MODEL.id} شغال` });
    return true;
  }
  const dir = serverDir();
  if (!dir) {
    writeState({ state: 'error', code: 'ENGINE_MISSING', detail: 'محرك الذكاء المحلي مش موجود في النسخة (resources/ai-runtime).' });
    hubLog('ai engine missing: resources/ai-runtime/llama-server.exe not found');
    return false;
  }
  const modelFile = await ensureModel();
  // حارس ذاكرة مبني على أرقام الموديل نفسه: الـKV بيتحسب من هندسة GGUF
  // للسياق اللي هنشتغل عليه، والموديل بيتقرا بـmmap فمش داخل في الحساب كله.
  const geometry = readModelGeometry(modelFile);
  const ladder = Array.isArray(SETTINGS.contextLadder) && SETTINGS.contextLadder.length
    ? SETTINGS.contextLadder
    : [SETTINGS.contextSize];
  // الميزانية بتتكتب في ملف الحالة عشان الهب يستخدم نفس الأرقام في فحصه قبل
  // التوليد، بدل ما كل واحد يخمّن من عنده.
  try {
    writeState({
      needBytes: requiredBytes(geometry, ladder[0]),
      needBytesMin: requiredBytes(geometry, ladder[ladder.length - 1]),
      contextLadder: ladder,
      modelTrusted: true,
    });
  } catch { /* الحالة مش هي اللي بتوقف الشغل */ }
  let lastFailure = null;

  // بوابة واحدة قبل أي محاولة تشغيل: أصغر سياق في السلم هو أرضية الجهاز.
  // لو الأرضية دي مش داخلة في المتاح، مفيش فايدة من تجربة أي سياق — والمحرك
  // ما بيتشغّلش خالص. قبل كده كان بيدخل LOW_MEMORY ويحاول، فالجهاز يقع والهب
  // يتقتل ويعيد من جديد في نفس الحايطة (شاشة «محاولة من 13» عند المستخدم).
  const smallestContext = ladder[ladder.length - 1];
  const floorNeed = requiredBytes(geometry, smallestContext);
  const headroom = Number(SETTINGS.memoryHeadroomRatio) > 0 ? Number(SETTINGS.memoryHeadroomRatio) : 1;
  const floorWithHeadroom = Math.round(floorNeed * headroom);
  const freeNow = os.freemem();
  const modelAlone = residentModelBytes();
  hubLog(
    `ai memory gate: free=${toMb(freeNow)} MB floorNeed=${toMb(floorNeed)} MB (ctx ${smallestContext}) ` +
      `withHeadroom=${toMb(floorWithHeadroom)} MB modelAlone=${toMb(modelAlone)} MB headroom=${headroom}`
  );
  if (freeNow > 0 && freeNow < floorWithHeadroom) {
    const detail =
      `الذاكرة المتاحة ${toMb(freeNow)} ميجا، والمحرك محتاج ${toMb(floorWithHeadroom)} ميجا على أقل سياق (${smallestContext}). ` +
      `الموديل لوحده ${toMb(modelAlone)} ميجا. المحرك ما اتشغّلش. ` +
      `اقفل البرامج اللي بتاخد ذاكرة (المتصفح، واتساب، أي حاجة بتشتغل مع الويندوز) وجرّب تاني، أو شغّل المساعد لوحده من غير باقي البرامج.`;
    writeState({
      state: 'error',
      code: 'LOW_MEMORY',
      progress: 0,
      needBytes: floorWithHeadroom,
      needBytesMin: floorNeed,
      modelAloneBytes: modelAlone,
      freeBytes: freeNow,
      contextSize: smallestContext,
      detail,
    });
    hubLog(`ai engine refused: not enough memory — free=${toMb(freeNow)} MB need=${toMb(floorWithHeadroom)} MB modelAlone=${toMb(modelAlone)} MB`);
    return false;
  }

  for (const contextSize of ladder) {
    const need = requiredBytes(geometry, contextSize);
    const free = os.freemem();
    hubLog(
      `ai memory check: ctx=${contextSize} kv=${toMb(kvBytes(geometry, contextSize))} MB need=${toMb(need)} MB free=${toMb(free)} MB ` +
        `geometry=${geometry.source} layers=${geometry.blockCount} kvHeads=${geometry.kvHeads}`
    );
    if (free > 0 && free < Math.round(need * headroom)) {
      lastFailure = {
        code: 'LOW_MEMORY',
        detail: `الذاكرة المتاحة ${toMb(free)} ميجا، والمحرك محتاج ${toMb(need)} ميجا على سياق ${contextSize}.`,
      };
      continue; // جرّب سياق أصغر بدل ما تفشل
    }
    writeState({ state: 'loading', progress: 100, contextSize, detail: `تحميل الموديل في الذاكرة (سياق ${contextSize})` });
    const attempt = await tryStart(modelFile, dir, contextSize);
    if (attempt.ok) {
      writeState({
        state: 'ready',
        progress: 100,
        contextSize,
        peakRssMb: attempt.peakRssMb,
        kvCacheMb: toMb(kvBytes(geometry, contextSize)),
        detail: `${MODEL.id} جاهز على ${SERVER_BASE} (سياق ${contextSize}، قمة الاستهلاك ${attempt.peakRssMb} ميجا)`,
      });
      return true;
    }
    lastFailure = {
      code: attempt.memoryError ? 'LOW_MEMORY' : 'ENGINE_NOT_READY',
      detail: attempt.memoryError
        ? `المحرك ما قدرش يحجز ذاكرة على سياق ${contextSize} (المتاح ${toMb(os.freemem())} ميجا، والمطلوب ${toMb(need)} ميجا).`
        : `المحرك ما اشتغلش على سياق ${contextSize} خلال 15 دقيقة.`,
    };
    if (!attempt.memoryError) break; // مش مشكلة ذاكرة: تصغير السياق مش هيساعد
  }

  writeState({
    state: 'error',
    code: (lastFailure && lastFailure.code) || 'ENGINE_NOT_READY',
    progress: 100,
    detail: `${(lastFailure && lastFailure.detail) || 'المحرك ما اشتغلش.'} التفاصيل في hub.log.`,
  });
  hubLog(`ai engine failed: ${(lastFailure && lastFailure.detail) || 'unknown'}`);
  return false;
}

/**
 * أول دورة: المحرك ما يقومش مع الإقلاع لوحده.
 *
 * كان بيقوم مع البرنامج ويحجز الموديل والـKV قبل ما حد يستخدم المساعد. على
 * جهاز 8 جيجا ده بيخلي الجهاز على الحد، وأول توليد بيدفعه للـpagefile فيقع
 * الهب ويتقتل ويعيد. دلوقتي بيقعد idle، وبيشتغل لما حد يطلب المساعد من
 * الواجهة (الهب بيكتب ai-retry-request) أو يدوس «إعادة المحاولة».
 */
async function waitForFirstRequest() {
  writeState({
    state: 'idle',
    progress: 0,
    detail: 'الذكاء المحلي جاهز بيشتغل لما تطلبه — مش شغّال في الخلفية.',
  });
  hubLog('ai runtime idle at boot: waiting for a request (startOnBoot=false)');
  for (;;) {
    if (takeRequest(retryRequestPath()) || takeRequest(verifyRequestPath())) {
      hubLog('ai runtime start requested from UI');
      return true;
    }
    await new Promise((r) => setTimeout(r, 3000));
  }
}

async function main() {
  installCrashHandlers(dataDir(), 'ai-runtime');
  if (!takeRuntimeLock()) return;
  if (SETTINGS.startOnBoot === false) {
    await waitForFirstRequest();
  }
  for (;;) {
    try {
      await runOnce();
    } catch (err) {
      const detail = String((err && err.message) || err).slice(0, 200);
      writeState({ state: 'error', code: 'MODEL_PREP_FAILED', progress: 0, detail });
      hubLog(`ai runtime cycle failed: ${detail}`);
    }
    // بنقعد مستنيين: إما طلب «إعادة المحاولة» من الواجهة، أو «تحقق من الملف»،
    // أو 10 دقايق نعيد لوحدنا. قبل كده كانت الدورة بتشتغل مرة وتقف خلاص.
    const deadline = Date.now() + 10 * 60 * 1000;
    for (;;) {
      if (takeRequest(verifyRequestPath())) {
        const target = modelPath();
        try { fs.unlinkSync(`${target}.sha256`); } catch {}
        hubLog('ai model verify requested from UI');
        break;
      }
      if (takeRequest(retryRequestPath())) {
        // ضغطة صريحة من المستخدم: الملف اللي بصمته مش مطابقة بيتشال هنا بس.
        try {
          if (fs.existsSync(mismatchMarkerPath())) {
            fs.unlinkSync(mismatchMarkerPath());
            fs.unlinkSync(modelPath());
            hubLog('ai model retry: bad-hash model file removed by explicit request');
          }
        } catch { /* ignore */ }
        hubLog('ai model retry requested from UI');
        break;
      }
      if (Date.now() > deadline) break;
      await new Promise((r) => setTimeout(r, 3000));
    }
  }
}

module.exports = {
  ensureModel,
  adoptExistingModel,
  legacyModelDirs,
  aiHome,
  requiredBytes,
  kvBytes,
  residentModelBytes,
  serverArgs,
  modelPath,
  modelFacts,
  statePath,
  dataDir,
};

// بيتشغّل كسكربت من الغلاف. الاختبارات بتستورد الدوال من غير ما تشغّل الدورة.
if (require.main === module) {
  main().catch((err) => {
    writeState({ state: 'error', progress: 0, detail: String((err && err.message) || err).slice(0, 200) });
    process.exitCode = 1;
  });
}
