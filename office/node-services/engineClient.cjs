'use strict';
/**
 * عميل محرك الذكاء المحلي + حارسه — المكان الوحيد اللي الهب بيكلم بيه llama-server.
 *
 * السبب: الهب كان بيكلم المحرك بـ node:http مباشرة، والرد ماكانش عليه مستمعات
 * ولا ضمان إن الوعد يتحل. المحرك لما بيموت في نص الرد (ذاكرة خلصت، أو العملية
 * اتقتلت) الرد بيتقطع من غير 'end' ومن غير أي خطأ بيوصل للطلب — فالوعد بيفضل
 * معلّق للأبد. النتيجة: /api/ai ما بيرجعش خالص، الشاشة تقول «خدمة المكتب وقعت»،
 * وكل محاولة إعادة بتسيب طلب معلّق وراها. ده متقاس في
 * scripts/tests/engine-failure-survives.test.mjs على نفس النمط.
 * كل حاجة هنا بتحلّ مرة واحدة، وبتتعامل مع: خطأ الطلب، خطأ الرد، الرد المقطوع،
 * المهلة، والرد الأكبر من الحد.
 *
 * وفوق كده حارس واحد للمحرك: فحص ذاكرة قبل أي توليد، وقاطع (breaker) بعد
 * فشلين متتاليين بيرفض التوليد دقيقة ونص برسالة مفهومة بدل ما يفضل يخبط على
 * محرك ميت والمحاكة بتغرق الجهاز.
 */
const http = require('node:http');
const https = require('node:https');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crashLog = require('./crashLog.cjs');
const { freeMemBytes, toMb } = require('./sysMem.cjs');

const MIB = 1024 * 1024;
/** أقصى رد بنقبله من المحرك — الرد العادي نص واحد، والحد ده شبكة أمان للذاكرة. */
const MAX_BODY_BYTES = 8 * MIB;
/** فشلين ورا بعض = المحرك مش شغال بجد، مش غلطة عابرة. */
const BREAKER_THRESHOLD = 2;
const BREAKER_COOLDOWN_MS = 90 * 1000;
/** أقل ذاكرة فاضية نبدأ بيها توليد. تحت كده أي حجز جديد بيوقّع الجهاز. */
const MIN_GENERATION_HEADROOM = 400 * MIB;
/** لو الملف مش مكتوب لسه: تقدير متحفظ لمحرك Jais على سياق 2048. */
const DEFAULT_NEED_BYTES = 3500 * MIB;

let failures = 0;
let blockedUntil = 0;
let lastFailure = null;
let lastSuccessAt = '';

function dataDir() {
  const fromEnv = String(process.env.LEGALAI_DATA_DIR || '').trim();
  if (fromEnv) return fromEnv;
  const base = String(process.env.LOCALAPPDATA || '').trim() || path.join(os.homedir(), 'AppData', 'Local');
  return path.join(base, 'LegalAIPro-Main');
}

/** نفس ملف الحالة اللي محرك النسخة بيكتبه (بيقراه الهب في /api/ai/status). */
function readRuntimeState() {
  try {
    return JSON.parse(fs.readFileSync(path.join(dataDir(), 'ai-runtime-state.json'), 'utf-8')) || {};
  } catch {
    return {};
  }
}

/** اللي المحرك محتاجه فعلًا في الرام — من ملف الحالة، أو تقدير متحفظ. */
function needBytes(state) {
  const fromState = Number((state || readRuntimeState()).needBytes);
  return Number.isFinite(fromState) && fromState > 0 ? fromState : DEFAULT_NEED_BYTES;
}

function log(line) {
  try {
    crashLog.appendCrash(dataDir(), 'ai-engine-guard', line);
  } catch {
    /* السجل مش هو اللي بيوقف الشغل */
  }
}

/**
 * فحص قبل التوليد. مش بيمنع المحرك من إنه يشتغل (ده شغل محرك النسخة)، لكنه
 * بيمنع الهب من إنه يدفع جهازًا تعبان أكتر من طاقته ويموت معاه.
 */
let lastRefusalLogAt = 0;
function logRefusal(result) {
  const now = Date.now();
  if (now - lastRefusalLogAt < 60 * 1000) return;
  lastRefusalLogAt = now;
  log(`generation refused (${result.code}): ${result.message} | free=${result.freeMb}MB need=${result.needMb}MB`);
}

