/**
 * مزوّد الذكاء: OpenAI (متوافق مع OpenAI في شكل الطلب، فأي مزوّد تاني يتوجّه
 * بنفس الكود من غير تغيير).
 *
 * القرار (29 ديسمبر 2026): مفيش موديل محلي في البرنامج خالص. الذكاء كله
 * أونلاين، وكل مستخدم بيحط **مفتاحه هو** من إعدادات التطبيق — مفيش مفتاح
 * مبني في النسخة ولا مفتاح مكتب مشترك.
 *
 * المفتاح سر: ما بيتكتبش في المخزن ولا في أي ملف نص مكشوف. بيتقفل
 * AES-256-GCM بمفتاح مشتق من مفتاح قفل المخزن (اللي الغلاف بيجيبه من Windows
 * DPAPI)، ومفيش مفتاح مخزن = مفيش حفظ للمفتاح خالص. المفتاح ما بيرجعش للشاشة
 * (بصمة مقنّعة بس) ولا بيتكتب في سجل الأعطال أو التقرير، وأي رسالة خطأ من
 * المزوّد بتتنقّى قبل ما تتسجل أو تتعرض.
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import path from 'node:path';

/** ملف المفاتيح المقفول في مجلد بيانات المكتب (مستثنى من النسخ الاحتياطي). */
export const PROVIDER_KEY_FILE = 'ai-provider-keys.json';
const KEY_SCHEMA = 'legalai-ai-provider-keys-v2';
/** فصل نطاق: نفس مفتاح المخزن، مفتاح تاني للتشفير ده — مش إعادة استخدام مباشرة. */
const HKDF_INFO = 'legalai:ai-provider-key:v1';

export const DEFAULT_BASE_URL = 'https://api.openai.com/v1';
export const DEFAULT_MODEL = 'gpt-4o-mini';
/** مهل: الصياغة الكاملة أطول من الردود القصيرة. */
export const CHAT_TIMEOUT_MS = 60_000;
export const DRAFT_TIMEOUT_MS = 180_000;
const MAX_RESPONSE_BYTES = 8 * 1024 * 1024;
const MAX_KEY_LENGTH = 400;
const MAX_MODEL_LENGTH = 120;

export interface ProviderConfig {
  baseUrl: string;
  model: string;
}

export interface ProviderState extends ProviderConfig {
  configured: boolean;
  hasKey: boolean;
  keyMask: string;
  keyError: string;
}

export interface ProviderRuntime {
  baseUrl: string;
  model: string;
  apiKey: string;
}

export interface ProviderKeyRead {
  key: string;
  error: string;
}

/** إعداد المستخدم من المخزن. مفيش إعداد = الافتراضي (OpenAI) من غير مفتاح. */
export function readUserProvider(store: any, uid: string): ProviderConfig {
  const key = String(uid || '');
  const raw = key && store && typeof store === 'object' ? (store as any).aiProvider?.[key] : null;
  const baseUrl = String(raw?.baseUrl || '').trim() || DEFAULT_BASE_URL;
  const model = String(raw?.model || '').trim() || DEFAULT_MODEL;
  return { baseUrl, model };
}

/**
 * عنوان المزوّد: https إلزامي (المفتاح ونصوص القضايا بيمشوا على الخط ده)،
 * مفيش يوزر/باسورد في العنوان، والمسار الزايد بيتشال.
 */
