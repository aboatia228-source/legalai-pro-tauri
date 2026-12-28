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
const { downloadFile, partialBytes, partPath } = require('./aiDownload.cjs');
const { sha256File } = require('./fileDigest.cjs');
const { appendCrash, installCrashHandlers } = require('./crashLog.cjs');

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

function runtimeRoot() {
  return path.join(dataDir(), 'ai');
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
  let actual = '';
  let verifiedAt = '';
  try { bytes = fs.statSync(file).size; } catch {}
  try { actual = String(fs.readFileSync(`${file}.sha256`, 'utf-8')).trim(); } catch {}
  // وقت التحقق = وقت كتابة ملف البصمة (بس لما البصمة موجودة ومطابقة).
  if (actual && actual === model.sha256) {
    try { verifiedAt = new Date(fs.statSync(`${file}.sha256`).mtimeMs).toISOString(); } catch {}
  }
  return { modelBytes: bytes, expectedSha256: model.sha256, actualSha256: actual, verifiedAt };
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

function freeBytes(dir) {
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
 * كتابة ملف صغير (بصمة/علامة) بشكل ذرّي: ملف مؤقت + fsync + rename. الكتابة
 * المباشرة كانت بتسيب ملف بصمة فاضي أو نصّه لو العملية وقعت في نصها، والفحص
 * بعدها كان بيعدّه «موثّق» لأنه بيسأل «الملف موجود؟» بس.
 */
function writeFileAtomic(file, content) {
  const tmp = `${file}.tmp-${process.pid}`;
  let fd = null;
  try {
    fd = fs.openSync(tmp, 'w');
    fs.writeSync(fd, content);
    fs.fsyncSync(fd);
  } finally {
    try { if (fd !== null) fs.closeSync(fd); } catch {}
  }
  fs.renameSync(tmp, file);
  try {
    const dirFd = fs.openSync(path.dirname(file), 'r');
    try { fs.fsyncSync(dirFd); } finally { fs.closeSync(dirFd); }
  } catch { /* ويندوز بيرفض فتح مجلد */ }
}

/** البصمة المحفوظة بترجع بس لو محتواها هو بصمة الموديل المطلوب فعلًا. */
function readMarker(marker, model = MODEL) {
  try {
    return String(fs.readFileSync(marker, 'utf-8')).trim() === model.sha256;
  } catch {
    return false;
  }
}

function statSize(file) {
  try { return fs.statSync(file).size; } catch { return 0; }
}

async function ensureModel(model = MODEL) {
  const target = modelPath(model);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  const marker = `${target}.sha256`;

  // 0) الموديلات القديمة بتتشال قبل أي تنزيل: بتفضّي ٣ جيجا على القرص، وبتمنع
  // إنها تدخل في النسخة الاحتياطية الكاملة (اللي كانت بتفشل فوق ٢ جيجا).
  removeObsoleteModels(model);

  // 1) الملف كامل وبصمته محفوظة ومطابقة؟ خلصنا.
  let size = statSize(target);
  if (size === model.sizeBytes && readMarker(marker, model)) {
    hubLog(`ai model ready: ${model.id} (${size} بايت)`);
    return target;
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
    hubLog(`ai model verifying: ${model.id} (${size} بايت)`);
    const hash = await sha256File(target, ({ progress }) => {
      writeState({ state: 'verifying', progress, detail: `التحقق من ملف الموديل: ${progress}%` });
    });
    if (hash === model.sha256) {
      try { writeFileAtomic(marker, hash); } catch {}
      try { fs.unlinkSync(mismatchMarkerPath(model)); } catch {}
      writeState({ state: 'verifying', progress: 100, detail: 'الملف اتحقق منه', verifiedAt: new Date().toISOString() });
      hubLog('ai model verified: بصمة الملف مطابقة');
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
  const free = freeBytes(runtimeRoot());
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
  const hash = await sha256File(target, ({ progress }) => {
    writeState({ state: 'verifying', progress, detail: `التحقق من ملف الموديل: ${progress}%` });
  });
  if (hash !== model.sha256) {
    rememberMismatch(target, hash, model);
    hashMismatchState(hash, model);
    throw new Error('HASH_MISMATCH');
  }
  try { fs.unlinkSync(mismatchMarkerPath(model)); } catch {}
  writeFileAtomic(marker, hash);
  writeState({ state: 'verifying', progress: 100, detail: 'الملف اتحقق منه', verifiedAt: new Date().toISOString() });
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
 * للمحرك يبدأ على ٧٣٦ ميجا فاضية ويرمي الجهاز كله في الـpagefile أول توليد.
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

function mb(bytes) {
  return Math.round(Number(bytes) / MIB);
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
  if (freed > 0) hubLog(`ai obsolete model files removed: ${mb(freed)} MB freed`);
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
  let lastFailure = null;

  for (const contextSize of ladder) {
    const need = requiredBytes(geometry, contextSize);
    const free = os.freemem();
    hubLog(
      `ai memory check: ctx=${contextSize} kv=${mb(kvBytes(geometry, contextSize))} MB need=${mb(need)} MB free=${mb(free)} MB ` +
        `geometry=${geometry.source} layers=${geometry.blockCount} kvHeads=${geometry.kvHeads}`
    );
    if (free > 0 && free < need) {
      lastFailure = {
        code: 'LOW_MEMORY',
        detail: `الذاكرة المتاحة ${mb(free)} ميجا، والمحرك محتاج ${mb(need)} ميجا على سياق ${contextSize}.`,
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
        kvCacheMb: mb(kvBytes(geometry, contextSize)),
        detail: `${MODEL.id} جاهز على ${SERVER_BASE} (سياق ${contextSize}، قمة الاستهلاك ${attempt.peakRssMb} ميجا)`,
      });
      return true;
    }
    lastFailure = {
      code: attempt.memoryError ? 'LOW_MEMORY' : 'ENGINE_NOT_READY',
      detail: attempt.memoryError
        ? `المحرك ما قدرش يحجز ذاكرة على سياق ${contextSize} (المتاح ${mb(os.freemem())} ميجا، والمطلوب ${mb(need)} ميجا).`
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

async function main() {
  installCrashHandlers(dataDir(), 'ai-runtime');
  if (!takeRuntimeLock()) return;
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