function preflight() {
  const state = readRuntimeState();
  const need = needBytes(state);
  const free = freeMemBytes();
  const wait = blockedForMs();
  if (wait > 0) {
    const refusal = {
      ok: false,
      code: 'ENGINE_BREAKER',
      needMb: toMb(need),
      freeMb: toMb(free),
      message: `المحرك وقف ${failures} مرات ورا بعض، فبيستنى ${Math.ceil(wait / 1000)} ثانية قبل ما يتحاول تاني. البرنامج شغال عادي وكل باقي الحاجات زي ما هي.`,
    };
    logRefusal(refusal);
    return refusal;
  }
  // المحرك لسه بيجهّز (تنزيل/تحقق/تحميل): الطلب كان هيقعد مستني لحد 5 دقايق
  // على worker واحد، وكل ضغطة زرار بتزيد طلب معلّق. بنرد فورًا بالحالة.
  // الشرط إن ملف الحالة جديد: ملف قديم من عملية ماتت مش دليل على حاجة.
  const phase = String(state.state || '');
  const updatedAt = Date.parse(String(state.updatedAt || ''));
  const fresh = Number.isFinite(updatedAt) && Date.now() - updatedAt < 10 * 60 * 1000;
  if (fresh && (phase === 'downloading' || phase === 'verifying' || phase === 'loading' || phase === 'retrying')) {
    const progress = Number(state.progress) || 0;
    const phaseText =
      phase === 'downloading'
        ? `الموديل لسه بينزّل (${progress}%)`
        : phase === 'verifying'
          ? 'بيتحقق من ملف الموديل'
          : phase === 'loading'
            ? 'الموديل بيجهّز في الذاكرة'
            : 'المحرك بيحاول يجهّز تاني لوحده';
    const refusal = {
      ok: false,
      code: 'ENGINE_NOT_READY',
      needMb: toMb(need),
      freeMb: toMb(free),
      message: `${phaseText}. البرنامج شغال وكل حاجة تانية تمام — استنى لحد ما شريط الذكاء المحلي يقول جاهز.`,
    };
    logRefusal(refusal);
    return refusal;
  }
  if (free > 0 && free < MIN_GENERATION_HEADROOM) {
    const refusal = {
      ok: false,
      code: 'LOW_MEMORY',
      needMb: toMb(need),
      freeMb: toMb(free),
      message: `الذاكرة الفاضية ${toMb(free)} ميجا بس، وأقل من ${toMb(MIN_GENERATION_HEADROOM)} ميجا مش آمن لتوليد جديد. قفل أي برنامج تقيل وجرب تاني — البيانات والمكتب شغالين.`,
    };
    logRefusal(refusal);
    return refusal;
  }
  return { ok: true, needMb: toMb(need), freeMb: toMb(free) };
}

function blockedForMs() {
  return blockedUntil > Date.now() ? blockedUntil - Date.now() : 0;
}

function noteFailure(code, detail) {
  failures += 1;
  lastFailure = { code: String(code || 'ENGINE_FAILED'), detail: String(detail || '').slice(0, 300), at: new Date().toISOString() };
  if (failures >= BREAKER_THRESHOLD && blockedUntil <= Date.now()) {
    blockedUntil = Date.now() + BREAKER_COOLDOWN_MS;
    log(`breaker open after ${failures} failures (${lastFailure.code}): ${lastFailure.detail}`);
  }
}

function noteSuccess() {
  if (failures > 0) log(`engine recovered after ${failures} failures`);
  failures = 0;
  blockedUntil = 0;
  lastFailure = null;
  lastSuccessAt = new Date().toISOString();
}

function breakerSnapshot() {
  const usage = process.memoryUsage();
  return {
    failures,
    blockedForMs: blockedForMs(),
    lastFailure,
    lastSuccessAt,
    freeMb: toMb(freeMemBytes()),
    needMb: toMb(needBytes()),
    hubHeapMb: toMb(usage.heapUsed),
    hubRssMb: toMb(usage.rss),
  };
}

/** جملة تشرح حالة المحرك من ملف الحالة — تتحط جنب رسالة الخطأ. */
function stateHint() {
  const state = readRuntimeState();
  const phase = String(state.state || '');
  if (phase === 'downloading') return ` (الموديل لسه بينزّل: ${Number(state.progress) || 0}%)`;
  if (phase === 'verifying') return ' (بيتحقق من ملف الموديل)';
  if (phase === 'loading') return ' (الموديل بيجهّز في الذاكرة)';
  if (phase === 'retrying') return ' (بيحاول يجهّز المحرك تاني)';
  if (phase === 'error') return ` (${String(state.detail || 'المحرك وقف').slice(0, 120)})`;
  return '';
}