export function normalizeBaseUrl(raw: unknown): { ok: boolean; baseUrl: string; error: string } {
  const text = String(raw ?? '').trim() || DEFAULT_BASE_URL;
  if (/[\s\u0000-\u001f\u007f]/.test(text)) {
    return { ok: false, baseUrl: '', error: 'العنوان فيه مسافات أو حروف غير مسموحة.' };
  }
  let url: URL;
  try {
    url = new URL(/^https?:\/\//i.test(text) ? text : `https://${text}`);
  } catch {
    return { ok: false, baseUrl: '', error: 'العنوان مش صالح — اكتبه بالشكل https://api.openai.com/v1.' };
  }
  if (url.protocol !== 'https:') {
    return { ok: false, baseUrl: '', error: 'العنوان لازم يكون https — المفتاح ونصوص القضايا بيمشوا على الخط ده.' };
  }
  if (url.username || url.password) {
    return { ok: false, baseUrl: '', error: 'متحطش اسم مستخدم أو كلمة سر جوه العنوان — المفتاح له خانته.' };
  }
  const basePath = url.pathname
    .replace(/\/+$/, '')
    .replace(/\/chat\/completions$/i, '')
    .replace(/\/+$/, '');
  return { ok: true, baseUrl: `${url.origin}${basePath}`, error: '' };
}

/** تطبيق تعديل إعداد المستخدم — من غير ما نلمس المخزن. */
export function applyProviderPatch(
  current: ProviderConfig,
  patch: any
): { ok: boolean; error: string; config: ProviderConfig } {
  const next: ProviderConfig = { ...current };
  const body = patch && typeof patch === 'object' ? patch : {};

  if (body.baseUrl !== undefined) {
    const normalized = normalizeBaseUrl(body.baseUrl);
    if (!normalized.ok) return { ok: false, error: normalized.error, config: next };
    next.baseUrl = normalized.baseUrl;
  }
  if (body.model !== undefined) {
    const model = String(body.model ?? '').trim();
    if (!model) return { ok: false, error: 'اكتب اسم موديل OpenAI (مثال: gpt-4o-mini).', config: next };
    if (model.length > MAX_MODEL_LENGTH) return { ok: false, error: 'اسم الموديل طويل أوي.', config: next };
    if (/[\u0000-\u001f]/.test(model)) return { ok: false, error: 'اسم الموديل فيه حروف غير مسموحة.', config: next };
    next.model = model;
  }
  return { ok: true, error: '', config: next };
}

function deriveProviderKey(storeKeyHex: string): Buffer | null {
  const hex = String(storeKeyHex || '').trim();
  if (!/^[a-fA-F0-9]{64}$/.test(hex)) return null;
  const derived = crypto.hkdfSync('sha256', Buffer.from(hex, 'hex'), Buffer.alloc(0), Buffer.from(HKDF_INFO, 'utf8'), 32);
  return Buffer.from(derived);
}

export function providerKeyPath(dataDir: string): string {
  return path.join(String(dataDir || ''), PROVIDER_KEY_FILE);
}

interface KeyEntry {
  iv: string;
  tag: string;
  data: string;
  savedAt: string;
}

interface KeyFileShape {
  schema: string;
  users: Record<string, KeyEntry>;
}

function readKeyFile(dataDir: string): KeyFileShape | null {
  try {
    const parsed = JSON.parse(fs.readFileSync(providerKeyPath(dataDir), 'utf8'));
    if (!parsed || typeof parsed !== 'object') return null;
    if (String(parsed.schema || '') !== KEY_SCHEMA || !parsed.users || typeof parsed.users !== 'object') return null;
    return parsed as KeyFileShape;
  } catch {
    return null;
  }
}

function writeKeyFile(dataDir: string, shape: KeyFileShape): void {
  const target = providerKeyPath(dataDir);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  const temp = `${target}.tmp-${process.pid}`;
  fs.writeFileSync(temp, JSON.stringify(shape), { mode: 0o600 });
  fs.renameSync(temp, target);
  try {
    fs.chmodSync(target, 0o600);
  } catch {
    /* الويندوز مش بيعمل chmod بالمعنى ده */
  }
}

/**
 * حفظ مفتاح مستخدم مقفول. من غير مفتاح مخزن (جهاز مش مقفول) بنرفض — مفيش
 * مسار بيرجع لنص مكشوف، حتى لو ده معناه إن الإعداد ما يتحفظش.
 */
export function saveUserKey(dataDir: string, storeKeyHex: string, uid: string, apiKey: string): void {
  const owner = String(uid || '').trim();
  if (!owner) throw new Error('مش عارف صاحب المفتاح — سجّل الدخول تاني.');
  const key = deriveProviderKey(storeKeyHex);
  if (!key) {
    throw new Error(
      'مفتاح المكتب المشفّر مش موجود على الجهاز ده، فمش هنحفظ مفتاح OpenAI كنص مكشوف. افتح النسخة المثبتة على جهاز المكتب وجرب تاني.'
    );
  }
  const secret = String(apiKey ?? '').trim();
  if (!secret) throw new Error('المفتاح فاضي.');
  if (secret.length > MAX_KEY_LENGTH) throw new Error('المفتاح أطول من اللازم — اتأكد إنك لزقت المفتاح بس.');
  if (/[\s\u0000-\u001f]/.test(secret)) throw new Error('المفتاح فيه مسافات أو سطور — الزقه زي ما هو من صفحة OpenAI.');

  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const data = Buffer.concat([cipher.update(secret, 'utf8'), cipher.final()]);
  const shape = readKeyFile(dataDir) || { schema: KEY_SCHEMA, users: {} };
  shape.schema = KEY_SCHEMA;
  shape.users = { ...(shape.users || {}) };
  shape.users[owner] = {
    iv: iv.toString('base64'),
    tag: cipher.getAuthTag().toString('base64'),
    data: data.toString('base64'),
    savedAt: new Date().toISOString(),
  };
  writeKeyFile(dataDir, shape);
}

export function clearUserKey(dataDir: string, uid: string): void {
  const owner = String(uid || '').trim();
  const shape = readKeyFile(dataDir);
  if (!shape) return;
  const users = { ...(shape.users || {}) };
  delete users[owner];
  if (Object.keys(users).length === 0) {
    try {
      fs.rmSync(providerKeyPath(dataDir), { force: true });
    } catch {
      /* الملف مش موجود أصلاً */
    }
    return;
  }
  writeKeyFile(dataDir, { schema: KEY_SCHEMA, users });
}

/** قراءة مفتاح مستخدم — في الذاكرة وقت الاستخدام بس. */
export function readUserKey(dataDir: string, storeKeyHex: string, uid: string): ProviderKeyRead {
  const owner = String(uid || '').trim();
  const shape = readKeyFile(dataDir);
  const entry = owner && shape ? (shape.users || {})[owner] : null;
  if (!entry) return { key: '', error: '' };
  const key = deriveProviderKey(storeKeyHex);
  if (!key) return { key: '', error: 'مفتاح المكتب المشفّر مش موجود على الجهاز ده، فالمفتاح المحفوظ مش مقروء.' };
  try {
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, Buffer.from(String(entry.iv), 'base64'));
    decipher.setAuthTag(Buffer.from(String(entry.tag), 'base64'));
    const plain = Buffer.concat([
      decipher.update(Buffer.from(String(entry.data), 'base64')),
      decipher.final(),
    ]).toString('utf8');
    return { key: plain, error: '' };
  } catch {
    return { key: '', error: 'المفتاح المحفوظ مش مقروء على الجهاز ده (اتقفل بمفتاح تاني) — احفظه من جديد.' };
  }
}

