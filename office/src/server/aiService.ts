/**
 * The single AI service for the whole app.
 *
 * Everything that needs a model goes through here, and this module only talks to
 * a local, open-source backend on the office PC:
 *
 *   - `ollama` (default): POST {baseUrl}/api/chat
 *   - `openai`          : any OpenAI-compatible local server
 *                         (LM Studio, llama.cpp server, vLLM, LocalAI)
 *
 * No Google SDK, and the local path needs no API key: with the online mode off
 * (the default) no client data leaves the office. The optional online mode in
 * `onlineAi.ts` adds an OpenAI-compatible provider next to the local model —
 * off by default, per office, and only when the office turns it on. Branch and
 * phone installs reach all of it over Tailscale through the hub's `/api/ai`.
 *
 * The model is a configuration value, never hard-coded: the office PC's RAM and
 * GPU decide it. Set it with LEGALAI_AI_MODEL (or POST /api/ai/config) before
 * the AI features can answer.
 */
// عميل المحرك المشترك: مستمعات على الرد، فحص ذاكرة، وقاطع للفشل المتكرر.
import engine from '../../node-services/engineClient.cjs';
import crashLog from '../../node-services/crashLog.cjs';
import { postJson, type HttpReply } from '../lib/httpJson';
import { generateWithProvider, redactSecrets, ONLINE_TIMEOUT_MS } from './onlineAi';

export type AiProvider = 'ollama' | 'openai';

/** مين اللي رد فعلاً: الموديل المدمج، مزوّد على نفس الجهاز، ولا مزوّد أونلاين. */
export type AiEngine = 'builtin' | 'local-provider' | 'online';

/**
 * مزوّد إضافي وقت التوليد — المفتاح في الذاكرة بس، مش في أي ملف مفتوح.
 * `engine` هو اللي بيتقال للمستخدم: مزوّد على الجهاز، ولا أونلاين.
 */
export interface ProviderRuntime {
  slot: 'local' | 'remote';
  engine: 'local-provider' | 'online';
  baseUrl: string;
  model: string;
  apiKey: string;
}

/** محاولة فشلت قبل ما نكمّل للي بعدها. */
export interface AiAttempt {
  engine: AiEngine;
  model: string;
  reason: string;
}

/** آخر توليد: مين رد، وإيه اللي فشل قبله (من غير أي سر). */
export interface LastAiAnswer {
  engine: AiEngine;
  ok: boolean;
  model: string;
  at: string;
  fallbackReason: string;
  attempts: AiAttempt[];
}

export interface AiConfig {
  provider: AiProvider;
  baseUrl: string;
  model: string;
  temperature: number;
  maxTokens: number;
  timeoutMs: number;
}

export interface AiMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

export interface AiGenerateRequest {
  system?: string;
  prompt?: string;
  messages?: AiMessage[];
  temperature?: number;
  maxTokens?: number;
  model?: string;
}

export interface AiGenerateResult {
  text: string;
  model: string;
  provider: AiProvider;
  /** مين رد: المحلي أو الأونلاين. الشاشة بتقولها للمستخدم صريحة. */
  engine: AiEngine;
  /** ليه الأونلاين ما ردّش (لو رد المحلي بدلًا منه) — من غير مفتاح ولا نص قضية. */
  fallbackReason?: string;
}

/**
 * مصدر المزوّدات الإضافية: السيرفر بيركّبه عند الإقلاع (بيقرا المخزن وملف
 * المفاتيح المقفول)، وaiService ما بيعرفش حاجة عن التخزين نفسه. بيرجّع
 * المزوّدات المفعّلة **بالترتيب**: اللي على الجهاز الأول، بعده الأونلاين.
 * لو مركّبش، يبقى مفيش مزوّدين — نفس سلوك النسخة اللي قبله بالحرف.
 */
let providerResolver: (() => ProviderRuntime[]) | null = null;

export function setAiProviderResolver(resolver: (() => ProviderRuntime[]) | null): void {
  providerResolver = resolver;
}

