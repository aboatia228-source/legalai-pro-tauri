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
const { MODEL, SETTINGS } = require('./aiModel.cjs');
const { downloadFile, partialBytes } = require('./aiDownload.cjs');
const { sha256File } = require('./fileDigest.cjs');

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

function modelPath() {
  return path.join(runtimeRoot(), 'models', MODEL.fileName);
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
function modelFacts() {
  const file = modelPath();
  let bytes = 0;
  let actual = '';
  let verifiedAt = '';
  try { bytes = fs.statSync(file).size; } catch {}
  try { actual = String(fs.readFileSync(`${file}.sha256`, 'utf-8')).trim(); } catch {}
  // وقت التحقق = وقت كتابة ملف البصمة (بس لما البصمة موجودة ومطابقة).
  if (actual && actual === MODEL.sha256) {
    try { verifiedAt = new Date(fs.statSync(`${file}.sha256`).mtimeMs).toISOString(); } catch {}
  }
  return { modelBytes: bytes, expectedSha256: MODEL.sha256, actualSha256: actual, verifiedAt };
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
function mismatchMarkerPath() {
  return `${modelPath()}.mismatch`;
}

function knownMismatch(target) {
  try {
    const marker = JSON.parse(fs.readFileSync(mismatchMarkerPath(), 'utf-8'));
    const stat = fs.statSync(target);
    return marker && marker.size === stat.size && marker.mtimeMs === stat.mtimeMs ? marker : null;
  } catch {
    return null;
  }
}

function rememberMismatch(target, actual) {
  try {
    const stat = fs.statSync(target);
    fs.writeFileSync(mismatchMarkerPath(), JSON.stringify({ size: stat.size, mtimeMs: stat.mtimeMs, actual, expected: MODEL.sha256, at: new Date().toISOString() }), 'utf-8');
  } catch { /* ignore */ }
}

function hashMismatchState(actual) {
  // قرار المستخدم: إعادة تنزيل 3 جيجا ما بتحصلش لوحدها. الملف بيفضل مكانه،
  // والشاشة بتقول الحقيقة، والتنزيل التاني بيبدأ بضغطة «إعادة التنزيل» بس.
  const detail = 'ملف الموديل اللي على الجهاز بصمته مش مطابقة. الملف ما اتشالش — دوس «إعادة التنزيل» عشان ينزّل نسخة سليمة.';
  writeState({ state: 'error', code: 'HASH_MISMATCH', progress: 100, detail, actualSha256: actual });
  hubLog(`ai model hash mismatch: ${actual} != ${MODEL.sha256} (file kept, waiting for an explicit retry)`);
}

async function ensureModel() {
  const target = modelPath();
  fs.mkdirSync(path.dirname(target), { recursive: true });
  const marker = `${target}.sha256`;

  // 1) الملف كامل وموثّق؟ خلصنا.
  let size = 0;
  try { size = fs.statSync(target).size; } catch {}
  if (size === MODEL.sizeBytes && fs.existsSync(marker)) {
    hubLog(`ai model ready: ${MODEL.id} (${size} بايت)`);
    return target;
  }

  // 2) الملف موجود بحجمه الصح بس من غير بصمة: بنتحقق منه (بتقدّم).
  if (size === MODEL.sizeBytes && fs.existsSync(mismatchMarkerPath())) {
    const known = knownMismatch(target);
    if (known) {
      hashMismatchState(String(known.actual || ''));
      throw new Error('HASH_MISMATCH');
    }
  }
  if (size === MODEL.sizeBytes) {
    hubLog(`ai model verifying: ${MODEL.id} (${size} بايت)`);
    const hash = await sha256File(target, ({ progress }) => {
      writeState({ state: 'verifying', progress, detail: `التحقق من ملف الموديل: ${progress}%` });
    });
    if (hash === MODEL.sha256) {
      try { fs.writeFileSync(marker, hash); } catch {}
      try { fs.unlinkSync(mismatchMarkerPath()); } catch {}
      writeState({ state: 'verifying', progress: 100, detail: 'الملف اتحقق منه', verifiedAt: new Date().toISOString() });
      hubLog('ai model verified: بصمة الملف مطابقة');
      return target;
    }
    rememberMismatch(target, hash);
    hashMismatchState(hash);
    throw new Error('HASH_MISMATCH');
  }

  // 3) مساحة كافية قبل ما نبدأ.
  const free = freeBytes(runtimeRoot());
  if (free >= 0 && free < MIN_FREE_BYTES) {
    const need = (MODEL.sizeBytes / 1073741824).toFixed(2);
    const detail = `مساحة القرص مش كافية: محتاج ${need} جيجا فاضية عشان ينزّل الموديل. فضّي مساحة وحاول تاني.`;
    writeState({ state: 'error', progress: 0, detail });
    hubLog(`ai model download blocked: ${detail}`);
    throw new Error('NOT_ENOUGH_DISK_SPACE');
  }

  // 4) التنزيل: محاولات متتالية بتكمل من نفس المكان (Range) بدل ما تقف.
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
    hubLog(`ai model download attempt ${attempt + 1}: starting at ${already} من ${MODEL.sizeBytes} بايت`);
    try {
      await downloadFile(MODEL.url, target, {
        totalBytes: MODEL.sizeBytes,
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
            detail: `تنزيل موديل ${MODEL.id}: ${progress}% (محاولة ${attempt + 1} من ${delaysMs.length})`,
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

  // 5) البصمة بعد التنزيل — بتقدّم، ولو مختلفة الملف يتشال ويتنزّل تاني.
  const hash = await sha256File(target, ({ progress }) => {
    writeState({ state: 'verifying', progress, detail: `التحقق من ملف الموديل: ${progress}%` });
  });
  if (hash !== MODEL.sha256) {
    rememberMismatch(target, hash);
    hashMismatchState(hash);
    throw new Error('HASH_MISMATCH');
  }
  try { fs.unlinkSync(mismatchMarkerPath()); } catch {}
  try { fs.writeFileSync(marker, hash); } catch {}
  writeState({ state: 'verifying', progress: 100, detail: 'الملف اتحقق منه', verifiedAt: new Date().toISOString() });
  hubLog(`ai model downloaded and verified: ${MODEL.id} (${MODEL.sizeBytes} بايت)`);
  return target;
}

function spawnServer(exe, args, cwd) {
  const child = spawn(exe, args, { cwd, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
  child.stdout.on('data', () => {});
  child.stderr.on('data', () => {});
  child.on('exit', (code) => {
    writeState({ state: 'error', detail: `محرك الذكاء وقف (كود ${code})` });
    process.exitCode = 1;
  });
  return child;
}

function serverArgs(modelFile) {
  return [
    '--model', modelFile,
    '--host', SERVER_HOST,
    '--port', String(SERVER_PORT),
    '--ctx-size', String(SETTINGS.contextSize),
    '--threads', String(Math.min(4, Math.max(2, (os.cpus() || []).length || 4))),
    '--threads-batch', String(Math.min(4, Math.max(2, (os.cpus() || []).length || 4))),
    '--parallel', String(SETTINGS.parallel),
    '--jinja',
    '--reasoning', 'off',
    '--reasoning-budget', '0',
    '--alias', MODEL.id,
    '--no-ui',
  ];
}

/** طلب إعادة محاولة من الواجهة: ملف في مجلد البيانات — القناة الوحيدة المتاحة. */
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
  // حارس ذاكرة: 8 جيجا على جهاز المكتب، والموديل لوحده ~3.2 جيجا + KV/حساب
  // ~1 جيجا. لو المتاح مش كفاية بنقولها بوضوح بدل ما الجهاز يهنج وياخد
  // البرنامج معاه.
  const freeRam = os.freemem();
  const needRam = MODEL.sizeBytes + 1200 * 1024 * 1024;
  if (freeRam > 0 && freeRam < needRam) {
    const freeGb = (freeRam / 1073741824).toFixed(1);
    const needGb = (needRam / 1073741824).toFixed(1);
    const detail = `الذاكرة المتاحة ${freeGb} جيجا والمحرك محتاج ${needGb} جيجا. اقفل البرامج التانية (والمتصفح) وجرّب «إعادة المحاولة».`;
    writeState({ state: 'error', code: 'LOW_MEMORY', progress: 100, detail });
    hubLog(`ai engine not started: low memory (${freeGb} GB free, needs ${needGb} GB)`);
    return false;
  }
  writeState({ state: 'loading', progress: 100, detail: 'تحميل الموديل في الذاكرة' });
  spawnServer(path.join(dir, 'llama-server.exe'), serverArgs(modelFile), dir);
  hubLog('ai engine loading model into memory');
  const loadStart = Date.now();
  const ticker = setInterval(() => {
    const mins = Math.floor((Date.now() - loadStart) / 60000);
    writeState({ state: 'loading', progress: 100, detail: `بيجهّز الموديل في الذاكرة… (${mins} دقيقة)` });
  }, 30000);
  const ok = await waitHealth(900000);
  clearInterval(ticker);
  hubLog(ok ? 'ai engine ready' : 'ai engine failed to become ready within 15 minutes');
  writeState(
    ok
      ? { state: 'ready', progress: 100, detail: `${MODEL.id} جاهز على ${SERVER_BASE}` }
      : { state: 'error', code: 'ENGINE_NOT_READY', progress: 100, detail: 'المحرك ما اشتغلش في 15 دقيقة — جرّب «إعادة المحاولة».' }
  );
  return ok;
}

async function main() {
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

main().catch((err) => {
  writeState({ state: 'error', progress: 0, detail: String((err && err.message) || err).slice(0, 200) });
  process.exitCode = 1;
});
