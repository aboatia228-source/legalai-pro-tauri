/**
 * مزوّدات الذكاء الإضافية: مزوّد **على الجهاز** ومزوّد **أونلاين** — جنب
 * الموديل المدمج، مش بدلًا منه. الاتنين مقفولين افتراضيًا، والإعداد لكل مكتب.
 *
 * الفرق بينهم مش تسمية، ده تصنيف بيتفرض هنا:
 *  - «على الجهاز» = العنوان بيرجع لنفس الجهاز (127.0.0.1 / localhost / ::1 /
 *    عنوان الشبكة المحلية بتاع الجهاز نفسه). مفيش بيانات بتخرج، مفيش مفتاح
 *    مطلوب، ومفيش تحذير خروج بيانات — لأن مفيش خروج فعلاً.
 *  - «أونلاين» = أي عنوان تاني. لازم https، وبيتعرض جنبه تحذير إن نص القضية
 *    والمستندات بتسيب الجهاز، والمفتاح مطلوب عمليًا.
 * التصنيف بيتحسب من العنوان على السيرفر، مش من اختيار المستخدم: عنوان بعيد
 * مايتقبلش في خانة «على الجهاز»، والعكس.
 *
 * المفتاح (لو المستخدم حب يحط واحد لمزوّد على الجهاز كمان) **ما بيتكتبش في
 * المخزن** ولا في أي ملف نص مكشوف: AES-256-GCM بمفتاح مشتق من مفتاح قفل
 * المخزن (اللي الغلاف بيجيبه من Windows DPAPI). مفيش مفتاح مخزن = مفيش حفظ
 * للمفتاح خالص. والمفتاح ما بيرجعش للشاشة ولا بيتكتب في سجل: اللي بيرجع بصمة
 * مقنّعة (آخر 4 حروف) بس.
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import engine from '../../node-services/engineClient.cjs';

/** اسم ملف المفاتيح المقفول في مجلد بيانات المكتب (مستثنى من النسخ الاحتياطي). */
export const ONLINE_KEY_FILE = 'ai-online-key.json';
const KEY_SCHEMA = 'legalai-ai-provider-keys-v1';
/** فصل نطاق: نفس مفتاح المخزن، مفتاح تاني للتشفير ده — مش إعادة استخدام مباشرة. */
const HKDF_INFO = 'legalai:ai-online-key:v1';
/** مهلة المزوّد: أطول من كده المستخدم بيستنى من غير داعي، والمحلي جاهز. */
export const ONLINE_TIMEOUT_MS = 60_000;
const MAX_KEY_LENGTH = 400;
const MAX_MODEL_LENGTH = 120;

/** الخانتان: على الجهاز، وأونلاين. */
export type ProviderSlot = 'local' | 'remote';

export interface ProviderConfig {
  enabled: boolean;
  baseUrl: string;
  model: string;
}

export interface OnlineAiConfig {
  local: ProviderConfig;
  remote: ProviderConfig;
  updatedAt: string;
}

export interface ProviderState extends ProviderConfig {
  slot: ProviderSlot;
  /** هل العنوان ده بيرجع للجهاز نفسه؟ محسوب على السيرفر. */
  localEndpoint: boolean;
  hasKey: boolean;
  keyMask: string;
  keyError: string;
}

export interface OnlineAiState {
  local: ProviderState;
  remote: ProviderState;
  updatedAt: string;
  /** الترتيب اللي التوليد بيمشي عليه — الشاشة بتقوله للمستخدم. */
  precedence: ProviderSlot[];
  sealedAtRest: boolean;
}

const EMPTY_PROVIDER: ProviderConfig = { enabled: false, baseUrl: '', model: '' };

function normalizeProvider(raw: any): ProviderConfig {
  if (!raw || typeof raw !== 'object') return { ...EMPTY_PROVIDER };
  return {
    enabled: raw.enabled === true,
    baseUrl: String(raw.baseUrl || '').trim(),
    model: String(raw.model || '').trim(),
  };
}

/** إعداد المزوّدين من المخزن. مفيش إعداد = الاتنين مقفولين. */
export function readOnlineAiConfig(store: any): OnlineAiConfig {
  const raw = store && typeof store === 'object' ? (store as any).aiOnline : null;
  if (!raw || typeof raw !== 'object') {
    return { local: { ...EMPTY_PROVIDER }, remote: { ...EMPTY_PROVIDER }, updatedAt: '' };
  }
  // الشكل القديم (خانة واحدة مسطّحة) بيتقرا كخانة أونلاين، عشان مخزن اتكتب
  // بنسخة وسيطة ما يضيعش إعداده.
  if (raw.baseUrl !== undefined || raw.model !== undefined) {
    return { local: { ...EMPTY_PROVIDER }, remote: normalizeProvider(raw), updatedAt: String(raw.updatedAt || '') };
  }
  return {
    local: normalizeProvider(raw.local),
    remote: normalizeProvider(raw.remote),
    updatedAt: String(raw.updatedAt || ''),
  };
}