let lastAnswer: LastAiAnswer | null = null;

/** آخر توليد حصل — /api/ai/status بيقراه والشاشة بتعرضه. */
export function lastAiAnswer(): LastAiAnswer | null {
  return lastAnswer;
}

function recordAnswer(
  engineUsed: AiEngine,
  ok: boolean,
  model: string,
  fallbackReason = '',
  attempts: AiAttempt[] = []
): void {
  lastAnswer = {
    engine: engineUsed,
    ok,
    model: String(model || ''),
    at: new Date().toISOString(),
    fallbackReason: String(fallbackReason || '').slice(0, 300),
    attempts: attempts.slice(0, 3),
  };
}

/**
 * الموديل الافتراضي: Jais-3-3.7B بترميز IQ3_XS (2.36 جيجا بدل 3.16 للـQ4_K_M)،
 * عربي أولاً، وهو اللي بيدخل في 8 جيجا رام مع باقي البرنامج. بيتسجّل في Ollama
 * من ملف `ai/jais3/Modelfile` بالاسم `jais3-3.7b`.
 */
export const DEFAULT_MODEL = 'jais3-3.7b';

/**
 * نافذة السياق ثابتة على 2048 توكن، مش الحد الأقصى للموديل (512 ألف): كاش
 * المفاتيح والقيم بيتحجز مرة واحدة عند التحميل، وكل ما السياق يكبر يكبر معاه.
 * على 2048 الكاش 288 ميجا بدل 576، وده اللي بيخلي الموديل يدخل في المتاح.
 */
export const MODEL_NUM_CTX = 2048;

/**
 * الموديل يتشال من الرام بعد دقيقتين سكون، مش يقعد محمّل اليوم كله.
 */
export const MODEL_KEEP_ALIVE = '2m';

/** النسخة المدمجة بتحكم إعداداتها من متغيرات البيئة اللي بتحطها نافذة Electron. */
export function isManagedRuntime(): boolean {
  return readEnv('LEGALAI_AI_MANAGED') === '1';
}

function positiveNumber(value: unknown, fallback: number): number {
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? n : fallback;
}

const DEFAULT_BASE_URLS: Record<AiProvider, string> = {
  ollama: 'http://127.0.0.1:11434',
  openai: 'http://127.0.0.1:1234',
};

function readEnv(name: string): string {
  return String(process.env[name] || '').trim();
}

export function resolveAiConfig(overrides?: Partial<AiConfig> | null): AiConfig {
  const provider: AiProvider =
    overrides?.provider || (readEnv('LEGALAI_AI_PROVIDER') === 'openai' ? 'openai' : 'ollama');

  const baseUrl = (
    overrides?.baseUrl ||
    readEnv('LEGALAI_AI_BASE_URL') ||
    DEFAULT_BASE_URLS[provider]
  ).replace(/\/+$/, '');

  return {
    provider,
    baseUrl,
    model: overrides?.model || readEnv('LEGALAI_AI_MODEL') || DEFAULT_MODEL,
    temperature: positiveNumber(overrides?.temperature ?? readEnv('LEGALAI_AI_TEMPERATURE'), 0.3),
    maxTokens: positiveNumber(overrides?.maxTokens ?? readEnv('LEGALAI_AI_MAX_TOKENS'), 900),
    timeoutMs: positiveNumber(overrides?.timeoutMs ?? readEnv('LEGALAI_AI_TIMEOUT_MS'), 300000),
  };
}

export function aiConfigSummary(config: AiConfig) {
  return {
    provider: config.provider,
    baseUrl: config.baseUrl,
    model: config.model || null,
    configured: Boolean(config.model),
    temperature: config.temperature,
    maxTokens: config.maxTokens,
    timeoutMs: config.timeoutMs,
    managed: isManagedRuntime(),
    localOnly: true,
  };
}