function engineError(code, message) {
  const err = new Error(message);
  err.code = code;
  err.engineDown = true;
  return err;
}

/**
 * طلب واحد للمحرك، بضمانات: وعد واحد بيتحل مرة واحدة، مفيش 'error' من غير
 * مستمع، والرد المقطوع بيرفض بدل ما يعلّق.
 */
function engineRequestJson(options) {
  const opts = options || {};
  const url = String(opts.url || '');
  const method = String(opts.method || 'GET').toUpperCase();
  const payload = opts.body == null ? null : Buffer.from(String(opts.body), 'utf-8');
  const headers = Object.assign({}, opts.headers || {});
  const timeoutMs = Number(opts.timeoutMs) > 0 ? Number(opts.timeoutMs) : 4000;
  const maxBytes = Number(opts.maxBytes) > 0 ? Number(opts.maxBytes) : MAX_BODY_BYTES;
  const label = String(opts.label || 'engine');

  return new Promise((resolve, reject) => {
    let settled = false;
    let timer = null;
    let req = null;
    const finish = (err, value) => {
      if (settled) return;
      settled = true;
      if (timer) {
        clearTimeout(timer);
        timer = null;
      }
      if (err) {
        try {
          if (req) req.destroy();
        } catch {
          /* المقبس ممكن يكون مقفول خلاص */
        }
        reject(err);
        return;
      }
      resolve(value);
    };

    let parsed = null;
    try {
      parsed = new URL(url);
    } catch {
      finish(engineError('ENGINE_URL_INVALID', `عنوان المحرك غير صالح: ${url}`));
      return;
    }
    const client = parsed.protocol === 'https:' ? https : http;
    if (payload) headers['Content-Length'] = payload.length;

    try {
      req = client.request(
        {
          hostname: parsed.hostname,
          port: parsed.port || (parsed.protocol === 'https:' ? 443 : 80),
          path: `${parsed.pathname}${parsed.search}`,
          method,
          headers,
        },
        (res) => {
          const chunks = [];
          let size = 0;
          // المستمعات دي هي الإصلاح: من غيرها موت المحرك في نص الرد بيطلع
          // استثناء غير ملتقط جوه الهب.
          res.on('error', (err) => {
            finish(engineError('ENGINE_DIED_MID_ANSWER', `المحرك قطع الرد (${label}): ${err && err.code ? err.code : 'socket'}`));
          });
          res.on('aborted', () => {
            finish(engineError('ENGINE_DIED_MID_ANSWER', `المحرك قطع الرد (${label}): aborted`));
          });
          res.on('data', (chunk) => {
            const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
            size += buf.length;
            if (size > maxBytes) {
              finish(engineError('ENGINE_RESPONSE_TOO_LARGE', `رد المحرك أكبر من ${toMb(maxBytes)} ميجا (${label}).`));
              return;
            }
            chunks.push(buf);
          });
          res.on('end', () => {
            finish(null, { status: res.statusCode || 0, body: Buffer.concat(chunks).toString('utf-8') });
          });
          res.on('close', () => {
            if (!res.complete) {
              finish(engineError('ENGINE_DIED_MID_ANSWER', `المحرك قفل الاتصال قبل آخر الرد (${label}).`));
            }
          });
        }
      );
    } catch (err) {
      finish(engineError('ENGINE_DOWN', `مش قادر أفتح اتصال بالمحرك (${label}): ${err && err.code ? err.code : err}${stateHint()}`));
      return;
    }

    req.on('error', (err) => {
      finish(engineError('ENGINE_DOWN', `المحرك مش بيرد (${label}): ${err && err.code ? err.code : err}${stateHint()}`));
    });
    timer = setTimeout(() => {
      finish(engineError('ENGINE_TIMEOUT', `المحرك ما ردّش في ${Math.round(timeoutMs / 1000)} ثانية (${label}).`));
    }, timeoutMs);
    if (payload) req.write(payload);
    req.end();
  });
}

module.exports = {
  engineRequestJson,
  preflight,
  noteFailure,
  noteSuccess,
  blockedForMs,
  breakerSnapshot,
  readRuntimeState,
  needBytes,
  freeMemBytes,
  dataDir,
  MAX_BODY_BYTES,
  MIN_GENERATION_HEADROOM,
  BREAKER_THRESHOLD,
  BREAKER_COOLDOWN_MS,
};