/** بصمة مقنّعة للعرض: آخر 4 حروف بس، ومش بنعرض حاجة لو المفتاح قصير. */
export function maskKey(apiKey: string): string {
  const secret = String(apiKey || '');
  if (!secret) return '';
  if (secret.length < 12) return '••••••••';
  return `${'•'.repeat(8)}${secret.slice(-4)}`;
}

/**
 * تنقية أي نص ممكن يتسجل أو يترجع للشاشة: المفتاح نفسه، وهيدر Authorization،
 * وأي شكل مفتاح معروف. OpenAI ساعات بيرجّع المفتاح في رسالة الخطأ.
 */
export function redactSecrets(value: unknown, apiKey = ''): string {
  let out = String(value ?? '');
  const secret = String(apiKey || '');
  if (secret.length >= 4) out = out.split(secret).join('***');
  out = out.replace(/Bearer\s+[A-Za-z0-9._~+/=-]+/gi, 'Bearer ***');
  out = out.replace(/\bsk-[A-Za-z0-9._-]{6,}/g, 'sk-***');
  out = out.replace(/\s+/g, ' ').trim();
  return out.slice(0, 300);
}

export interface ProviderFailure {
  code: string;
  status: number;
  message: string;
}

/**
 * رسالة عربية واحدة لكل نوع فشل — المستخدم لازم يعرف السبب: مفيش مفتاح،
 * مفتاح مرفوض، حصة خلصت، مفيش اتصال، ولا موديل غلط.
 */