function buildMessages(request: AiGenerateRequest): AiMessage[] {
  const messages: AiMessage[] = [];
  if (request.system) messages.push({ role: 'system', content: request.system });
  if (Array.isArray(request.messages) && request.messages.length > 0) {
    request.messages.forEach((message) => {
      if (!message || !message.content) return;
      const role: AiMessage['role'] =
        message.role === 'assistant' ? 'assistant' : message.role === 'system' ? 'system' : 'user';
      messages.push({ role, content: String(message.content) });
    });
  }
  if (request.prompt && request.prompt.trim()) {
    messages.push({ role: 'user', content: request.prompt });
  }
  return messages;
}

/**
 * كل نداء للمحرك بيمر من هنا: فحص ذاكرة، وقاطع بعد فشلين، وتسجيل في سجل
 * الأعطال. المحرك لو وقع أو ذاكرته خلصت، الهب بيقول السبب ويفضل شغال.
 */
async function callEngine<T>(label: string, fn: () => Promise<T>): Promise<T> {
  const guard: any = engine.preflight();
  if (!guard.ok) {
    // الرفض بيوصل للشاشة برسالة مفهومة وكود مسمّى، مش كخطأ شبكة غامض.
    const refusal: any = new Error(guard.message);
    refusal.code = guard.code;
    refusal.status = 503;
    throw refusal;
  }
  try {
    const value = await fn();
    engine.noteSuccess();
    return value;
  } catch (err: any) {
    engine.noteFailure(err?.code || 'ENGINE_FAILED', String(err?.message || err));
    throw err;
  }
}

/** إرسال POST عبر node:http — الواجهة بتستخدم fetch، والخادم ده. */
function sendOverNodeHttp(
  url: string,
  body: string,
  headers: Record<string, string>,
  timeoutMs: number
): Promise<HttpReply> {
  // العميل المشترك: مستمعات على الطلب والرد، ووعد بيتحل مرة واحدة.
  return engine.engineRequestJson({ url, method: 'POST', body, headers, timeoutMs, label: 'chat' }) as Promise<HttpReply>;
}

async function getJson(url: string, timeoutMs: number): Promise<{ status: number; body: string }> {
  return (await engine.engineRequestJson({ url, method: 'GET', timeoutMs, label: 'health' })) as { status: number; body: string };
}

/**
 * Qwen3 بيكتب تفكيره بين وسوم `<think`، والتفكير ده مش جزء من العريضة.
 * المحرك بيقفل التفكير من الأساس، ودي شبكة أمان تانية لو النسخة اللي شغالة
 * ما قبلتش الإعداد: بنشيل الوسوم وكل اللي جوّاها، ولو الوسم مفتوح وما اتقفلش
 * بنرمي اللي بعده.
 */
export function stripReasoning(text: string | null | undefined): string {
  let out = String(text || '');
  if (!out) return '';
  out = out.replace(new RegExp('<' + 'think' + '[^>]*>[\\s\\S]*?<' + '/think' + '>', 'gi'), ' ');
  const openAt = out.search(new RegExp('<' + 'think' + '[^>]*>', 'i'));
  if (openAt !== -1) out = out.slice(0, openAt);
  out = out.replace(new RegExp('</?' + 'think' + '[^>]*>', 'gi'), ' ');
  return out.replace(/[ \t]{2,}/g, ' ').replace(/\n{3,}/g, '\n\n').trim();
}

/**
 * Generates text from the local model. Throws when the backend is unreachable or
 * no model is configured; callers keep their existing offline legal templates
 * as the final fallback.
 */