function loopbackHost(hostname: string): boolean {
  const host = String(hostname || '').toLowerCase().replace(/^\[|\]$/g, '');
  return host === 'localhost' || host === '127.0.0.1' || host === '::1' || host.endsWith('.localhost') || host === '0.0.0.0';
}

/** عناوين الجهاز نفسه (IPv4/IPv6) — عشان «عنوان الشبكة المحلية للجهاز» يتحسب محلي. */
export function ownMachineAddresses(): Set<string> {
  const out = new Set<string>();
  try {
    for (const list of Object.values(os.networkInterfaces())) {
      for (const address of list || []) {
        const value = String((address as any)?.address || '').trim().toLowerCase();
        if (!value) continue;
        out.add(value.replace(/%.*$/, ''));
      }
    }
  } catch {
    /* لو الشبكة مش مقروءة، loopback لوحده يفضل محلي */
  }
  return out;
}

/**
 * هل العنوان ده بيرجع للجهاز ده؟ loopback، ولا عنوان من عناوين الجهاز نفسه.
 * (مش بنحل أسماء DNS: اسم زي mypc.local ممكن يبقى نفس الجهاز، بس ما ينفعش
 * نتأكد منه، فبيتعامل معاه كبعيد — التحذير بيظهر، وده الجانب الآمن.)
 */