export function describeProviderFailure(code: string, status = 0, detail = '', model = ''): ProviderFailure {
  const c = String(code || '');
  const s = Number(status) || 0;
  if (c === 'AI_NO_KEY') {
    return {
      code: 'AI_NO_KEY',
      status: 409,
      message: 'مفيش مفتاح OpenAI محفوظ لحسابك على الجهاز ده. افتح الإعدادات ← الذكاء الأونلاين، وحط مفتاحك، وبعدها جرّب تاني.',
    };
  }
  if (c === 'AI_NO_PROVIDER') {
    return {
      code: 'AI_NO_PROVIDER',
      status: 409,
      message: 'الذكاء محتاج إعداد المزوّد الأول. افتح الإعدادات ← الذكاء الأونلاين وحدد المفتاح والموديل.',
    };
  }
  if (c === 'PROVIDER_UNAUTHORIZED' || s === 401 || s === 403) {
    return {
      code: 'AI_KEY_REJECTED',
      status: 401,
      message: 'OpenAI رفض المفتاح. اتأكد إن المفتاح صح وإنه لسه شغال على حسابك، وبعدها احفظه تاني من الإعدادات.',
    };
  }
  if (s === 429) {
    return {
      code: 'AI_QUOTA',
      status: 429,
      message: 'الحصة أو حد الاستخدام على حساب OpenAI خلص. استنى شوية أو راجع حدود الحساب والفاتورة، وبعدها جرّب تاني.',
    };
  }
  if (s === 404) {
    return {
      code: 'AI_MODEL_UNKNOWN',
      status: 404,
      message: `الموديل ${model ? `«${model}» ` : ''}مش موجود على حسابك على OpenAI. غيّر اسم الموديل من الإعدادات وجرّب تاني.`,
    };
  }
  if (c === 'PROVIDER_UNREACHABLE' || c === 'PROVIDER_TIMEOUT' || c === 'AI_NO_CONNECTION') {
    return {
      code: 'AI_NO_CONNECTION',
      status: 503,
      message: 'مفيش اتصال بـOpenAI من الجهاز ده دلوقتي. اتأكد من الإنترنت وجرّب تاني.',
    };
  }
  if (s >= 500) {
    return {
      code: 'AI_PROVIDER_DOWN',
      status: 502,
      message: 'سيرفر OpenAI بيرد بمشكلة من عنده. جرّب تاني بعد شوية.',
    };
  }
  return {
    code: 'AI_PROVIDER_ERROR',
    status: s >= 400 && s < 500 ? 400 : 502,
    message: 'OpenAI مردّش بشكل صحيح. جرّب تاني، ولو المشكلة كملت راجع إعدادات المزوّد.',
  };
}