async function generateLocalText(
  request: AiGenerateRequest,
  config: AiConfig,
  messages: AiMessage[]
): Promise<AiGenerateResult> {
  if (!config.model) {
    throw new Error(
      'لم يتم اختيار موديل الذكاء الصناعي. اضبط LEGALAI_AI_MODEL على جهاز المكتب (أو POST /api/ai/config) باسم الموديل المثبت في Ollama.'
    );
  }

  const model = request.model && request.model.trim() ? request.model.trim() : config.model;
  const temperature = request.temperature ?? config.temperature;
  const maxTokens = request.maxTokens ?? config.maxTokens;

  if (config.provider === 'ollama') {
    const { status, body } = await callEngine('ollama-chat', () =>
      postJson(
        sendOverNodeHttp,
        `${config.baseUrl}/api/chat`,
        {
          model,
          messages,
          stream: false,
          keep_alive: MODEL_KEEP_ALIVE,
          options: { temperature, num_predict: maxTokens, num_ctx: MODEL_NUM_CTX },
        },
        config.timeoutMs
      )
    );
    if (status < 200 || status >= 300) {
      throw new Error(`Ollama رد بحالة ${status}: ${body.slice(0, 300)}`);
    }
    const parsed = JSON.parse(body);
    const text = stripReasoning(parsed?.message?.content);
    if (!text) throw new Error('لم يرجع النموذج أي نص.');
    return { text, model, provider: 'ollama', engine: 'builtin' };
  }

  const { status, body } = await callEngine('openai-chat', () =>
    postJson(
      sendOverNodeHttp,
      `${config.baseUrl}/v1/chat/completions`,
      { model, messages, temperature, max_tokens: maxTokens, stream: false },
      config.timeoutMs
    )
  );
  if (status < 200 || status >= 300) {
    // المحرك رد بحالة خطأ: ده فشل بيتحسب على القاطع، مش نجاح.
    engine.noteFailure(`ENGINE_HTTP_${status}`, String(body || '').slice(0, 300));
    throw new Error(`مزود الذكاء الصناعي رد بحالة ${status}: ${body.slice(0, 300)}`);
  }
  let parsed: any;
  try {
    parsed = JSON.parse(body);
  } catch {
    throw new Error('مزود الذكاء الصناعي رجّع رد مش JSON صحيح.');
  }
  const text = stripReasoning(parsed?.choices?.[0]?.message?.content);
  if (!text) throw new Error('لم يرجع النموذج أي نص.');
  return { text, model, provider: 'openai', engine: 'builtin' };
}

/**
 * فشل مزوّد بيتكتب سطر واحد في سجل الأعطال (من غير مفتاح ومن غير نص قضية)،
 * عشان لو مزوّد باظ صاحب المكتب يعرف منين — والموديل المدمج بيكمل شغله.
 */
function noteProviderFailure(reason: string, provider: ProviderRuntime): void {
  try {
    crashLog.appendCrash(engine.dataDir(), 'ai-provider', `${provider.engine} failed (${provider.baseUrl}): ${reason}`);
  } catch {
    /* السجل مش هو اللي بيوقف التوليد */
  }
}

/**
 * نقطة التوليد الواحدة للتطبيق كله.
 *
 * الترتيب: المزوّد اللي على الجهاز (لو متفعّل) ← المزوّد الأونلاين (لو متفعّل)
 * ← الموديل المدمج. أي فشل (شبكة، مفتاح، موديل مش موجود، مهلة) بيكمّل للي
 * بعده، والرد بيقول مين اللي رد فعلاً وإيه اللي فشل قبله.
 * مسار الموديل المدمج هو نفسه بالحرف: نفس حارس الذاكرة والقاطع. المستخدم عمره
 * ما بيقف قدام شاشة فاضية بسبب مزوّد.
 */