export function isLocalEndpoint(baseUrl: string): boolean {
  let url: URL;
  try {
    url = new URL(/^https?:\/\//i.test(String(baseUrl || '').trim()) ? String(baseUrl).trim() : `https://${String(baseUrl || '').trim()}`);
  } catch {
    return false;
  }
  const host = url.hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (loopbackHost(host)) return true;
  return ownMachineAddresses().has(host);
}

/**
 * عنوان المزوّد: http/https بس، مفيش يوزر/باسورد في العنوان، وhttps إلزامي
 * لأي عنوان برّه الجهاز — المفتاح ونصوص القضايا بيمشوا على الخط ده.
 */
export function normalizeBaseUrl(raw: unknown): { ok: boolean; baseUrl: string; local: boolean; error: string } {
  const text = String(raw ?? '').trim();
  if (!text) return { ok: false, baseUrl: '', local: false, error: 'اكتب عنوان المزوّد (مثال: https://api.openai.com/v1).' };
  if (/[\s\u0000-\u001f\u007f]/.test(text)) {
    return { ok: false, baseUrl: '', local: false, error: 'العنوان فيه مسافات أو حروف غير مسموحة.' };
  }
  let url: URL;
  try {
    url = new URL(/^https?:\/\//i.test(text) ? text : `https://${text}`);
  } catch {
    return { ok: false, baseUrl: '', local: false, error: 'العنوان مش صالح — اكتبه بالشكل https://api.example.com/v1.' };
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') {
    return { ok: false, baseUrl: '', local: false, error: 'البروتوكول لازم يكون https (أو http على الجهاز نفسه).' };
  }
  if (url.username || url.password) {
    return { ok: false, baseUrl: '', local: false, error: 'متحطش اسم مستخدم أو كلمة سر جوه العنوان — المفتاح له خانته.' };
  }
  const local = isLocalEndpoint(text);
  if (url.protocol === 'http:' && !local) {
    return {
      ok: false,
      baseUrl: '',
      local: false,
      error: 'العنوان لازم يكون https — المفتاح ونصوص القضايا بيمشوا على الخط ده. http مسموح للمزوّد اللي على نفس الجهاز بس.',
    };
  }
  // اللي بيلزق عنوان المحادثة كامل بنشيل الجزء الأخير، عشان ما يبقاش المسار
  // متكرر: .../v1/chat/completions/chat/completions.
  const basePath = url.pathname
    .replace(/\/+$/, '')
    .replace(/\/chat\/completions$/i, '')
    .replace(/\/+$/, '');
  return { ok: true, baseUrl: `${url.origin}${basePath}`, local, error: '' };
}

/**
 * تطبيق تعديل على خانة واحدة. العنوان لازم يطابق الخانة: خانة «على الجهاز»
 * ما تقبلش عنوان بعيد (وده اللي بيمنع إن مزوّد خارجي يتخبّى تحت اسم محلي
 * ويتشال عنه التحذير)، وخانة «أونلاين» ما تقبلش عنوان على الجهاز.
 */
export function applyProviderPatch(
  current: ProviderConfig,
  slot: ProviderSlot,
  patch: any,
  now: string = new Date().toISOString()
): { ok: boolean; error: string; provider: ProviderConfig } {
  const next: ProviderConfig = { ...current };
  const body = patch && typeof patch === 'object' ? patch : {};

  if (body.baseUrl !== undefined) {
    const normalized = normalizeBaseUrl(body.baseUrl);
    if (!normalized.ok) return { ok: false, error: normalized.error, provider: next };
    if (slot === 'local' && !normalized.local) {
      return {
        ok: false,
        error: 'العنوان ده مش على الجهاز ده — حطه في قسم المزوّد الأونلاين عشان تحذير خروج البيانات يظهر معاه.',
        provider: next,
      };
    }
    if (slot === 'remote' && normalized.local) {
      return {
        ok: false,
        error: 'العنوان ده بيرجع للجهاز نفسه — حطه في قسم المزوّد اللي على الجهاز (مفيش بيانات بتخرج منه).',
        provider: next,
      };
    }
    next.baseUrl = normalized.baseUrl;
  }
  if (body.model !== undefined) {
    const model = String(body.model ?? '').trim();
    if (model.length > MAX_MODEL_LENGTH) return { ok: false, error: 'اسم الموديل طويل أوي.', provider: next };
    if (/[\u0000-\u001f]/.test(model)) return { ok: false, error: 'اسم الموديل فيه حروف غير مسموحة.', provider: next };
    next.model = model;
  }
  if (body.enabled !== undefined) next.enabled = body.enabled === true;

  if (next.enabled) {
    if (!next.baseUrl) return { ok: false, error: 'قبل التفعيل لازم تحدد عنوان المزوّد.', provider: next };
    if (!next.model) return { ok: false, error: 'قبل التفعيل لازم تكتب اسم الموديل.', provider: next };
  }
  void now;
  return { ok: true, error: '', provider: next };
}

function deriveProviderKey(storeKeyHex: string): Buffer | null {
  const hex = String(storeKeyHex || '').trim();
  if (!/^[a-fA-F0-9]{64}$/.test(hex)) return null;
  const derived = crypto.hkdfSync('sha256', Buffer.from(hex, 'hex'), Buffer.alloc(0), Buffer.from(HKDF_INFO, 'utf8'), 32);
  return Buffer.from(derived);
}

export function onlineKeyPath(dataDir: string): string {
  return path.join(String(dataDir || ''), ONLINE_KEY_FILE);
}

interface KeyFileShape {
  schema: string;
  slots: Partial<Record<ProviderSlot, { iv: string; tag: string; data: string; savedAt: string }>>;
}

function readKeyFile(dataDir: string): KeyFileShape | null {
  try {
    const parsed = JSON.parse(fs.readFileSync(onlineKeyPath(dataDir), 'utf8'));
    if (!parsed || typeof parsed !== 'object') return null;
    if (String(parsed.schema || '') !== KEY_SCHEMA || !parsed.slots || typeof parsed.slots !== 'object') return null;
    return parsed as KeyFileShape;
  } catch {
    return null;
  }
}

function writeKeyFile(dataDir: string, shape: KeyFileShape): void {
  const target = onlineKeyPath(dataDir);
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
 * حفظ مفتاح خانة واحدة مقفول. من غير مفتاح مخزن (جهاز مش مقفول) بنرفض —
 * مفيش مسار بيرجع لنص مكشوف، حتى لو ده معناه إن الإعداد ما يتحفظش.
 */
export function saveProviderKey(dataDir: string, storeKeyHex: string, slot: ProviderSlot, apiKey: string): void {
  const key = deriveProviderKey(storeKeyHex);
  if (!key) {
    throw new Error(
      'مفتاح المكتب المشفّر مش موجود على الجهاز ده، فمش هنحفظ مفتاح المزوّد كنص مكشوف. افتح النسخة المثبتة على جهاز المكتب وجرب تاني.'
    );
  }
  const secret = String(apiKey ?? '').trim();
  if (!secret) throw new Error('المفتاح فاضي.');
  if (secret.length > MAX_KEY_LENGTH) throw new Error('المفتاح أطول من اللازم — اتأكد إنك لزقت المفتاح بس.');
  if (/[\s\u0000-\u001f]/.test(secret)) throw new Error('المفتاح فيه مسافات أو سطور — الزقه زي ما هو من صفحة المزوّد.');

  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const data = Buffer.concat([cipher.update(secret, 'utf8'), cipher.final()]);
  const shape = readKeyFile(dataDir) || { schema: KEY_SCHEMA, slots: {} };
  shape.schema = KEY_SCHEMA;
  shape.slots = { ...(shape.slots || {}) };
  shape.slots[slot] = {
    iv: iv.toString('base64'),
    tag: cipher.getAuthTag().toString('base64'),
    data: data.toString('base64'),
    savedAt: new Date().toISOString(),
  };
  writeKeyFile(dataDir, shape);
}

export function clearProviderKey(dataDir: string, slot: ProviderSlot): void {
  const shape = readKeyFile(dataDir);
  if (!shape) {
    try {
      fs.rmSync(onlineKeyPath(dataDir), { force: true });
    } catch {
      /* الملف مش موجود أصلاً */
    }
    return;
  }
  const slots = { ...(shape.slots || {}) };
  delete slots[slot];
  if (Object.keys(slots).length === 0) {
    try {
      fs.rmSync(onlineKeyPath(dataDir), { force: true });
    } catch {
      /* الملف مش موجود أصلاً */
    }
    return;
  }
  writeKeyFile(dataDir, { schema: KEY_SCHEMA, slots });
}

export interface ProviderKeyRead {
  key: string;
  error: string;
}

/** قراءة مفتاح خانة — في الذاكرة وقت الاستخدام بس. */
export function readProviderKey(dataDir: string, storeKeyHex: string, slot: ProviderSlot): ProviderKeyRead {
  const shape = readKeyFile(dataDir);
  if (!shape) return { key: '', error: '' };
  const entry = (shape.slots || {})[slot];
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
 * وأي شكل مفتاح معروف. المزوّد ساعات بيرجّع المفتاح في رسالة الخطأ.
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
    if (Array.isArray(parsed?.models)) return parsed.models.map((m: any) => String(m?.id || m?.name || '')).filter(Boolean);
  } catch {
    /* الرد مش JSON — بنتعامل معاه كفشل فحص، مش كخطأ برنامج */
  }
  return [];
}

export interface ProviderTestResult {
  ok: boolean;
  via: 'models' | 'completion' | '';
  status: number;
  models: string[];
  localEndpoint: boolean;
  detail: string;
}

/**
 * زرار «اتصال وفحص»: بنسأل المزوّد عن موديلاته، ولو مش بيقدّم القائمة بنبعت
 * أصغر طلب توليد ممكن. النتيجة بتقول للمستخدم بالعربي إيه اللي حصل.
 */
export async function testProvider(options: {
  baseUrl: string;
  apiKey: string;
  model: string;
  timeoutMs?: number;
}): Promise<ProviderTestResult> {
  const normalized = normalizeBaseUrl(options.baseUrl);
  if (!normalized.ok) {
    return { ok: false, via: '', status: 0, models: [], localEndpoint: false, detail: normalized.error };
  }
  const baseUrl = normalized.baseUrl;
  const apiKey = String(options.apiKey || '');
  const model = String(options.model || '').trim();
  const timeoutMs = Number(options.timeoutMs) > 0 ? Number(options.timeoutMs) : 15_000;
  const localEndpoint = normalized.local;

  let listStatus = 0;
  let listBody = '';
  try {
    const reply: any = await engine.engineRequestJson({
      url: `${baseUrl}/models`,
      method: 'GET',
      headers: authHeaders(apiKey),
      timeoutMs,
      label: 'provider-models',
    });
    listStatus = Number(reply?.status || 0);
    listBody = String(reply?.body || '');
  } catch (err: any) {
    return {
      ok: false,
      via: '',
      status: 0,
      models: [],
      localEndpoint,
      detail: `مش قادر أوصل للمزوّد: ${redactSecrets(err?.message || err, apiKey)}`,
    };
  }

  if (listStatus >= 200 && listStatus < 300) {
    const models = parseModels(listBody);
    if (model && models.length > 0 && !models.some((m) => m.toLowerCase() === model.toLowerCase())) {
      return {
        ok: false,
        via: 'models',
        status: listStatus,
        models: models.slice(0, 20),
        localEndpoint,
        detail: `الاتصال شغال، بس الموديل «${model}» مش في قائمة المزوّد.`,
      };
    }
    return {
      ok: true,
      via: 'models',
      status: listStatus,
      models: models.slice(0, 20),
      localEndpoint,
      detail: models.length ? `الاتصال شغال — المزوّد عنده ${models.length} موديل.` : 'الاتصال شغال.',
    };
  }

  if (listStatus === 401 || listStatus === 403) {
    return {
      ok: false,
      via: 'models',
      status: listStatus,
      models: [],
      localEndpoint,
      detail: `المزوّد رفض المفتاح (HTTP ${listStatus}). اتأكد إن المفتاح صح وإنه لسه شغال.`,
    };
  }

  // مفيش قائمة موديلات (404/405) أو المزوّد مش بيدعمها: بنجرب أصغر توليد ممكن.
  if (!model) {
    return {
      ok: false,
      via: 'models',
      status: listStatus,
      models: [],
      localEndpoint,
      detail: `المزوّد رد بحالة ${listStatus} على قائمة الموديلات، واكتب اسم الموديل عشان نجرب توليد فعلي.`,
    };
  }
  try {
    const reply: any = await engine.engineRequestJson({
      url: `${baseUrl}/chat/completions`,
      method: 'POST',
      headers: { ...authHeaders(apiKey), 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model,
        messages: [{ role: 'user', content: 'ping' }],
        max_tokens: 1,
        stream: false,
      }),
      timeoutMs,
      label: 'provider-test',
    });
    const status = Number(reply?.status || 0);
    const body = String(reply?.body || '');
    if (status >= 200 && status < 300) {
      return { ok: true, via: 'completion', status, models: [], localEndpoint, detail: 'الاتصال شغال والمزوّد رد على طلب تجربة.' };
    }
    return {
      ok: false,
      via: 'completion',
      status,
      models: [],
      localEndpoint,
      detail: `المزوّد رد بحالة ${status}: ${redactSecrets(body, apiKey)}`,
    };
  } catch (err: any) {
    return {
      ok: false,
      via: 'completion',
      status: 0,
      models: [],
      localEndpoint,
      detail: `مش قادر أوصل للمزوّد: ${redactSecrets(err?.message || err, apiKey)}`,
    };
  }
}

/**
 * توليد من مزوّد خارجي (على الجهاز أو أونلاين — نفس البروتوكول). بيرمي خطأ
 * مفهوم (وبيحمل كود PROVIDER_*) عشان aiService يسجل السبب ويكمّل لللي بعده.
 * مفيش تسجيل للمفتاح ولا لنص القضية هنا.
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
    const err: any = new Error(normalized.error);
    err.code = 'PROVIDER_BAD_URL';
    throw err;
  }
  const model = String(options.model || '').trim();
  if (!model) {
    const err: any = new Error('مفيش اسم موديل للمزوّد.');
    err.code = 'PROVIDER_NO_MODEL';
    throw err;
  }
  const apiKey = String(options.apiKey || '');
  const timeoutMs = Number(options.timeoutMs) > 0 ? Number(options.timeoutMs) : ONLINE_TIMEOUT_MS;

  let reply: any;
  try {
    reply = await engine.engineRequestJson({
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
      label: 'provider-chat',
    });
  } catch (err: any) {
    const wrapped: any = new Error(redactSecrets(err?.message || err, apiKey) || 'المزوّد مش بيرد.');
    wrapped.code = 'PROVIDER_UNREACHABLE';
    throw wrapped;
  }

  const status = Number(reply?.status || 0);
  const body = String(reply?.body || '');
  if (status < 200 || status >= 300) {
    const wrapped: any = new Error(`المزوّد رد بحالة ${status}: ${redactSecrets(body, apiKey)}`);
    wrapped.code = status === 401 || status === 403 ? 'PROVIDER_UNAUTHORIZED' : 'PROVIDER_HTTP_ERROR';
    wrapped.status = status;
    throw wrapped;
  }
  let parsed: any;
  try {
    parsed = JSON.parse(body);
  } catch {
    const wrapped: any = new Error('المزوّد رجّع رد مش JSON.');
    wrapped.code = 'PROVIDER_BAD_JSON';
    throw wrapped;
  }
  const text = String(parsed?.choices?.[0]?.message?.content ?? '');
  if (!text.trim()) {
    const wrapped: any = new Error('المزوّد رجّع نص فاضي.');
    wrapped.code = 'PROVIDER_EMPTY';
    throw wrapped;
  }
  return { text, model };
}