/** طلب JSON واحد بهوست https، بوعد بيتحل مرة واحدة ومهلة وسقف حجم. */
function providerRequestJson(options: {
  url: string;
  method: string;
  headers: Record<string, string>;
  body?: string;
  timeoutMs: number;
}): Promise<{ status: number; body: string }> {
  const url = new URL(options.url);
  const client = url.protocol === 'https:' ? https : http;
  const payload = options.body == null ? null : Buffer.from(options.body, 'utf8');
  const headers = { ...options.headers };
  if (payload) headers['Content-Length'] = String(payload.length);

  return new Promise((resolve, reject) => {
    let settled = false;
    let timer: NodeJS.Timeout | null = null;
    let req: http.ClientRequest | null = null;
    const finish = (err: any, value?: { status: number; body: string }) => {
      if (settled) return;
      settled = true;
      if (timer) clearTimeout(timer);
      if (err) {
        try {
          req?.destroy();
        } catch {
          /* المقبس ممكن يكون مقفول خلاص */
        }
        reject(err);
        return;
      }
      resolve(value!);
    };
    try {
      req = client.request(
        {
          hostname: url.hostname,
          port: url.port || (url.protocol === 'https:' ? 443 : 80),
          path: `${url.pathname}${url.search}`,
          method: options.method,
          headers,
        },
        (res) => {
          const chunks: Buffer[] = [];
          let size = 0;
          res.on('error', (err: any) => finish({ code: 'PROVIDER_UNREACHABLE', message: String(err?.code || err) }));
          res.on('aborted', () => finish({ code: 'PROVIDER_UNREACHABLE', message: 'aborted' }));
          res.on('data', (chunk: Buffer) => {
            size += chunk.length;
            if (size > MAX_RESPONSE_BYTES) {
              finish({ code: 'PROVIDER_HTTP_ERROR', message: 'response too large' });
              return;
            }
            chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
          });
          res.on('end', () => finish(null, { status: res.statusCode || 0, body: Buffer.concat(chunks).toString('utf8') }));
          res.on('close', () => {
            if (!res.complete) finish({ code: 'PROVIDER_UNREACHABLE', message: 'closed before the end' });
          });
        }
      );
    } catch (err: any) {
      finish({ code: 'PROVIDER_UNREACHABLE', message: String(err?.code || err) });
      return;
    }
    req.on('error', (err: any) => finish({ code: 'PROVIDER_UNREACHABLE', message: String(err?.code || err) }));
    timer = setTimeout(() => finish({ code: 'PROVIDER_TIMEOUT', message: 'timeout' }), options.timeoutMs);
    if (payload) req.write(payload);
    req.end();
  });
}

function authHeaders(apiKey: string): Record<string, string> {
  const headers: Record<string, string> = { Accept: 'application/json' };
  const secret = String(apiKey || '').trim();
  if (secret) headers.Authorization = `Bearer ${secret}`;
  return headers;
}

function parseModels(body: string): string[] {
  try {
    const parsed = JSON.parse(body);
    if (Array.isArray(parsed?.data)) return parsed.data.map((m: any) => String(m?.id || '')).filter(Boolean);
  } catch {
    /* الرد مش JSON — بنتعامل معاه كفشل فحص */
  }
  return [];
}

export interface ProviderTestResult {
  ok: boolean;
  via: 'models' | 'completion' | '';
  status: number;
  models: string[];
  code: string;
  detail: string;
}