export async function generateText(
  request: AiGenerateRequest,
  config: AiConfig = resolveAiConfig()
): Promise<AiGenerateResult> {
  const messages = buildMessages(request);
  if (messages.length === 0) throw new Error('لا يوجد نص لإرساله إلى النموذج.');

  const providers = providerResolver ? providerResolver() : [];
  const attempts: AiAttempt[] = [];

  for (const provider of providers) {
    if (!provider.baseUrl || !provider.model) continue;
    try {
      const result = await generateWithProvider({
        baseUrl: provider.baseUrl,
        apiKey: provider.apiKey,
        model: provider.model,
        messages,
        temperature: request.temperature ?? config.temperature,
        maxTokens: request.maxTokens ?? config.maxTokens,
        // مهلة المزوّد أقصر من مهلة المدمج: لو الشبكة واقفة المستخدم ما يستناش
        // خمس دقايق قبل ما يرجع للموديل اللي على الجهاز.
        timeoutMs: Math.min(config.timeoutMs, ONLINE_TIMEOUT_MS),
      });
      const text = stripReasoning(result.text);
      if (!text) throw new Error('رد المزوّد كان كله تفكير من غير نص.');
      const fallbackReason = attempts.length ? attempts.map((a) => a.reason).join(' | ') : '';
      recordAnswer(provider.engine, true, result.model, fallbackReason, attempts);
      return {
        text,
        model: result.model,
        provider: 'openai',
        engine: provider.engine,
        ...(attempts.length ? { fallbackReason } : {}),
      };
    } catch (err: any) {
      const reason = redactSecrets(err?.message || err, provider.apiKey) || 'المزوّد مش بيرد.';
      attempts.push({ engine: provider.engine, model: provider.model, reason });
      noteProviderFailure(reason, provider);
    }
  }

  const fallbackReason = attempts.map((a) => a.reason).join(' | ');
  try {
    const builtin = await generateLocalText(request, config, messages);
    recordAnswer('builtin', true, builtin.model, fallbackReason, attempts);
    return attempts.length ? { ...builtin, fallbackReason } : builtin;
  } catch (err: any) {
    recordAnswer('builtin', false, config.model, fallbackReason, attempts);
    // الكل فشل: السبب بتاع الموديل المدمج هو اللي بيتقال، وبنضيف إن المزوّدين
    // كانوا فشلوا كمان — من غير ما نغيّر الكود اللي الخريطة بتتعرف بيه.
    if (fallbackReason && err && typeof err.message === 'string' && !err.message.includes(fallbackReason)) {
      err.message = `${err.message} (المزوّدين فشلوا كمان: ${fallbackReason})`;
    }
    throw err;
  }
}

/** Health probe used by /api/ai/status and by the settings screen. */
export async function checkAiHealth(config: AiConfig = resolveAiConfig()): Promise<{
  ok: boolean;
  provider: AiProvider;
  baseUrl: string;
  model: string | null;
  models: string[];
  detail?: string;
}> {
  try {
    if (config.provider === 'ollama') {
      const { status, body } = await getJson(`${config.baseUrl}/api/tags`, 4000);
      if (status < 200 || status >= 300) {
        return { ok: false, provider: config.provider, baseUrl: config.baseUrl, model: config.model || null, models: [], detail: `HTTP ${status}` };
      }
      const parsed = JSON.parse(body);
      const models = Array.isArray(parsed?.models) ? parsed.models.map((m: any) => String(m.name || m.model || '')) : [];
      return {
        ok: Boolean(config.model) && (models.length === 0 || models.includes(config.model)),
        provider: config.provider,
        baseUrl: config.baseUrl,
        model: config.model || null,
        models,
        detail: config.model ? undefined : 'لم يتم اختيار موديل بعد (LEGALAI_AI_MODEL).',
      };
    }
    const { status, body } = await getJson(`${config.baseUrl}/v1/models`, 4000);
    if (status < 200 || status >= 300) {
      return { ok: false, provider: config.provider, baseUrl: config.baseUrl, model: config.model || null, models: [], detail: `HTTP ${status}` };
    }
    const parsed = JSON.parse(body);
    const models = Array.isArray(parsed?.data) ? parsed.data.map((m: any) => String(m.id || '')) : [];
    return { ok: Boolean(config.model), provider: config.provider, baseUrl: config.baseUrl, model: config.model || null, models };
  } catch (err: any) {
    return {
      ok: false,
      provider: config.provider,
      baseUrl: config.baseUrl,
      model: config.model || null,
      models: [],
      detail: err?.message || 'تعذر الوصول إلى مزود الذكاء الصناعي المحلي.',
    };
  }
}
