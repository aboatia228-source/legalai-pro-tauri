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

function writeState(patch) {
  const next = { ...patch, model: MODEL.id, baseUrl: SERVER_BASE, updatedAt: new Date().toISOString() };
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
  if (size === MODEL.sizeBytes) {
    hubLog(`ai model verifying: ${MODEL.id} (${size} بايت)`);
    const hash = await sha256File(target, ({ progress }) => {
      writeState({ state: 'verifying', progress, detail: `التحقق من ملف الموديل: ${progress}%` });
    });
    if (hash === MODEL.sha256) {
      try { fs.writeFileSync(marker, hash); } catch {}
      hubLog('ai model verified: بصمة الملف مطابقة');
      return target;
    }
    hubLog('ai model hash mismatch: بصمة الملف مختلفة — الملف هيتشال ويتنزّل من جديد');
    try { fs.unlinkSync(target); } catch {}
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
    try { fs.unlinkSync(target); } catch {}
    const detail = 'بصمة الموديل اللي اتنزّل مش مطابقة — الملف اتشال، والتنزيل هيعيد من الأول.';
    writeState({ state: 'error', progress: 0, detail });
    hubLog(`ai model hash mismatch after download: ${hash} != ${MODEL.sha256}`);
    throw new Error(detail);
  }
  try { fs.writeFileSync(marker, hash); } catch {}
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
      : { state: 'error', code: 'ENGINE_NOT_READY', progress: 100, detail: 'المحرك ما اشتغلش في ١٥ دقيقة — جرّب «إعادة المحاولة».' }
  );
  return ok;
}

async function main() {
  for (;;) {
    try {
      await runOnce();
    } catch (err) {
      const detail = String((err && err.message) || err).slice(0, 200);
      writeState({ state: 'error', code: 'MODEL_PREP_FAILED', progress: 0, detail });
      hubLog(`ai runtime cycle failed: ${detail}`);
    }
    // بنقعد مستنيين: إما طلب «إعادة المحاولة» من الواجهة، أو «تحقق من الملف»،
    // أو ١٠ دقايق نعيد لوحدنا. قبل كده كانت الدورة بتشتغل مرة وتقف خلاص.
    const deadline = Date.now() + 10 * 60 * 1000;
    for (;;) {
      if (takeRequest(verifyRequestPath())) {
        const target = modelPath();
        try { fs.unlinkSync(`${target}.sha256`); } catch {}
        hubLog('ai model verify requested from UI');
        break;
      }
      if (takeRequest(retryRequestPath())) {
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