/** زرار «اتصال وفحص»: قائمة الموديلات، ولو مش متاحة أصغر طلب توليد ممكن. */
export async function testProvider(options: {
  baseUrl: string;
  apiKey: string;
  model: string;
  timeoutMs?: number;
}): Promise<ProviderTestResult> {
  const normalized = normalizeBaseUrl(options.baseUrl);
  if (!normalized.ok) {
    return { ok: false, via: '', status: 0, models: [], code: 'BAD_URL', detail: normalized.error };
  }
  const baseUrl = normalized.baseUrl;
  const apiKey = String(options.apiKey || '');
  const model = String(options.model || '').trim();
  const timeoutMs = Number(options.timeoutMs) > 0 ? Number(options.timeoutMs) : 15_000;

  if (!apiKey) {
    return { ok: false, via: '', status: 0, models: [], code: 'AI_NO_KEY', detail: 'اكتب المفتاح الأول عشان نفحص الاتصال.' };
  }

  let listStatus = 0;
  let listBody = '';
  try {
    const reply = await providerRequestJson({ url: `${baseUrl}/models`, method: 'GET', headers: authHeaders(apiKey), timeoutMs });
    listStatus = reply.status;
    listBody = reply.body;
  } catch (err: any) {
    const mapped = describeProviderFailure(err?.code || 'PROVIDER_UNREACHABLE', 0, redactSecrets(err?.message || err, apiKey));
    return { ok: false, via: '', status: 0, models: [], code: mapped.code, detail: mapped.message };
  }

  if (listStatus >= 200 && listStatus < 300) {
    const models = parseModels(listBody);
    if (model && models.length > 0 && !models.some((m) => m.toLowerCase() === model.toLowerCase())) {
      return {
        ok: false,
        via: 'models',
        status: listStatus,
        models: models.slice(0, 20),
        code: 'AI_MODEL_UNKNOWN',
        detail: `الاتصال والمفتاح شغالين، بس الموديل «${model}» مش في قائمة حسابك.`,
      };
    }
    return {
      ok: true,
      via: 'models',
      status: listStatus,
      models: models.slice(0, 20),
      code: '',
      detail: models.length ? `الاتصال والمفتاح شغالين — الحساب عنده ${models.length} موديل.` : 'الاتصال والمفتاح شغالين.',
    };
  }

  if (listStatus === 401 || listStatus === 403) {
    const mapped = describeProviderFailure('PROVIDER_UNAUTHORIZED', listStatus);
    return { ok: false, via: 'models', status: listStatus, models: [], code: mapped.code, detail: mapped.message };
  }

  if (!model) {
    const mapped = describeProviderFailure('PROVIDER_HTTP_ERROR', listStatus);
    return { ok: false, via: 'models', status: listStatus, models: [], code: mapped.code, detail: `${mapped.message} واكتب اسم الموديل عشان نجرب توليد فعلي.` };
  }

  try {
    const reply = await providerRequestJson({
      url: `${baseUrl}/chat/completions`,
      method: 'POST',
      headers: { ...authHeaders(apiKey), 'Content-Type': 'application/json' },
      body: JSON.stringify({ model, messages: [{ role: 'user', content: 'ping' }], max_tokens: 1, stream: false }),
      timeoutMs,
    });
    if (reply.status >= 200 && reply.status < 300) {
      return { ok: true, via: 'completion', status: reply.status, models: [], code: '', detail: 'الاتصال شغال والمزوّد رد على طلب تجربة.' };
    }
    const mapped = describeProviderFailure('PROVIDER_HTTP_ERROR', reply.status, redactSecrets(reply.body, apiKey), model);
    return { ok: false, via: 'completion', status: reply.status, models: [], code: mapped.code, detail: mapped.message };
  } catch (err: any) {
    const mapped = describeProviderFailure(err?.code || 'PROVIDER_UNREACHABLE', 0, redactSecrets(err?.message || err, apiKey));
    return { ok: false, via: 'completion', status: 0, models: [], code: mapped.code, detail: mapped.message };
  }
}

/**
 * التوليد من المزوّد. بيرمي خطأ فيه `code` و`status` ورسالة عربية جاهزة،
 * عشان كل شاشة تعرض السبب زي ما هو. مفيش تسجيل للمفتاح ولا لنص القضية.
 */
export async function generateWithProvider(options: {
  baseUrl: string;
  apiKey: string;
  model: string;
  messages: Array<{ role: string; content: string }>;
  temperature?: number;
  maxTokens?: number;
  timeoutMs?: number;
}): Promise<{ text: string; model: string }> {
  const normalized = normalizeBaseUrl(options.baseUrl);
  if (!normalized.ok) {
    const failure = describeProviderFailure('PROVIDER_HTTP_ERROR', 0, normalized.error);
    const err: any = new Error(failure.message);
    err.code = 'AI_NO_PROVIDER';
    err.status = 409;
    throw err;
  }
  const model = String(options.model || '').trim();
  const apiKey = String(options.apiKey || '');
  if (!apiKey) {
    const failure = describeProviderFailure('AI_NO_KEY');
    const err: any = new Error(failure.message);
    err.code = failure.code;
    err.status = failure.status;
    throw err;
  }
  const timeoutMs = Number(options.timeoutMs) > 0 ? Number(options.timeoutMs) : CHAT_TIMEOUT_MS;

  let reply: { status: number; body: string };
  try {
    reply = await providerRequestJson({
      url: `${normalized.baseUrl}/chat/completions`,
      method: 'POST',
      headers: { ...authHeaders(apiKey), 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model,
        messages: options.messages,
        temperature: options.temperature ?? 0.3,
        max_tokens: options.maxTokens ?? 900,
        stream: false,
      }),
      timeoutMs,
    });
  } catch (err: any) {
    const failure = describeProviderFailure(err?.code || 'PROVIDER_UNREACHABLE', 0, redactSecrets(err?.message || err, apiKey));
    const wrapped: any = new Error(failure.message);
    wrapped.code = failure.code;
    wrapped.status = failure.status;
    throw wrapped;
  }

  if (reply.status < 200 || reply.status >= 300) {
    const failure = describeProviderFailure('PROVIDER_HTTP_ERROR', reply.status, redactSecrets(reply.body, apiKey), model);
    const wrapped: any = new Error(failure.message);
    wrapped.code = failure.code;
    wrapped.status = failure.status;
    throw wrapped;
  }
  let parsed: any;
  try {
    parsed = JSON.parse(reply.body);
  } catch {
    const failure = describeProviderFailure('PROVIDER_HTTP_ERROR', 0, 'bad json');
    const wrapped: any = new Error('رد OpenAI مش JSON صحيح. جرّب تاني.');
    wrapped.code = failure.code;
    wrapped.status = 502;
    throw wrapped;
  }
  const text = String(parsed?.choices?.[0]?.message?.content ?? '');
  if (!text.trim()) {
    const wrapped: any = new Error('OpenAI رجّع رد فاضي. جرّب تاني أو غيّر الموديل.');
    wrapped.code = 'AI_EMPTY_ANSWER';
    wrapped.status = 502;
    throw wrapped;
  }
  return { text, model };
}

/** حالة إعداد المستخدم للعرض في الإعدادات والشاشات. */
export function providerStateFor(
  store: any,
  uid: string,
  dataDir: string,
  storeKeyHex: string
): ProviderState {
  const config = readUserProvider(store, uid);
  const saved = readUserKey(dataDir, storeKeyHex, uid);
  return {
    ...config,
    configured: Boolean(saved.key),
    hasKey: Boolean(saved.key),
    keyMask: maskKey(saved.key),
    keyError: saved.error,
  };
}

/** المزوّد الجاهز للتوليد، أو سبب واضح لإنه مش جاهز. */
export function providerRuntimeFor(
  store: any,
  uid: string,
  dataDir: string,
  storeKeyHex: string
): { ok: true; provider: ProviderRuntime } | { ok: false; failure: ProviderFailure } {
  const config = readUserProvider(store, uid);
  const saved = readUserKey(dataDir, storeKeyHex, uid);
  if (!saved.key) {
    return { ok: false, failure: describeProviderFailure(saved.error ? 'AI_NO_KEY' : 'AI_NO_KEY') };
  }
  return { ok: true, provider: { baseUrl: config.baseUrl, model: config.model, apiKey: saved.key } };
}
